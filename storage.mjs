import { randomUUID } from 'node:crypto';
import { join } from 'node:path';
import { constants, lstatSync, mkdirSync, openSync, closeSync, readFileSync, writeFileSync, renameSync, unlinkSync, readdirSync, fstatSync } from 'node:fs';

const valid = key => typeof key === 'string' && /^[a-zA-Z0-9][a-zA-Z0-9_.-]{0,119}$/u.test(key);
const limit = 1024 * 1024;
// Synchronous bounded operations serialize mutations across calls in the same worker.
// The host supplies an existing, private UUID directory. Never accept a path from a handler.
export function localStorage(root, { area, operation, key, value, replacement }) {
  if (!root || !['data', 'secrets'].includes(area) || (operation !== 'list' && !valid(key))) throw Error();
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
      writeFileSync(temp, data, { flag: 'wx', mode: 0o600 });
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
      if (stat.size > limit || !stat.isFile() || stat.nlink !== 1) throw Error();
      return JSON.parse(readFileSync(fd, 'utf8'));
    } finally { closeSync(fd); }
  } catch (error) {
    if (error.code === 'ENOENT') return operation === 'delete' ? false : null;
    throw error;
  }
}
