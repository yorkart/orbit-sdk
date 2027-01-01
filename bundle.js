import { validResources } from './resources.mjs';
import { createHash } from 'node:crypto';
import { Script } from 'node:vm';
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

const interpreter = /^(?:(?:ba|da|k|z|tc|c|a)?sh|fish|busybox|env|xargs|sudo|su|doas|osascript|cmd|powershell|pwsh|node(?:js)?|deno|bun|python[\d.]*|perl|ruby|php|lua|tclsh|npx|npm|yarn|pnpm|awk|gawk|make|exec)(?:\.exe)?$/iu;

export function validateExecution(permissions, authentication) {
  if (authentication !== undefined && !['plugin', 'token'].includes(authentication)) throw Error('Invalid Git authentication');
  if (permissions === undefined) return;
  if (!Array.isArray(permissions) || permissions.length > 32) throw Error('Invalid permissions');
  const seen = new Set();
  for (const item of permissions) {
    if (item?.kind !== 'process:exec' || Object.keys(item).some(k => !['kind', 'command', 'args', 'description'].includes(k))
      || item.description !== undefined && (typeof item.description !== 'string' || !item.description.trim() || [...item.description].length > 512)
      || typeof item.command !== 'string' || !/^[a-zA-Z0-9][a-zA-Z0-9._+-]{0,79}$/.test(item.command)
      || interpreter.test(item.command) || !Array.isArray(item.args) || !item.args.length || item.args.length > 64) throw Error('Invalid process permission');
    for (const rule of item.args) {
      if (!Array.isArray(rule) || rule.length > 128 || rule.some((v, i) => typeof v !== 'string'
        || !v.isWellFormed() || v.includes('\0') || v.length > 8192 || v === '*' && i !== rule.length - 1))
        throw Error('Invalid process arguments');
      const key = JSON.stringify([item.command, rule]);
      if (seen.has(key)) throw Error('Duplicate process rule');
      seen.add(key);
    }
  }
}

export function encodeBundle({ handlers, frontend, git, ...metadata }) {
  if (metadata.api !== 2) throw Error('Plugin API v2 required');
  displayMetadata(metadata);
  if (!validResources(metadata.resources, metadata.origin) || metadata.resources && git ||
      metadata.resources?.socketDomains && !metadata.capabilities?.includes('message.listen')) throw Error('Invalid connector resources');
  validateExecution(metadata.permissions, git?.authentication);
  // Compile the expression for diagnostics without evaluating plugin code.
  new Script('(\n' + handlers + '\n)', { filename: 'backend.js' });
  const manifest = { ...metadata, runtime: 'worker', ...(frontend && { frontend: { size: frontend.size } }),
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
  if (runtime !== 'worker') throw Error('Unsupported plugin runtime');
  displayMetadata(metadata);
  if (!validResources(metadata.resources, metadata.origin) || metadata.resources && git ||
      metadata.resources?.socketDomains && !metadata.capabilities?.includes('message.listen')) throw Error('Invalid connector resources');
  validateExecution(metadata.permissions, git?.authentication);
  if (metadata.api !== 2 || metadata.type !== 'connector' || typeof metadata.id !== 'string' || !/^[a-z][a-z0-9_-]{0,39}$/.test(metadata.id)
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
  return { schemaVersion: 2, name, version, plugins };
}
