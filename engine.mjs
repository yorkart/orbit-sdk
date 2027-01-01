import { randomBytes } from 'node:crypto';
import { createContext, Script } from 'node:vm';
import { setTimeout as delay } from 'node:timers/promises';
import { streamSocket } from './socket.mjs';
import { localStorage } from './storage.mjs';
import { command, CommandError, tool, watch } from './command.mjs';

const limit = 8 * 1024 * 1024;
const bootstrap = `
  const encode = JSON.stringify, parse = JSON.parse;
  let answer, resume;
  const local = (op, value) => new Promise((resolve, reject) => {
    if (resume) throw Error('Await each operation');
    answer = encode({ op, value });
    resume = response => {
      resume = undefined;
      answer = undefined;
      if (response.failed) reject(Error('Operation failed'));
      else resolve(response.value);
    };
  });
  const area = name => Object.freeze(Object.fromEntries(['get','set','delete','list','compareExchange'].map(operation =>
    [operation, (key,value,replacement) => local('storage', {area:name, operation,key,value,replacement})])));
  const invoke = async ({name,input}) => {
    const api = load();
    const names = Object.keys(api).filter(key => typeof api[key] === 'function');
    if (names.some(key => /Generator/.test(Object.prototype.toString.call(api[key])))) throw Error();
    if (!name) return names;
    if (!names.includes(name)) throw Error();
    for (const key of ['http','exec','publish','emit','socket','tool','watch','delay','nonce','decodeFile']) {
      if (Object.hasOwn(api, key)) throw Error();
      Object.defineProperty(api, key, { value: value => local(key,value) });
    }
    Object.defineProperties(api, { cache:{value:area('cache')}, storage:{value:area('data')}, secrets:{value:area('secrets')} });
    return api[name](input);
  };
  function load() { return (
`;
const setup = `
  ); }
  invoke(parse(inbox)).then(value => {
    if (resume || typeof value?.next === 'function') throw Error();
    answer = encode({done:true,value});
  }).catch(() => {answer = '{"failed":true}'});
`;
const accept = new Script('resume(parse(inbox))');
const take = new Script('answer');
export function compile(handlers) {
  return new Script(bootstrap + handlers + setup, { filename: 'plugin.js' });
}
export class Failure extends Error {
  constructor(info) { super('Plugin execution failed'); this.info = info; }
}
export function errorInfo(error) {
  return error instanceof Failure || error instanceof CommandError ? error.info : { kind: 'execution' };
}
async function readBody(response, maximum) {
  const chunks = [];
  let size = 0;
  for await (const chunk of response.body ?? []) {
    if ((size += chunk.length) > maximum) throw Error();
    chunks.push(chunk);
  }
  return Buffer.concat(chunks);
}
async function json(response, maximum) {
  return JSON.parse((await readBody(response, maximum)).toString('utf8'));
}
// Pure, bounded response classification runs in the plugin VM. Only safe
// fields cross back. The runtime still owns the origin and write policy.
const interpret = new Script('encode(load().decodeHttp?.(parse(inbox)) ?? {})');
async function http(options, method, policy, { request = fetch, signal, emit }, interpretResponse) {
  const { path, headers: fields = {}, body, method: verb = 'GET', response: mode, probe } = options;
  if (!policy.origin || typeof path !== 'string' || !path.startsWith('/') || path.length > 4096 ||
      !['POST','GET'].includes(verb) || (probe !== undefined && (typeof probe !== 'string' || !/^[a-zA-Z][a-zA-Z0-9 _-]{0,47}$/.test(probe))) ||
      (policy.git && verb === 'POST' && method !== 'reply')) throw new Failure({ kind: 'denied' });
  if (mode === 'bytes' && (method !== 'attachment' || policy.git || verb !== 'GET')) throw new Failure({ kind: 'denied' });
  const origin = options.origin ?? policy.origin;
  if (origin !== policy.origin) {
    const extra = new URL(origin);
    if (extra.origin !== origin || extra.protocol !== 'https:' || extra.port ||
        !policy.domains?.some(domain => extra.hostname.endsWith('.' + domain)))
      throw new Failure({ kind: 'denied' });
  }
  const url = new URL(path, origin);
  if (url.origin !== origin || url.username || url.password || url.hash) throw new Failure({ kind: 'denied' });
  const headers = new Headers();
  for (const [key, value] of Object.entries(fields)) {
    if ((!/^(?:authorization|accept|x-[a-z0-9-]+)$/iu.test(key) && !(policy.git && key === policy.tokenHeader && /^[a-z][a-z0-9-]{0,62}-token$/.test(key)) && !policy.headers?.includes(key.toLowerCase())) ||
        typeof value !== 'string' || value.length > 8192) throw new Failure({ kind: 'denied' });
    headers.set(key, value);
  }
  if (body !== undefined) headers.set('content-type','application/json');
  try {
    const response = await request(url.href, { method: verb, headers, redirect: 'error', signal,
      ...(body !== undefined && { body: JSON.stringify(body) }) });
    if (policy.git && verb === 'POST' && (response.ok || response.status >= 500)) await emit({ kind: 'write' });
    const status = response.status;
    const error = response.ok ? null : await json(response, 65536).catch(() => null);
    const decision = policy.git ? interpretResponse({
      method: verb, status, response: mode, verifying: !!policy.probe, message: String(error?.message ?? '').slice(0, 4096),
      headers: Object.fromEntries([...response.headers].filter(([key]) => /^(x-[a-z0-9-]+|retry-after|link)$/.test(key))),
    }) : {};
    if (policy.git && ['verified','unavailable'].includes(decision.checks))
      await emit({ kind: 'checks', value: decision.checks });
    if (mode === 'json-status' && !policy.git)
      return { status, data: response.ok ? await json(response, 4 * 1024 * 1024) : error };
    if (mode === 'bytes' && (!response.ok || /application\/(?:[a-z0-9.+-]+\+)?json/i.test(response.headers.get('content-type') ?? '')))
      return { status, data: response.ok ? await json(response, 65536).catch(() => null) : error };
    if (!response.ok) {
      if (decision.optional) return null;
      if (decision.missing) return { missing: true };
      const retry = response.headers.get('retry-after');
      const millis = retry ? Math.max(0, /^\d+$/u.test(retry) ? Number(retry) * 1000 : Date.parse(retry) - Date.now()) : undefined;
      const permissions = decision.permissions;
      throw new Failure({ kind: 'http', probe, status, forbidden: status === 403 && !!decision.forbidden, gone: !!decision.gone,
        delay: Number.isFinite(millis) ? millis : undefined,
        permissions: typeof permissions === 'string' && /^[a-z_,;= -]{1,512}$/u.test(permissions) ? permissions : undefined });
    }
    if (mode === 'bytes') {
      return { bytes: (await readBody(response, 4 * 1024 * 1024)).toString('base64') };
    }
    const data = await json(response, 4 * 1024 * 1024);
    return Object.hasOwn(decision, 'next') ? { data, next: decision.next } : data;
  } catch (error) {
    if (error instanceof Failure) throw error;
    const cause = error?.cause ?? error;
    throw new Failure({ kind: 'network', probe, invalid: error instanceof SyntaxError, timeout: error?.name === 'TimeoutError',
      redirect: cause?.message === 'unexpected redirect', code: /^[A-Z_]{2,48}$/u.test(cause?.code) ? cause.code : undefined });
  }
}

