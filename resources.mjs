// Declarative resources. Only the host can authorize a verified package and
// choose a cache directory. Handlers never receive an installer or a file path.
import { createHash } from 'node:crypto';
import { lstat, mkdir, mkdtemp, readFile, rename, rm, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { promisify } from 'node:util';
import { gunzip } from 'node:zlib';
import { unzipSync } from 'fflate';

const compressed = 64 * 1024 * 1024;
const expanded = 192 * 1024 * 1024;
const hash = bytes => createHash('sha256').update(bytes).digest('hex');
const record = v => v && typeof v === 'object' && !Array.isArray(v);
const shape = (v, keys) => record(v) && Object.keys(v).every(k => keys.includes(k));
const list = (v, check) => Array.isArray(v) && v.length > 0 && v.length <= 16 &&
  new Set(v).size === v.length && v.every(k => typeof k === 'string' && check(k));
const unsafe = /^(?:host|connection|content-length|transfer-encoding|upgrade|te|trailer|proxy-.*|cookie|set-cookie|origin|referer|forwarded|sec-.*)$/;
function https(value) {
  const url = typeof value === 'string' && URL.parse(value);
  return url && url.protocol === 'https:' && !url.username && !url.password && !url.hash && value.length <= 2048;
}

function validTool(spec) {
  return shape(spec, ['binary', 'version', 'env', 'targets']) &&
    typeof spec.binary === 'string' && /^[a-z][a-z0-9_-]{0,63}$/.test(spec.binary) &&
    typeof spec.version === 'string' && /^\d{1,6}\.\d{1,6}\.\d{1,6}$/.test(spec.version) &&
    record(spec.env) && Object.keys(spec.env).length <= 16 &&
    Object.entries(spec.env).every(([key, value]) => /^[A-Z][A-Z0-9]{0,31}_CLI_[A-Z0-9_]{1,48}$/.test(key) &&
      ['$profile', '$data', '1', '0'].includes(value)) &&
    record(spec.targets) && list(Object.keys(spec.targets), k => /^[a-z0-9]{1,16}-[a-z0-9]{1,16}$/.test(k)) &&
    Object.values(spec.targets).every(entry => shape(entry, ['url', 'format', 'sha256', 'binarySha256']) &&
      https(entry.url) && !new URL(entry.url).search && ['tar.gz', 'zip'].includes(entry.format) &&
      [entry.sha256, entry.binarySha256].every(v => typeof v === 'string' && /^[a-f0-9]{64}$/.test(v)));
}

export function validResources(value, origin) {
  if (value === undefined) return true;
  if (!shape(value, ['tool', 'domains', 'headers', 'socketDomains']) || !Object.keys(value).length) return false;
  if (value.tool !== undefined && !validTool(value.tool)) return false;
  const host = URL.parse(origin)?.hostname;
  const domains = values => list(values, d => d.length <= 253 && /^(?:[a-z0-9][a-z0-9-]{0,62}\.)+[a-z]{2,63}$/.test(d) &&
    (host === d || host?.endsWith('.' + d)));
  if (value.socketDomains !== undefined && !domains(value.socketDomains)) return false;
  if (value.domains === undefined && value.headers === undefined) return true;
  return domains(value.domains) && list(value.headers, h => /^[a-z][a-z0-9-]{0,63}$/.test(h) && !unsafe.test(h));
}

async function download(request, url, signal) {
  for (let i = 0; i < 5 && https(url); i++) {
    const res = await request(url, { signal, redirect: 'manual', credentials: 'omit' });
    if (res.status >= 300 && res.status < 400 && res.headers.get('location')) {
      await res.body?.cancel();
      url = new URL(res.headers.get('location'), url).href;
      continue;
    }
    if (!res.ok || !res.body || Number(res.headers.get('content-length')) > compressed) {
      await res.body?.cancel();
      throw Error('Tool archive unavailable');
    }
    const chunks = [];
    let size = 0;
    for await (const chunk of res.body) {
      if ((size += chunk.length) > compressed) throw Error('Tool archive too large');
      chunks.push(chunk);
    }
    return Buffer.concat(chunks);
  }
  throw Error('Unsafe tool redirect');
}

// Read just the declared top-level member. Never unpack paths or links to disk.
async function extract(bytes, format, name) {
  if (format === 'zip') {
    let size;
    const files = unzipSync(bytes, { filter(entry) {
      if (entry.name !== name) return false;
      if (size !== undefined || !entry.originalSize || entry.originalSize > expanded) throw Error('Invalid tool member');
      size = entry.originalSize;
      return true;
    } });
    if (size && files[name]?.length === size) return files[name];
  } else {
    const tar = await promisify(gunzip)(bytes, { maxOutputLength: expanded });
    let result;
    for (let i = 0; i + 512 <= tar.length && tar[i];) {
      const field = (start, len) => tar.toString('utf8', i + start, i + start + len).split('\0')[0];
      const octal = field(124, 12).trim();
      const size = parseInt(octal, 8);
      if (!/^[0-7]+$/.test(octal) || i + 512 + size > tar.length) throw Error('Invalid tool archive');
      if (field(0, 100) === name) {
        if (result || !size || field(345, 155) || ![0, 48].includes(tar[i + 156])) throw Error('Invalid tool member');
        result = tar.subarray(i + 512, i + 512 + size);
      }
      i += 512 + Math.ceil(size / 512) * 512;
    }
    if (result) return result;
  }
  throw Error('Missing tool executable');
}

const verified = new Map();
async function cached(file, expected) {
  try {
    const info = await lstat(file, { bigint: true });
    if (!info.isFile() || info.nlink !== 1n || info.size > expanded ||
      (process.platform !== 'win32' && (info.mode & 0o777n) !== 0o500n)) return false;
    const identity = [expected, info.dev, info.ino, info.size, info.ctimeNs, info.mtimeNs].join(':');
    if (verified.get(file) === identity) return true;
    if (hash(await readFile(file)) !== expected) return false;
    verified.set(file, identity);
    return true;
  } catch (error) {
    if (error.code === 'ENOENT') return false;
    throw error;
  }
}

// The caller supplies a private plugin directory and serializes writes per plugin.
export async function provisionTool(spec, root, request = fetch, signal) {
  if (!validTool(spec)) throw Error('Invalid tool recipe');
  const target = process.platform + '-' + process.arch;
  const asset = spec.targets[target];
  if (!asset) throw Error('Plugin tool unavailable for ' + target);
  const name = spec.binary + (process.platform === 'win32' ? '.exe' : '');
  const dir = join(root, spec.version + '-' + target + '-' + asset.binarySha256);
  await mkdir(dir, { mode: 0o700 }).catch(e => { if (e.code !== 'EEXIST') throw e; });
  if (!(await lstat(dir)).isDirectory()) throw Error('Invalid tool directory');
  const file = join(dir, name);
  signal?.throwIfAborted();
  if (await cached(file, asset.binarySha256)) return file;
  const deadline = AbortSignal.timeout(120000);
  const scope = signal ? AbortSignal.any([signal, deadline]) : deadline;
  const bytes = await download(request, asset.url, scope);
  if (hash(bytes) !== asset.sha256) throw Error('Tool archive checksum mismatch');
  const binary = await extract(bytes, asset.format, name);
  if (hash(binary) !== asset.binarySha256) throw Error('Tool executable checksum mismatch');
  const stage = await mkdtemp(join(dir, '.install-'));
  try {
    const next = join(stage, name);
    await writeFile(next, binary, { flag: 'wx', mode: 0o500, signal: scope });
    scope.throwIfAborted();
    await rename(next, file);
    return file;
  } finally {
    await rm(stage, { recursive: true, force: true });
  }
}
