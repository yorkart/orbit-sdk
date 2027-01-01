import { createHash } from 'node:crypto';
import { unzipSync, zipSync } from 'fflate';

export const filename = ({ id, version }) => id + '-' + version + '.orbit';
const allowed = new Set(['manifest.json', 'backend.js', 'frontend/index.html', 'skills/SKILL.md']);
const limit = 2 * 1024 * 1024;

const record = value => value && typeof value === 'object' && !Array.isArray(value);
const text = value => typeof value === 'string' && value.trim() && [...value].length <= 512;

// Icons are inert drawing instructions. A source never supplies markup or a URL.
export function displayMetadata({ description, descriptionI18n, icon }) {
  if (description !== undefined && !text(description)) throw Error('Invalid connector description');
  if (descriptionI18n !== undefined && (!record(descriptionI18n) || !Object.keys(descriptionI18n).length
    || Object.keys(descriptionI18n).length > 12 || Object.entries(descriptionI18n).some(([tag, value]) =>
      !/^[a-z]{2,3}(-[A-Za-z0-9]{2,8}){0,2}$/.test(tag) || !text(value))))
    throw Error('Invalid localized description');
  if (icon !== undefined && (!record(icon) || Object.keys(icon).some(key => !['size', 'paths'].includes(key))
    || !Number.isInteger(icon.size) || icon.size < 1 || icon.size > 1024
    || !Array.isArray(icon.paths) || !icon.paths.length || icon.paths.length > 6
    || icon.paths.some(path => !record(path) || Object.keys(path).some(key => !['fill', 'd'].includes(key))
      || typeof path.fill !== 'string' || !/^(currentColor|#[0-9a-fA-F]{6})$/.test(path.fill)
      || typeof path.d !== 'string' || path.d.length > 2048 || !/^[Mm][0-9., +MmZzLlHhVvCcSsQqTtAa-]+$/.test(path.d))))
    throw Error('Invalid connector icon');
  return { ...(description && { description }), ...(descriptionI18n && { descriptionI18n }), ...(icon && { icon }) };
}

function validateMetadata(metadata, git) {
  displayMetadata(metadata);
  if (Object.keys(metadata).some(key => !['api','type','id','name','version','origin','icon','description','descriptionI18n','capabilities'].includes(key)) ||
      git && Object.keys(git).some(key => !['webOrigin','reviewPath','noun','skill','issuePath','authentication','artifact','preserveCase','layout','features'].includes(key)))
    throw Error('Unsupported manifest fields');
  if (git?.authentication !== undefined && !['plugin','token'].includes(git.authentication)) throw Error('Invalid Git authentication');
}

export function encodeBundle({ handlers, frontend, git, ...metadata }) {
  if (metadata.api !== 3) throw Error('Plugin API v3 required');
  validateMetadata(metadata, git);
  const manifest = { ...metadata, runtime: 'node', ...(frontend && { frontend: { size: frontend.size } }),
    ...(git && { git: { ...git, skill: undefined } }) };
  const files = {
    'manifest.json': Buffer.from(JSON.stringify(manifest)),
    'backend.js': Buffer.from(handlers),
    ...(frontend && { 'frontend/index.html': Buffer.from(frontend.html) }),
    ...(git && { 'skills/SKILL.md': Buffer.from(git.skill) }),
  };
  if (Object.values(files).reduce((total, file) => total + file.length, 0) > limit) throw Error('Plugin too large');
  return zipSync(files, { level: 6, mtime: new Date(2000, 0, 1) });
}

export function decodeBundle(bytes) {
  if (bytes.length > limit) throw Error('Plugin too large');
  const sizes = new Map();
  let total = 0;
  const files = unzipSync(bytes, { filter({ name, originalSize }) {
    if (!allowed.has(name) || sizes.has(name) || (total += originalSize) > limit) throw Error('Unexpected archive entry');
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
  validateMetadata(metadata, git);
  if (metadata.api !== 3 || metadata.type !== 'connector' || typeof metadata.id !== 'string' || !/^[a-z][a-z0-9_-]{0,39}$/.test(metadata.id)
    || !/^\d{1,6}\.\d{1,6}\.\d{1,6}$/.test(metadata.version) || 'handlers' in metadata
    || sizes.size !== 2 + Number(!!git) + Number(!!frontend) || frontend && 'html' in frontend || git && 'skill' in git) throw Error('Invalid manifest');
  return { ...metadata, handlers: read('backend.js'),
    ...(frontend && { frontend: { html: read('frontend/index.html'), size: frontend.size } }),
    ...(git && { git: { noun: git.noun, reviewPath: git.reviewPath, skill: read('skills/SKILL.md'), ...git } }) };
}

export function registry(bundles, { name, version, baseUrl }) {
  if (typeof name !== 'string' || !name || name.length > 128 || typeof version !== 'string' || !version || version.length > 128 || bundles.length > 100) throw Error('Invalid registry metadata');
  const base = baseUrl && new URL(baseUrl.replace(/\/?$/, '/'));
  if (base && (base.protocol !== 'https:' || base.username || base.password || base.search || base.hash))
    throw Error('Use an HTTPS base URL without credentials, query or fragment');
  const ids = new Set();
  const plugins = bundles.map(bytes => {
    const plugin = decodeBundle(bytes);
    const { api, type, id, name, version, origin, capabilities, git } = plugin;
    if (ids.has(id)) throw Error('Duplicate plugin ' + id);
    ids.add(id);
    const url = base ? new URL(filename(plugin), base).href : filename(plugin);
    const sha256 = createHash('sha256').update(bytes).digest('hex');
    return { api, type, id, name, version, ...displayMetadata(plugin), origin,
      ...(git?.webOrigin && { webOrigin: git.webOrigin }), capabilities, distribution: { url, size: bytes.length, sha256 } };
  });
  return { schemaVersion: 3, name, version, plugins };
}
