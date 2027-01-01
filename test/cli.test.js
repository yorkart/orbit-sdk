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
  const metadata = { api: 2, id: 'example', name: 'Example', description: 'Alerts', version: '1.2.3',
    descriptionI18n: { 'zh-CN': '通知' }, icon: { size: 24, paths: [{ fill: 'currentColor', d: 'M0 0h24v24Z' }] },
    permissions: [{ kind: 'process:exec', command: 'tool', args: [['send', '*']] }],
    origin: 'https://chat.example.org', capabilities: ['message.send'], frontend: { settings: 'form.html' } };
  writeFileSync(join(dir, 'plugin.json'), JSON.stringify({ ...metadata, api: 1 }));
  assert.throws(() => cli('validate', '.'));
  writeFileSync(join(dir, 'plugin.json'), JSON.stringify(metadata));
  writeFileSync(join(dir, 'backend.js'), '({send(){return true;}})');
  writeFileSync(join(dir, 'form.html'), '<p>Connect</p>');
  cli('validate', '.');
  assert.equal(existsSync(join(dir, 'dist')), false);
  cli('build', '.', '--out', 'out');
  const bytes = read('example-1.2.3.orbit');
  assert.deepEqual(decodeBundle(bytes).permissions, metadata.permissions);
  assert.match(decodeBundle(bytes).frontend.html, /window.orbit=/);
  assert.equal(existsSync(join(dir, 'out', 'registry.json')), false);
  cli('registry', 'out', '--version', '42', '--name', 'Internal');
  const { plugins: [entry] } = JSON.parse(read('registry.json'));
  assert.equal(entry.distribution.url, 'example-1.2.3.orbit');
  assert.equal(entry.distribution.size, bytes.length);
  assert.equal(entry.description, 'Alerts');
  for (const key of ['icon', 'descriptionI18n']) {
    assert.deepEqual(entry[key], metadata[key]);
    assert.deepEqual(decodeBundle(bytes)[key], metadata[key]);
  }
  assert.throws(() => cli('registry', 'out', '--name', 'Internal', '--version', '42', '--base-url', 'http://foo.example'));
  writeFileSync(join(dir, 'backend.js'), '(({');
  assert.throws(() => cli('validate', '.'));
});

test('a bundled ESM backend uses locked dependencies in the worker without a Node loader', async t => {
  const { compileBackend } = await import('../compiler.mjs');
  const { compile, run } = await import('../engine.mjs');
  const root = fileURLToPath(new URL('..', import.meta.url));
  const directory = mkdtempSync(join(root, '.build-'));
  t.after(() => rmSync(directory, { recursive: true, force: true }));
  const config = value => writeFileSync(join(directory, 'bundle.json'), JSON.stringify(value));
  const source = value => writeFileSync(join(directory, 'entry.js'),value);
  config({entry:'entry.js'});
  source('import { strToU8 } from "fflate";export default {check(){return [strToU8("é").length, typeof process, typeof globalThis.require, typeof fetch]}}');
  const handler = await compileBackend(directory);
  assert.equal(await compileBackend(directory), handler);
  assert.deepEqual(await run(compile(handler),'check',{},{}), [2,'undefined','undefined','undefined']);
  for (const item of ['node:fs','child_process','node:net']) {
    source('import {readFile} from "' + item + '";export default {readFile}');
    await assert.rejects(compileBackend(directory));
  }
  for (const change of [{entry:'../build.js'},{external:['node:fs']},{alias:{net:'/tmp/foo.js'}}]) {
    config({entry:'entry.js',...change});
    await assert.rejects(compileBackend(directory));
  }
});