// Each await below resolves within the worker. Only publish/emit writes to the
// event stream. Neither has a response channel from the consumer.
export async function run(program, name, input, runtime) {
  const { policy, signal, emit, root } = runtime;
  const context = createContext(Object.create(null), {
    codeGeneration: { strings: false, wasm: false }, microtaskMode: 'afterEvaluate',
  });
  const step = (script, data) => {
    context.inbox = JSON.stringify(data);
    const options = { timeout: 1000, displayErrors: false };
    script.runInContext(context, options);
    const raw = take.runInContext(context, options);
    if (typeof raw !== 'string' || Buffer.byteLength(raw) > limit) throw Error();
    return JSON.parse(raw);
  };
  const cache = runtime.cache ?? new Map();
  let failure, events, socket, written = false;
  const workbench = policy?.git && ['listPullRequests','pullRequest','pullRequestDiff','repositoryInfo','commitLinks'].includes(name);
  let count = 0;
  const deadline = performance.now() + 25000;
  const action = async ({ op, value }) => {
    if (op === 'decodeFile' && policy.git) {
      if (typeof value !== 'string') throw new Failure({ kind: 'denied' });
      const bytes = Buffer.from(value, 'base64');
      if (bytes.length > 1024 * 1024) return { text: null, truncated: true, binary: false };
      try {
        if (bytes.includes(0)) throw Error();
        return { text: new TextDecoder('utf8', { fatal: true }).decode(bytes), truncated: false, binary: false };
      } catch { return { text: null, truncated: false, binary: true }; }
    }
    if (op === 'nonce') return Buffer.from(String(randomBytes(4).readUInt32BE())).toString('base64');
    if (policy.git && name === 'reply' && (op === 'exec' || op === 'http' && value.method === 'POST')) {
      if (written) throw new Failure({ kind: 'duplicate_write' });
      written = true;
    }
    if (op === 'storage' && policy.storage && value.area === 'cache') {
      const { key, operation, value: data } = value;
      if (typeof key !== 'string' || key.length > 256) throw Error('Invalid cache key');
      if (operation === 'get') return cache.get(key) ?? null;
      if (operation === 'delete') {
        if (data !== undefined && JSON.stringify(cache.get(key)) !== JSON.stringify(data)) return false;
        return cache.delete(key);
      }
      if (operation !== 'set' || (!cache.has(key) && cache.size >= 32) ||
          Buffer.byteLength(JSON.stringify(data)) > 32768) throw Error('Invalid cache operation');
      cache.set(key, data);
      return;
    }
    if (op === 'storage' && policy.storage) return localStorage(root, value);
    if (op === 'http') return http(value, name, policy, runtime, info => {
      context.inbox = JSON.stringify(info);
      const result = interpret.runInContext(context, { timeout: 1000, displayErrors: false });
      if (typeof result !== 'string' || result.length > 4096) throw Error();
      return JSON.parse(result);
    });
    if (op === 'exec' && policy.commands) {
      const result = await command(policy.commands, value, signal);
      if (policy.git && name === 'reply') await emit({ kind: 'write' });
      return result;
    }
    if (op === 'socket' && policy.socketDomains && policy.stream && policy.events && name === 'listen') {
      socket ??= streamSocket(policy.socketDomains, signal, runtime.connect);
      return socket.request(value);
    }
    if (op === 'tool' && policy.tool) return (runtime.tool ?? tool)(policy.tool, value, signal);
    if (op === 'watch' && policy.tool && policy.stream) {
      events ??= watch(policy.tool, value, signal);
      return (await events.next()).value;
    }
    if (op === 'delay' && Number.isSafeInteger(value) && value >= 0 && value <= 60000) return delay(value, null, { signal });
    if (op === 'emit' && policy.events) return emit({ kind: 'event', value });
    if (op === 'publish' && policy.publish) return emit({ kind: 'batch', value, failed: !!failure });
    throw new Failure({ kind: 'denied' });
  };
  try {
    let output = step(program, { name, input });
    while (!output.done) {
      signal.throwIfAborted();
      if (output.failed) throw failure ?? Error();
      if (!policy) throw new Failure({ kind: 'metadata' });
      if (!policy.stream && ++count > (policy.publish ? 512 : workbench ? 128 : 32)) throw Error();
      let response;
      try { response = { value: await action(output) }; }
      catch (error) {
        if (output.op !== 'http' || !policy.publish) throw error;
        failure ??= error;
        response = { failed: true };
      }
      if (!failure && name === 'pollIntake' && output.op === 'publish' && output.value.checkpoint &&
          (count >= 448 || performance.now() >= deadline)) return { paused: true };
      signal.throwIfAborted();
      output = step(accept, response);
    }
    if (failure) throw failure;
    return output.value ?? null;
  } finally { socket?.close(); await events?.return(); }
}
