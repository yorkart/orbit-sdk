import { validateExecution } from './bundle.js';
export { encodeBundle, decodeBundle, registry, filename } from './bundle.js';

const reserved = new Set(['tasks', 'automation', 'feishu', 'wechat', 'orbit', 'repository', 'git', 'constructor',
  'settings', 'ticket', 'trigger', 'thread', 'skill', 'prompts', 'runtime', 'evaluation', 'namespaces', 'config', 'platforms', 'catalog']);

export function defineConnector({ api = 2, id, name, version, description, origin, capabilities, handlers, html, permissions, size = 'medium', git }) {
  if (api !== 2) throw Error('Plugin API v2 required');
  if (reserved.has(id) || typeof id !== 'string' || !/^[a-z][a-z0-9_-]{0,39}$/.test(id) || typeof name !== 'string' || !name.trim() || name.length > 80 || !/^\d{1,6}\.\d{1,6}\.\d{1,6}$/.test(version)
    || description !== undefined && (typeof description !== 'string' || !description.trim() || description.length > 512))
    throw Error('Invalid connector metadata');
  const url = new URL(origin);
  if (url.protocol !== 'https:' || url.origin !== origin || origin.length > 256) throw Error('Declare one HTTPS origin');
  if (!Array.isArray(capabilities) || !capabilities.length || capabilities.some(key => !['message.send', 'message.listen', 'message.reply', 'message.history', 'git.listen', 'git.reply'].includes(key))
    || !!git !== capabilities.includes('git.listen') || (!git && capabilities.includes('git.reply')) || (capabilities.some(c => c === 'message.reply' || c === 'message.history') && !capabilities.includes('message.listen')) || new Set(capabilities).size !== capabilities.length) throw Error('Invalid capabilities');
  if (capabilities.includes('message.send') && !html) throw Error('Missing settings HTML');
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
  if (!options.capabilities?.every(item => item.startsWith('message.'))) throw Error('Invalid IM capabilities');
  return defineConnector(options);
}
