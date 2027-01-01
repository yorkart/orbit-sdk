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
    emit: value => send({ kind: 'event', value }),
    publish: (value, failed = false) => send({ kind: 'batch', value, failed }),
    report: send,
  });
  return (await handlers[name].call(context, input)) ?? null;
}
