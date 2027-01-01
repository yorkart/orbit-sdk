import { randomBytes } from 'node:crypto';
import { createContext, Script } from 'node:vm';
import { setTimeout as delay } from 'node:timers/promises';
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
    for (const key of ['http','exec','publish','emit','tool','watch','delay','nonce']) {
      if (Object.hasOwn(api, key)) throw Error();
      Object.defineProperty(api, key, { value: value => local(key,value) });
    }
    Object.defineProperties(api, { storage:{value:area('data')}, secrets:{value:area('secrets')} });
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
async function json(response, maximum) {
  const chunks = [];
  let size = 0;
  for await (const chunk of response.body ?? []) {
    if ((size += chunk.length) > maximum) throw Error();
    chunks.push(chunk);
  }
  return JSON.parse(Buffer.concat(chunks).toString('utf8'));
}
const probes = ['repository','Issues','Issue comments','PR review comments','CI checks','branches'];
async function http(options, method, policy, { request = fetch, signal, emit }) {
  const { path, headers: fields = {}, body, method: verb = 'GET', response: mode, probe } = options;
  if (!policy.origin || typeof path !== 'string' || !path.startsWith('/') || path.length > 4096 ||
      !['POST','GET'].includes(verb) || (probe && !probes.includes(probe)) ||
      (policy.git && verb === 'POST' && method !== 'reply')) throw new Failure({ kind: 'denied' });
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
    if ((!/^(?:authorization|accept|private-token|x-[a-z0-9-]+)$/iu.test(key) && !policy.headers?.includes(key.toLowerCase())) ||
        typeof value !== 'string' || value.length > 8192) throw new Failure({ kind: 'denied' });
    headers.set(key, value);
  }
  if (body !== undefined) headers.set('content-type','application/json');
  try {
    const response = await request(url.href, { method: verb, headers, redirect: 'error', signal,
      ...(body !== undefined && { body: JSON.stringify(body) }) });
    if (policy.git && verb === 'POST' && (response.ok || response.status >= 500)) await emit({ kind: 'write' });
    if (!response.ok) {
      const status = response.status;
      const retry = response.headers.get('retry-after');
      const millis = retry ? Math.max(0, /^\d+$/u.test(retry) ? Number(retry) * 1000 : Date.parse(retry) - Date.now()) : undefined;
      const permissions = policy.permissionsHeader ? response.headers.get(policy.permissionsHeader) : null;
      const limited = retry !== null || response.headers.get('x-ratelimit-remaining') === '0';
      const data = await json(response, 65536).catch(() => null);
      const message = String(data?.message ?? '');
      const denied = !policy.permissionsHeader || permissions || /resource not accessible/iu.test(message);
      const forbidden = status === 403 && !limited && !!denied && !/rate limit/iu.test(message);
      if (policy.git && mode === 'optional' && [404,410].includes(status)) return null;
      if (policy.git && mode === 'checks') {
        if (forbidden) { await emit({ kind: 'checks', value: 'unavailable' }); return null; }
        if (policy.probe && [404,409].includes(status)) return { missing: true };
      }
      throw new Failure({ kind: 'http', probe, status, forbidden, locked: status === 403 && /locked/iu.test(message),
        delay: Number.isFinite(millis) ? millis : undefined,
        permissions: permissions && /^[a-z_,;= -]{1,512}$/u.test(permissions) ? permissions : undefined });
    }
    const data = await json(response, 2 * 1024 * 1024);
    if (policy.git && mode === 'checks') await emit({ kind: 'checks', value: 'verified' });
    return mode === 'page' ? { data, next: response.headers.get('x-next-page') } : data;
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
  let failure, events, written = false;
  let count = 0;
  const deadline = performance.now() + 25000;
  const action = async ({ op, value }) => {
    if (op === 'nonce') return Buffer.from(String(randomBytes(4).readUInt32BE())).toString('base64');
    if (policy.git && name === 'reply' && (op === 'exec' || op === 'http' && value.method === 'POST')) {
      if (written) throw new Failure({ kind: 'duplicate_write' });
      written = true;
    }
    if (op === 'storage' && policy.storage) return localStorage(root, value);
    if (op === 'http') return http(value, name, policy, runtime);
    if (op === 'exec' && policy.commands) {
      const result = await command(policy.commands, value, signal);
      if (policy.git && name === 'reply') await emit({ kind: 'write' });
      return result;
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
      if (!policy.stream && ++count > (policy.publish ? 512 : 32)) throw Error();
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
  } finally { await events?.return(); }
}
