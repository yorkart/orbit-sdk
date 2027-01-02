import { test } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdtempSync, writeFileSync, readFileSync, rmSync, existsSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { decodeBundle } from '../index.js';

test('build a single internal connector independently from the registry publisher', t => {
  const dir = mkdtempSync(join(tmpdir(), 'orbit-sdk-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const cli = (...args) => execFileSync(process.execPath, [fileURLToPath(new URL('../build.js', import.meta.url)), ...args],
    { cwd: dir, stdio: 'pipe' });
  const read = name => readFileSync(join(dir, 'out', name));
  const metadata = { api: 3, id: 'example', name: 'Example', description: 'Alerts', version: '1.2.3',
    nameI18n: { 'zh-CN': '示例' }, descriptionI18n: { 'zh-CN': '通知' }, icon: { size: 24, paths: [{ fill: 'currentColor', d: 'M0 0h24v24Z' }] },
    origin: 'https://chat.example.org', capabilities: ['message.send'], frontend: { settings: 'form.html' } };
  writeFileSync(join(dir, 'plugin.json'), JSON.stringify({ ...metadata, api: 1 }));
  assert.throws(() => cli('validate', '.'));
  writeFileSync(join(dir, 'plugin.json'), JSON.stringify(metadata));
  writeFileSync(join(dir, 'backend.js'), 'export default ({send(){return true;}})');
  writeFileSync(join(dir, 'form.html'), '<p>Connect</p>');
  cli('validate', '.');
  assert.equal(existsSync(join(dir, 'dist')), false);
  cli('build', '.', '--out', 'out');
  const bytes = read('example-1.2.3.orbit');
  assert.equal(decodeBundle(bytes).api, 3);
  assert.match(decodeBundle(bytes).frontend.html, /window.orbit=/);
  assert.equal(existsSync(join(dir, 'out', 'registry.json')), false);
  cli('registry', 'out', '--version', '42', '--name', 'Internal');
  const { plugins: [entry] } = JSON.parse(read('registry.json'));
  assert.equal(entry.distribution.url, 'example-1.2.3.orbit');
  assert.equal(entry.distribution.size, bytes.length);
  assert.equal(entry.description, 'Alerts');
  for (const key of ['icon', 'nameI18n', 'descriptionI18n']) {
    assert.deepEqual(entry[key], metadata[key]);
    assert.deepEqual(decodeBundle(bytes)[key], metadata[key]);
  }
  assert.throws(() => cli('registry', 'out', '--name', 'Internal', '--version', '42', '--base-url', 'http://foo.example'));
  writeFileSync(join(dir, 'backend.js'), '(({');
  assert.throws(() => cli('validate', '.'));
});
