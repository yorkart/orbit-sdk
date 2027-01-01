import { validateConnector, validateRegistry, archiveLimit, displayMetadata } from './contract.js';
import { createHash } from 'node:crypto';
import { unzipSync, zipSync } from 'fflate';

export const filename = ({ id, version }) => id + '-' + version + '.orbit';
const allowed = new Set(['manifest.json', 'backend.js', 'frontend/index.html', 'skills/SKILL.md']);
const record = value => !!value && typeof value === 'object' && !Array.isArray(value);

export function encodeBundle(plugin) {
  validateConnector(plugin);
  const { handlers, frontend, git, ...metadata } = plugin;
  const manifest = { ...metadata, runtime: 'node', ...(frontend && { frontend: { size: frontend.size } }),
    ...(git && { git: { ...git, skill: undefined } }) };
  const files = {
    'manifest.json': Buffer.from(JSON.stringify(manifest)),
    'backend.js': Buffer.from(handlers),
    ...(frontend && { 'frontend/index.html': Buffer.from(frontend.html) }),
    ...(git && { 'skills/SKILL.md': Buffer.from(git.skill) }),
  };
  if (Object.values(files).reduce((total, file) => total + file.length, 0) > archiveLimit) throw Error('Plugin too large');
  return zipSync(files, { level: 6, mtime: new Date(2000, 0, 1) });
}

export function decodeBundle(bytes) {
  if (bytes.length > archiveLimit) throw Error('Plugin too large');
  const sizes = new Map();
  let total = 0;
  const files = unzipSync(bytes, { filter({ name, originalSize }) {
    if (!allowed.has(name) || sizes.has(name) || (total += originalSize) > archiveLimit) throw Error('Unexpected archive entry');
    sizes.set(name, originalSize);
    return true;
  } });
  const read = name => {
    const file = files[name];
    if (!file?.length || sizes.get(name) !== file.length) throw Error('Missing or invalid ' + name);
    return new TextDecoder('utf-8', { fatal: true }).decode(file);
  };
  const { runtime, frontend, git, ...metadata } = JSON.parse(read('manifest.json'));
  if (runtime !== 'node') throw Error('Unsupported plugin runtime');
  if ('handlers' in metadata || 'html' in metadata || 'size' in metadata ||
    sizes.size !== 2 + Number(!!git) + Number(!!frontend) ||
    (frontend !== undefined && (!record(frontend) || Object.keys(frontend).some(key => key !== 'size'))) ||
    (git !== undefined && (!record(git) || 'skill' in git))) throw Error('Invalid manifest');
  const plugin = { ...metadata, handlers: read('backend.js'),
    ...(frontend && { frontend: { html: read('frontend/index.html'), size: frontend.size } }),
    ...(git && { git: { noun: git.noun, reviewPath: git.reviewPath, skill: read('skills/SKILL.md'), ...git } }) };
  validateConnector(plugin);
  return plugin;
}

export function registry(bundles, { name, version, baseUrl }) {
  if (typeof name !== 'string' || !name || name.length > 128 || typeof version !== 'string' || !version || version.length > 128 || bundles.length > 100) throw Error('Invalid registry metadata');
  const base = baseUrl && new URL(baseUrl.replace(/\/?$/, '/'));
  if (base && (base.protocol !== 'https:' || base.username || base.password || base.search || base.hash))
    throw Error('Use an HTTPS base URL without credentials, query or fragment');
  const plugins = bundles.map(bytes => {
    const plugin = decodeBundle(bytes);
    const { api, type, id, name, version, origin, capabilities, git } = plugin;
    const url = base ? new URL(filename(plugin), base).href : filename(plugin);
    const sha256 = createHash('sha256').update(bytes).digest('hex');
    return { api, type, id, name, version, ...displayMetadata(plugin), origin,
      ...(git?.webOrigin && { webOrigin: git.webOrigin }), capabilities, distribution: { url, size: bytes.length, sha256 } };
  });
  const index = { schemaVersion: 3, name, version, plugins };
  validateRegistry(index);
  return index;
}
