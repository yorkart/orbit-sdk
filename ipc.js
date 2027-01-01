import { isImEvent, assertImEventSize, imFailureInfo } from './im-events.mjs';
// Shared by the child and contract tests. No module loader, transport or OS services.
export const api = 3;
export const frameLimit = 8 * 1024 * 1024;
export async function dispatch(handlers, name, input, { signal, root, platform, forward, probe = false }) {
  signal.throwIfAborted();
  const methods = Object.keys(handlers).filter(key => typeof handlers[key] === 'function');
  if (!name) return methods;
  if (!methods.includes(name)) throw Error('Unknown plugin operation');
  const send = async frame => {
    signal.throwIfAborted();
    await forward(frame);
  };
  const context = Object.assign(Object.create(handlers), {
    signal, root, platform, operation: name, probe,
    async emit(value) {
      assertImEventSize(value);
      if (!isImEvent(value)) throw new TypeError('Invalid IM event');
      await send({ kind: 'event', value });
    },
    publish: (value, failed = false) => send({ kind: 'batch', value, failed }),
    report: send,
  });
  return (await handlers[name].call(context, input)) ?? null;
}

// Never forward stacks, raw exceptions, upstream requests or credentials.
export function failureInfo(error) {
  const info = error?.info;
  if (info?.kind === 'im') return imFailureInfo(info) ?? { kind:'execution' };
  const failure = { kind: 'execution' };
  if (info?.kind === 'http' || info?.kind === 'network') {
    failure.kind = info.kind;
    if (typeof info.probe === 'string' && /^[a-zA-Z][a-zA-Z0-9 _-]{0,47}$/.test(info.probe)) failure.probe = info.probe;
    if (Number.isInteger(info.status) && info.status >= 100 && info.status <= 599) failure.status = info.status;
    if (Number.isFinite(info.delay) && info.delay >= 0) failure.delay = info.delay;
    if (typeof info.code === 'string' && /^[A-Z_]{2,48}$/.test(info.code)) failure.code = info.code;
    if (typeof info.permissions === 'string' && /^[a-z_,;= -]{1,512}$/.test(info.permissions)) failure.permissions = info.permissions;
    for (const key of ['forbidden','gone','invalid','redirect','timeout']) if (info[key] === true) failure[key] = true;
  }
  return failure;
}
