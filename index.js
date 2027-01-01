import contract from './im.json' with { type: 'json' };
import { displayMetadata } from './bundle.js';
export { encodeBundle, decodeBundle, registry, filename } from './bundle.js';

const reserved = new Set(['im', 'tasks', 'automation', 'orbit', 'repository', 'git', 'constructor',
  'settings', 'ticket', 'trigger', 'thread', 'skill', 'prompts', 'runtime', 'evaluation', 'namespaces', 'config', 'platforms', 'catalog']);

export function defineConnector({ api = 3, id, name, version, description, descriptionI18n, icon, origin, capabilities, handlers, html, size = 'medium', git, ...unknown }) {
  if (Object.keys(unknown).length) throw Error('Unsupported manifest fields');
  if (api !== 3) throw Error('Plugin API v3 required');
  if (reserved.has(id) || typeof id !== 'string' || !/^[a-z][a-z0-9_-]{0,39}$/.test(id)
    || typeof name !== 'string' || !name.trim() || name.length > 80 || !/^\d{1,6}\.\d{1,6}\.\d{1,6}$/.test(version))
    throw Error('Invalid connector metadata');
  const url = new URL(origin);
  if (url.protocol !== 'https:' || url.origin !== origin || origin.length > 256) throw Error('Declare one HTTPS origin');
  if (!Array.isArray(capabilities) || !capabilities.length || new Set(capabilities).size !== capabilities.length ||
    (git ? !capabilities.includes('git.listen') || capabilities.some(c => !['git.listen','git.reply','git.read'].includes(c))
      : !validImCapabilities(capabilities)))
    throw Error('Invalid capabilities');
  if (!git && !html) throw Error('Missing settings HTML');
  if (html && (!['small','medium','large','fullscreen'].includes(size) || html.length > 256 * 1024)) throw Error('Invalid settings HTML');
  if (typeof handlers !== 'string' || !handlers.trim() || handlers.length > 2 * 1024 * 1024) throw Error('Invalid backend');
  if (git?.authentication !== undefined && !['plugin','token'].includes(git.authentication)) throw Error('Invalid Git authentication');
  const plugin = { api: 3, type: 'connector', id, name, version, ...displayMetadata({ description, descriptionI18n, icon }), origin, capabilities, handlers,
    ...(html ? { frontend: { html, size } } : {}), ...(git ? { git } : {}) };
  return plugin;
}

// Runtime provides repository normalization, subscriptions, cursors and token settings.
export function defineGitConnector({ noun = 'PR', reviewPath = 'pull', skill, webOrigin, replies = false, authentication, artifact, layout, issuePath, preserveCase, workbench = false, features = [], ...options }) {
  if (typeof options.handlers !== 'string' || !options.handlers.trim()) throw Error('Missing Git backend');
  if (typeof replies !== 'boolean' || !['PR', 'MR'].includes(noun) || !skill?.trim() || skill.length > 32000 || reviewPath.length > 80 || !/^[a-zA-Z0-9_-]+(\/[a-zA-Z0-9_-]+)*$/.test(reviewPath)) throw Error('Missing skill or invalid review path');
  if (webOrigin && (webOrigin.length > 256 || new URL(webOrigin).origin !== webOrigin || !webOrigin.startsWith('https://'))) throw Error('Invalid review origin');
  if (artifact !== undefined && !/^[a-z][a-z0-9_]{0,39}$/.test(artifact)) throw Error('Invalid artifact type');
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

export function validateImProvider(capabilities, handlers) {
  if (!validImCapabilities(capabilities)) throw Error('Invalid IM capabilities');
  for (const key of capabilities) for (const method of imHandlers[key]) {
    if (!Object.hasOwn(handlers,method) || typeof handlers[method] !== 'function') throw Error('Missing IM handler ' + method);
  }
}
