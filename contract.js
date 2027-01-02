import contract from './im.json' with { type: 'json' };

export const archiveLimit = 2 * 1024 * 1024;

const record = value => value && typeof value === 'object' && !Array.isArray(value);
const displayText = (value, limit) => typeof value === 'string' && value.trim() && [...value].length <= limit;

// Icons are inert drawing instructions. A source never supplies markup or a URL.
export function displayMetadata({ nameI18n, description, descriptionI18n, icon }) {
  if (description !== undefined && !displayText(description, 512)) throw Error('Invalid connector description');
  for (const [label, entries, limit] of [['name', nameI18n, 80], ['description', descriptionI18n, 512]]) {
    if (entries === undefined) continue;
    if (!record(entries) || !Object.keys(entries).length || Object.keys(entries).length > 12
      || Object.entries(entries).some(([tag, value]) => !/^[a-z]{2,3}(-[A-Za-z0-9]{2,8}){0,2}$/.test(tag)
        || !displayText(value, limit)))
      throw Error('Invalid localized ' + label);
  }
  if (icon !== undefined && (!record(icon) || Object.keys(icon).some(key => !['size', 'paths'].includes(key))
    || !Number.isInteger(icon.size) || icon.size < 1 || icon.size > 1024
    || !Array.isArray(icon.paths) || !icon.paths.length || icon.paths.length > 6
    || icon.paths.some(path => !record(path) || Object.keys(path).some(key => !['fill', 'd'].includes(key))
      || typeof path.fill !== 'string' || !/^(currentColor|#[0-9a-fA-F]{6})$/.test(path.fill)
      || typeof path.d !== 'string' || path.d.length > 2048 || !/^[Mm][0-9., +MmZzLlHhVvCcSsQqTtAa-]+$/.test(path.d))))
    throw Error('Invalid connector icon');
  return { ...(nameI18n && { nameI18n }), ...(description && { description }), ...(descriptionI18n && { descriptionI18n }), ...(icon && { icon }) };
}

export const reserved = new Set(['im', 'tasks', 'automation', 'orbit', 'repository', 'git', 'constructor',
  'settings', 'ticket', 'trigger', 'thread', 'skill', 'prompts', 'runtime', 'evaluation', 'namespaces', 'config', 'platforms', 'catalog']);

function validateIdentity({ id, name, version, origin, capabilities }, git) {
  if (reserved.has(id) || typeof id !== 'string' || !/^[a-z][a-z0-9_-]{0,39}$/.test(id)
    || typeof name !== 'string' || !name.trim() || name.length > 80 || typeof version !== 'string' || !/^\d{1,6}\.\d{1,6}\.\d{1,6}$/.test(version))
    throw Error('Invalid connector metadata');
  const url = new URL(origin);
  if (typeof origin !== 'string' || url.protocol !== 'https:' || url.origin !== origin || origin.length > 256) throw Error('Declare one HTTPS origin');
  if (!Array.isArray(capabilities) || !capabilities.length || new Set(capabilities).size !== capabilities.length ||
    (git ? !capabilities.includes('git.listen') || capabilities.some(c => !['git.listen','git.reply','git.read'].includes(c))
      : !validImCapabilities(capabilities)))
    throw Error('Invalid capabilities');
}

export function defineConnector({ api = 3, id, name, version, nameI18n, description, descriptionI18n, icon, origin, capabilities, handlers, html, size = 'medium', git, ...unknown }) {
  if (Object.keys(unknown).length) throw Error('Unsupported manifest fields');
  if (api !== 3) throw Error('Plugin API v3 required');
  validateIdentity({ id, name, version, origin, capabilities }, !!git);
  if (!git && !html) throw Error('Missing settings HTML');
  if (html && (!['small','medium','large','fullscreen'].includes(size) || html.length > 256 * 1024)) throw Error('Invalid settings HTML');
  if (typeof handlers !== 'string' || !handlers.trim() || handlers.length > 2 * 1024 * 1024) throw Error('Invalid backend');
  if (git?.authentication !== undefined && !['plugin','token'].includes(git.authentication)) throw Error('Invalid Git authentication');
  const plugin = { api: 3, type: 'connector', id, name, version, ...displayMetadata({ nameI18n, description, descriptionI18n, icon }), origin, capabilities, handlers,
    ...(html ? { frontend: { html, size } } : {}), ...(git ? { git } : {}) };
  return plugin;
}

// Runtime provides repository normalization, subscriptions, cursors and token settings.
export function defineGitConnector({ noun = 'PR', reviewPath = 'pull', skill, webOrigin, replies = false, authentication, artifact, layout, issuePath, preserveCase, workbench = false, features = [], ...options }) {
  if (typeof options.handlers !== 'string' || !options.handlers.trim()) throw Error('Missing Git backend');
  if (typeof replies !== 'boolean' || !['PR', 'MR'].includes(noun) || typeof skill !== 'string' || !skill.trim() || skill.length > 32000 || typeof reviewPath !== 'string' || reviewPath.length > 80 || !/^[a-zA-Z0-9_-]+(\/[a-zA-Z0-9_-]+)*$/.test(reviewPath)) throw Error('Missing skill or invalid review path');
  if (webOrigin !== undefined && (typeof webOrigin !== 'string' || webOrigin.length > 256 || new URL(webOrigin).origin !== webOrigin || !webOrigin.startsWith('https://'))) throw Error('Invalid review origin');
  if (artifact !== undefined && (typeof artifact !== 'string' || !/^[a-z][a-z0-9_]{0,39}$/.test(artifact))) throw Error('Invalid artifact type');
  if (layout !== undefined && !['owner', 'nested'].includes(layout)) throw Error('Invalid repository layout');
  if (!Array.isArray(features) || features.some(key => !['issues', 'checks', 'inline-reply', 'context', 'preflight', 'markdown-mentions', 'separate-discussions'].includes(key))
    || new Set(features).size !== features.length || !replies && features.some(key => ['inline-reply', 'preflight'].includes(key)))
    throw Error('Invalid Git features');
  if (typeof workbench !== 'boolean' || preserveCase !== undefined && typeof preserveCase !== 'boolean') throw Error('Invalid Git options');
  if (features.includes('issues') !== !!issuePath || issuePath !== undefined &&
    (typeof issuePath !== 'string' || issuePath === reviewPath || issuePath.length > 80 || !/^[a-zA-Z0-9_-]+(\/[a-zA-Z0-9_-]+)*$/.test(issuePath)))
    throw Error('Invalid issue path');
  return defineConnector({ ...options, capabilities: ['git.listen', ...(workbench ? ['git.read'] : []), ...(replies ? ['git.reply'] : [])],
    git: { noun, reviewPath, skill, ...(authentication !== undefined && { authentication }), ...(webOrigin ? { webOrigin } : {}),
      ...(issuePath && { issuePath }), ...(preserveCase && { preserveCase }), ...(artifact && { artifact }), ...(layout && { layout }), ...(features.length && { features }) } });
}

export function defineImConnector(options) {
  if (options.git) throw Error('Invalid IM capabilities');
  return defineConnector(options);
}

export const imReadyTimeoutMs = contract.readyTimeoutMs;
export const imHandlers = Object.freeze(Object.fromEntries(Object.entries(contract.operations)
  .map(([key, methods]) => [key, Object.freeze(methods)])));

export function validImCapabilities(caps) {
  return Array.isArray(caps) && caps.length > 0 && new Set(caps).size === caps.length &&
    caps.every(key => typeof key === 'string' && Object.hasOwn(imHandlers, key) &&
      (!Object.hasOwn(contract.requires, key) || contract.requires[key].some(base => caps.includes(base))));
}

const gitOperations = {
  'git.listen': ['identity', 'verify', 'pollIntake', 'pollPull', 'facts'],
  'git.read': ['listPullRequests', 'pullRequest', 'pullRequestDiff', 'repositoryInfo', 'commitLinks'],
  'git.reply': ['reply'],
};
const featureOperations = {
  context: ['resource', 'context', 'messageId', 'message', 'references', 'read'],
  preflight: ['prepareReply'],
};
export function requiredHandlers({ capabilities, git }) {
  return [...new Set([
    ...capabilities.flatMap(key => (git ? gitOperations : imHandlers)[key]),
    ...(git?.features ?? []).flatMap(key => featureOperations[key] ?? []),
  ])];
}

export function validateImProvider(capabilities, handlers) {
  if (!validImCapabilities(capabilities)) throw Error('Invalid IM capabilities');
  for (const method of requiredHandlers({ capabilities })) {
    if (!Object.hasOwn(handlers,method) || typeof handlers[method] !== 'function') throw Error('Missing IM handler ' + method);
  }
}

const fields = ['api','type','id','name','nameI18n','version','origin','icon','description','descriptionI18n','capabilities'];
const only = (value, keys) => !!value && typeof value === 'object' && !Array.isArray(value)
  && Object.keys(value).every(key => keys.includes(key));
const text = (value, max) => typeof value === 'string' && !!value.length && value.length <= max;

// Both decoded archives and persisted installations cross this boundary.
export function validateConnector(plugin) {
  if (!only(plugin, [...fields,'handlers','frontend','git']) || plugin.api !== 3 || plugin.type !== 'connector')
    throw Error('Unsupported manifest');
  const { type, frontend, git, capabilities, ...base } = plugin;
  if (frontend !== undefined && (!only(frontend,['html','size']) || !text(frontend.html,256*1024) || !frontend.size))
    throw Error('Invalid settings HTML');
  const options = { ...base, ...frontend };
  if (git === undefined) defineImConnector({ ...options, capabilities });
  else {
    if (!only(git,['webOrigin','reviewPath','noun','skill','issuePath','authentication','artifact','preserveCase','layout','features'])
      || !git.reviewPath || !git.noun) throw Error('Invalid Git metadata');
    validateIdentity(plugin, true);
    defineGitConnector({ ...options, ...git, replies: capabilities.includes('git.reply'), workbench: capabilities.includes('git.read') });
  }
}

// Publisher ownership and the base URL for relative links are host policy.
export function validateRegistry(index) {
  if (!only(index,['schemaVersion','name','version','plugins']) || index.schemaVersion !== 3
    || !text(index.name,128) || !text(index.version,128) || !Array.isArray(index.plugins) || index.plugins.length > 100)
    throw Error('Invalid registry');
  const ids = new Set(), hashes = new Set();
  for (const entry of index.plugins) {
    if (!only(entry,[...fields,'webOrigin','distribution']) || entry.api !== 3 || entry.type !== 'connector')
      throw Error('Unsupported registry entry');
    const { distribution: asset, webOrigin } = entry;
    const git = entry.capabilities?.includes('git.listen');
    validateIdentity(entry, git);
    displayMetadata(entry);
    if (webOrigin !== undefined && (!git || !text(webOrigin,256) || !webOrigin.startsWith('https://')
      || new URL(webOrigin).origin !== webOrigin)) throw Error('Invalid review origin');
    if (!only(asset,['url','size','sha256']) || !text(asset.url,2048) || !Number.isInteger(asset.size)
      || asset.size < 1 || asset.size > archiveLimit || typeof asset.sha256 !== 'string' || !/^[a-f0-9]{64}$/.test(asset.sha256))
      throw Error('Invalid distribution');
    if (ids.has(entry.id) || hashes.has(asset.sha256)) throw Error('Duplicate plugin');
    ids.add(entry.id);
    hashes.add(asset.sha256);
  }
}
