import { isImEvent } from './im-events.mjs';
import { randomUUID } from 'node:crypto';
import { join } from 'node:path';
import { constants, lstatSync, mkdirSync, openSync, closeSync, readFileSync, writeFileSync, renameSync, unlinkSync, readdirSync, fstatSync } from 'node:fs';

const valid = key => typeof key === 'string' && /^[a-zA-Z0-9][a-zA-Z0-9_.-]{0,119}$/u.test(key);
class InvalidRecord extends Error {}
const limit = 1024 * 1024;
// Synchronous bounded operations serialize mutations across calls in the same worker.
// The host supplies an existing, private UUID directory. Never accept a path from a handler.
export function localStorage(root, options) {
  if (!['data', 'secrets'].includes(options.area)) throw Error();
  return entry(root, options);
}

function entry(root, { area, operation, key, value, replacement }) {
  if (!root || (operation !== 'list' && !valid(key))) throw Error();
  // The comparison and replacement run in one synchronous worker turn.
  if (operation === 'compareExchange') {
    const current = localStorage(root, { area, operation: 'get', key });
    if (JSON.stringify(current) !== JSON.stringify(value)) return false;
    localStorage(root, { area, operation: 'set', key, value: replacement });
    return true;
  }
  const dir = join(root, area);
  try { mkdirSync(dir, { mode: 0o700 }); } catch (error) { if (error.code !== 'EEXIST') throw error; }
  const info = lstatSync(dir);
  if (!info.isDirectory() || (process.platform !== 'win32' && (info.mode & 0o077))) throw Error();
  if (operation === 'list') return readdirSync(dir, { withFileTypes: true }).filter(i => i.isFile() && valid(i.name)).map(i => i.name).sort();
  const file = join(dir, key);
  if (operation === 'set') {
    const data = JSON.stringify(value);
    if (Buffer.byteLength(data) > limit) throw Error();
    const temp = join(dir, '.' + randomUUID());
    try {
      writeFileSync(temp, data, { flag: area === 'inbox' ? constants.O_CREAT | constants.O_EXCL | constants.O_WRONLY | constants.O_SYNC : 'wx', mode: 0o600 });
      renameSync(temp, file);
    } catch (error) {
      try { unlinkSync(temp); } catch { /* File was never created. */ }
      throw error;
    }
    return null;
  }
  try {
    if (operation === 'delete') { unlinkSync(file); return true; }
    if (operation !== 'get' || !lstatSync(file).isFile()) throw Error();
    const fd = openSync(file, constants.O_RDONLY | constants.O_NOFOLLOW);
    try {
      const stat = fstatSync(fd);
      if (!stat.isFile() || stat.nlink !== 1) throw Error();
      if (stat.size > limit) throw new InvalidRecord();
      return JSON.parse(readFileSync(fd, 'utf8'));
    } finally { closeSync(fd); }
  } catch (error) {
    if (error.code === 'ENOENT') return operation === 'delete' ? false : null;
    throw error;
  }
}

// A provider can acknowledge delivery once a live event has been journaled.
// Only the parent retires the record after admission to its per-scope queues.
// The inbox is separate from both areas exposed to handler code.
function inbox(root, operation, key, value) {
  return entry(root, { area: 'inbox', operation, key, value });
}
const receiptKey = key => typeof key === 'string' && /^[0-9]{13,16}-[0-9]{8}-[0-9a-f-]{36}$/.test(key);
export function acknowledge(root, key) {
  if (!receiptKey(key)) throw Error('Invalid receipt');
  inbox(root, 'delete', key);
}
function invalid(reason) {
  return { kind: 'event', value: { type: 'invalid', reason, resource: 'inbox', chat: '', direct: false } };
}

// Quarantine malformed records in bounded, private slots outside the replay
// list. Do not interpret a filesystem error or failed admission as bad data.
function replay(root, receipt) {
  let value;
  try { value = inbox(root, 'get', receipt); }
  catch (error) {
    if (!(error instanceof SyntaxError || error instanceof InvalidRecord)) throw error;
  }
  if (receiptKey(receipt) && value?.type === 'message' && isImEvent(value))
    return { kind: 'event', receipt, value };
  const dir = join(root, 'inbox');
  const slot = receipt.charCodeAt(receipt.length - 1) % 8;
  renameSync(join(dir, receipt), join(dir, '.invalid-' + slot));
  return invalid('Quarantined invalid IM inbox record');
}

export function journal(root, send) {
  let counter = 0;
  return async event => {
    if (event.kind !== 'event') return send(event);
    if (!isImEvent(event.value)) return send(invalid('Invalid IM event'));
    if (event.value.type === 'ready') {
      await send(event);
      for (const receipt of inbox(root, 'list')) await send(replay(root, receipt));
      return;
    }
    if (event.value.type !== 'message') return send(event);
    if (Buffer.byteLength(JSON.stringify(event.value)) > limit) return send(invalid('IM message exceeds inbox limit'));
    if (inbox(root, 'list').length >= 128) throw Error('Listener backlog full');
    const receipt = Date.now() + '-' + String(counter++ % 100000000).padStart(8, '0') + '-' + randomUUID();
    inbox(root, 'set', receipt, event.value);
    await send({ ...event, receipt });
  };
}
