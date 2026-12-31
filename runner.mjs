import { createInterface } from 'node:readline';
import { once } from 'node:events';
import { compile, errorInfo, run } from './engine.mjs';

const limit = 8 * 1024 * 1024;
const calls = new Map();
let program, root;
async function send(frame) {
  const line = JSON.stringify(frame) + '\n';
  if (Buffer.byteLength(line) > limit || process.stdout.writableLength > 2 * limit) process.exit(70);
  if (!process.stdout.write(line)) await once(process.stdout, 'drain');
}
async function invoke(id, { name, input, policy }) {
  const controller = new AbortController();
  calls.set(id, controller);
  const { signal } = controller;
  let sequence = 0;
  const emit = value => {
    signal.throwIfAborted();
    return send({ id, type: 'event', sequence: ++sequence, value });
  };
  try {
    const result = await run(program, name, input, { policy, signal, emit, root });
    if (!signal.aborted) await send({ id, type: 'result', result });
  } catch (error) {
    if (error?.code === 'ERR_SCRIPT_EXECUTION_TIMEOUT') process.exit(70);
    if (!signal.aborted) await send({ id, type: 'error', error: errorInfo(error) });
  } finally { calls.delete(id); }
}
createInterface({ input: process.stdin, crlfDelay: Infinity }).on('line', line => {
  if (Buffer.byteLength(line) > limit) process.exit(70);
  const { id, method, params } = JSON.parse(line);
  if (method === 'initialize' && id === 0 && !program && params.api === 2) {
    root = params.root;
    program = compile(params.handlers);
    void send({ id, type: 'result', result: { api: 2 } });
  } else if (method === 'ping') void send({ id, type: 'result', result: process.memoryUsage().rss });
  else if (method === 'cancel') calls.get(params.call)?.abort();
  else if (method === 'shutdown') process.exit(0);
  else if (program && method === 'invoke' && Number.isSafeInteger(id) && id > 0 && !calls.has(id) && calls.size < 64)
    void invoke(id, params);
  else process.exit(70);
}).on('close', () => {
  for (const controller of calls.values()) controller.abort();
  process.exit(0);
});
