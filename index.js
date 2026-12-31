import contract from './im.json' with { type: 'json' };
import { validateExecution } from './bundle.js';
export { encodeBundle, decodeBundle, registry, filename } from './bundle.js';

const reserved = new Set(['im', 'tasks', 'automation', 'feishu', 'wechat', 'orbit', 'repository', 'git', 'constructor',
  'settings', 'ticket', 'trigger', 'thread', 'skill', 'prompts', 'runtime', 'evaluation', 'namespaces', 'config', 'platforms', 'catalog']);

export function defineConnector({ api = 2, id, name, version, description, origin, capabilities, handlers, html, permissions, size = 'medium', git }) {
  if (api !== 2) throw Error('Plugin API v2 required');
  if (reserved.has(id) || typeof id !== 'string' || !/^[a-z][a-z0-9_-]{0,39}$/.test(id) || typeof name !== 'string' || !name.trim() || name.length > 80 || !/^\d{1,6}\.\d{1,6}\.\d{1,6}$/.test(version)
    || description !== undefined && (typeof description !== 'string' || !description.trim() || description.length > 512))
    throw Error('Invalid connector metadata');
  const url = new URL(origin);
  if (url.protocol !== 'https:' || url.origin !== origin || origin.length > 256) throw Error('Declare one HTTPS origin');
  if (!Array.isArray(capabilities) || !capabilities.length || new Set(capabilities).size !== capabilities.length ||
    (git ? !capabilities.includes('git.listen') || capabilities.some(c => !['git.listen','git.reply'].includes(c))
      : capabilities.some(c => !Object.hasOwn(contract.operations,c) || c !== 'message.send' && !capabilities.includes('message.listen'))))
    throw Error('Invalid capabilities');
  if (!git && !html) throw Error('Missing settings HTML');
  if (html && (!['small','medium','large','fullscreen'].includes(size) || html.length > 256 * 1024)) throw Error('Invalid settings HTML');
  if (typeof handlers !== 'string' || !handlers.trim() || handlers.length > 128 * 1024) throw Error('Invalid backend');
  validateExecution(permissions, git?.authentication);
  const plugin = { api: 2, type: 'connector', id, name, version, ...(description && { description }), origin, capabilities, handlers,
    ...(permissions && { permissions }), ...(html ? { frontend: { html, size } } : {}), ...(git ? { git } : {}) };
  return plugin;
}

// Runtime provides repository normalization, subscriptions, cursors and token settings.
export function defineGitConnector({ noun = 'PR', reviewPath = 'pull', skill, webOrigin, replies = false, authentication, artifact, layout, permissionsHeader, features = [], ...options }) {
  if (typeof options.handlers !== 'string' || !options.handlers.trim()) throw Error('Missing Git backend');
  if (typeof replies !== 'boolean' || !['PR', 'MR'].includes(noun) || !skill?.trim() || skill.length > 32000 || reviewPath.length > 80 || !/^[a-zA-Z0-9_-]+(\/[a-zA-Z0-9_-]+)*$/.test(reviewPath)) throw Error('Missing skill or invalid review path');
  if (webOrigin && (webOrigin.length > 256 || new URL(webOrigin).origin !== webOrigin || !webOrigin.startsWith('https://'))) throw Error('Invalid review origin');
  if (artifact !== undefined && !/^[a-z][a-z0-9_]{0,39}$/.test(artifact)) throw Error('Invalid artifact type');
  if (layout !== undefined && !['owner', 'nested'].includes(layout)) throw Error('Invalid repository layout');
  if (!Array.isArray(features) || features.some(key => !['issues', 'checks', 'inline-reply', 'context', 'preflight', 'markdown-mentions', 'separate-discussions'].includes(key))
    || new Set(features).size !== features.length || !replies && features.some(key => ['inline-reply', 'preflight'].includes(key)))
    throw Error('Invalid Git features');
  if (permissionsHeader && !/^x-[a-z0-9-]{1,80}$/.test(permissionsHeader)) throw Error('Invalid permissions header');
  const platform = { id: options.id, webOrigin: webOrigin || options.origin };
  const handlers = 'Object.assign({platform:' + JSON.stringify(platform) + '}, (\n' + options.handlers + '\n))';
  return defineConnector({ ...options, handlers, capabilities: ['git.listen', ...(replies ? ['git.reply'] : [])],
    git: { noun, reviewPath, skill, ...(authentication !== undefined && { authentication }), ...(webOrigin ? { webOrigin } : {}),
      ...(permissionsHeader && { permissionsHeader }), ...(artifact && { artifact }), ...(layout && { layout }), ...(features.length && { features }) } });
}

export function defineImConnector(options) {
  if (options.git) throw Error('Invalid IM capabilities');
  return defineConnector(options);
}

// Managed operations require host-provisioned credentials. Registry bundles
// cannot request this trust level, even if they export matching handlers.
export const imReadyTimeoutMs = contract.readyTimeoutMs;
export const imHandlers = Object.freeze(Object.fromEntries(Object.entries({
  ...contract.operations, ...contract.managed,
}).map(([key, methods]) => [key, Object.freeze(methods)])));

export function validateImProvider(capabilities, handlers, authentication) {
  if (!Array.isArray(capabilities) || !capabilities.length || new Set(capabilities).size !== capabilities.length)
    throw Error('Invalid IM capabilities');
  const requiredMethods = new Set();
  if (authentication !== undefined) {
    if (!Object.hasOwn(contract.authentication, authentication)
        || (authentication === 'qr') !== capabilities.includes('auth.qr')) throw Error('Invalid IM authentication');
    for (const method of contract.authentication[authentication]) requiredMethods.add(method);
  }
  for (const key of capabilities) {
    const required = Object.hasOwn(contract.managed,key) ? 'message.send' : 'message.listen';
    if (!Object.hasOwn(imHandlers,key) || key !== 'message.send' && !capabilities.includes(required))
      throw Error('Invalid IM capability ' + key);
    for (const method of imHandlers[key]) requiredMethods.add(method);
  }
  for (const method of requiredMethods) {
    if (!Object.hasOwn(handlers,method) || typeof handlers[method] !== 'function') throw Error('Missing IM handler ' + method);
  }
}
