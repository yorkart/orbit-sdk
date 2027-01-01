import test from 'node:test';
import { unzipSync, zipSync } from 'fflate';
import assert from 'node:assert/strict';
import { defineConnector, defineGitConnector, encodeBundle, decodeBundle, registry } from '../index.js';

const options = { id: 'test', name: 'Test', version: '1.0.0', origin: 'https://git.example.org', handlers: '{}', skill: 'Use git' };
test('catalog metadata rejects remote, active, oversized and malformed content at every boundary', () => {
  const icon = { size: 24, paths: [{ fill: '#7853ff', d: 'M2 2h20v20Z' }] };
  const git = defineGitConnector({ ...options, icon, description: 'Code review', descriptionI18n: { 'zh-CN': '代码审查' } });
  const files = unzipSync(encodeBundle(git));
  const manifest = JSON.parse(Buffer.from(files['manifest.json']));
  for (const change of [
    { description: ' ' }, { descriptionI18n: { 'bad/key': 'No' } }, { descriptionI18n: { en: 'a'.repeat(513) } },
    { icon: 'https://example.org/a.svg' }, { icon: { ...icon, size: 0 } }, { icon: { ...icon, paths: [] } },
    { icon: { ...icon, paths: Array(7).fill(icon.paths[0]) } },
    ...[{ fill: 'url(#link)' }, { onload: 'bad' }, { d: '<svg/>' }, { d: 'M' + '0'.repeat(2048) }]
      .map(attrs => ({ icon: { ...icon, paths: [{ ...icon.paths[0], ...attrs }] } })),
  ]) {
    assert.throws(() => defineGitConnector({ ...options, ...change }), /icon|description/);
    assert.throws(() => encodeBundle({ ...git, ...change }), /icon|description/);
    const bytes = zipSync({ ...files, 'manifest.json': Buffer.from(JSON.stringify({ ...manifest, ...change })) });
    assert.throws(() => registry([bytes], { name: 'Test', version: '1' }), /icon|description/);
  }
});

test('git connector defaults and deterministic package integrity', () => {
  const git = defineGitConnector(options);
  assert.deepEqual(git.capabilities, ['git.listen']);
  assert.equal(git.git.reviewPath, 'pull');
  const index = plugins => registry(plugins.map(encodeBundle), { name: 'Internal', version: 'r1', baseUrl: 'https://cdn.example/r1' });
  assert.deepEqual(decodeBundle(encodeBundle(git)), git);
  assert.deepEqual(index([git]), index([defineGitConnector(options)]));
  const row = index([git]).plugins[0];
  assert.equal(row.distribution.url, 'https://cdn.example/r1/test-1.0.0.orbit');
  assert.doesNotMatch(JSON.stringify(row), /handlers|frontend|skill|Use git/);
  assert.notEqual(row.distribution.sha256, index([{ ...git, name: 'New' }]).plugins[0].distribution.sha256);
  assert.throws(() => index([git, git]), /Duplicate/);
  assert.throws(() => encodeBundle({ ...git, handlers: '(!' }), /Unexpected/);
  assert.throws(() => defineGitConnector({ ...options, origin: 'http://example.org' }), /HTTPS/);
  assert.throws(() => defineConnector({ ...options, capabilities: ['message.send'] }), /HTML/);
});

test('separate web origin and opt-in replies', () => {
  const plugin = defineGitConnector({ ...options, replies: true, webOrigin: 'https://example.org' });
  assert.deepEqual(plugin.capabilities, ['git.listen', 'git.reply']);
  assert.equal(plugin.git.webOrigin, 'https://example.org');
  assert.throws(() => defineGitConnector({ ...options, webOrigin: 'https://example.org/path' }));
  assert.throws(() => defineGitConnector({ ...options, reviewPath: '../reviews' }));
});

test('extended Git features require explicit opt-in and valid metadata', () => {
  const git = defineGitConnector({ ...options, artifact: 'merge_request', features: ['context'], layout: 'nested' });
  assert.equal(git.git.artifact, 'merge_request');
  assert.deepEqual(git.git.features, ['context']);
  for (const extra of [{artifact:'x.y'}, {layout:'file'}, {features:['preflight']}, {features:['task.read']}, {features:['checks','checks']}])
    assert.throws(() => defineGitConnector({ ...options, ...extra }), /Invalid/);
});

test('Git handlers receive the selected platform ID and web origin without importing Server code', async () => {
  const { runInNewContext } = await import('node:vm');
  const plugin = defineGitConnector({ ...options, webOrigin: 'https://review.example.org',
    handlers: '({ link() { return this.platform.id + " " + this.platform.webOrigin; } })' });
  assert.equal(runInNewContext(plugin.handlers + '.link()', {}, { timeout: 1000 }), 'test https://review.example.org');
  assert.throws(() => defineGitConnector({ ...options, tokenHeader: 'authorization' }), /Invalid/);
});

test('workbench access and issue routing are explicit and pinned', () => {
  const git = { ...options, workbench:true, issuePath:'-/tickets', features:['issues'], preserveCase:true };
  const plugin = defineGitConnector(git);
  assert.deepEqual(plugin.capabilities, ['git.listen','git.read']);
  assert.equal(plugin.git.issuePath, '-/tickets');
  assert.equal(plugin.git.preserveCase, true);
  for (const issuePath of [undefined,'../bad','pull','//domain'])
    assert.throws(() => defineGitConnector({ ...git, issuePath }), /issue path/);
});

test('process permissions survive packaging but stay out of the metadata-only registry', () => {
  const permissions = [
    { kind: 'process:exec', command: 'tool', description: 'Identify the current account', args: [['user', 'view']] },
    { kind: 'process:exec', command: 'tool', args: [['mr', 'list', '*']] },
  ];
  const plugin = defineGitConnector({ ...options, authentication: 'plugin', permissions });
  const bytes = encodeBundle(plugin);
  assert.deepEqual(decodeBundle(bytes).permissions, permissions);
  assert.equal(decodeBundle(bytes).git.authentication, 'plugin');
  assert.equal('permissions' in registry([bytes], { name: 'Test', version: '1' }).plugins[0], false);
  assert.throws(() => defineGitConnector({ ...options, authentication: 'unknown' }), /authentication/);
  for (const extra of [{ command: '/bin/tool' }, { command: 'sh' }, { kind: 'other' }, { access: 'read' }, { args: ['a'] },
    { description: 2 }, { description: '   ' }, { description: 'x'.repeat(513) },
    { args: [['*', 'command']] }, { args: [['a'], ['a']] }, { args: [['bad\0']] }, { args: [[1]] }]) {
    const invalid = [{ ...permissions[0], ...extra }];
    assert.throws(() => defineGitConnector({ ...options, permissions: invalid }), /process/);
    assert.throws(() => encodeBundle({ ...plugin, permissions: invalid }), /process/);
  }
});

test('v1 manifests cannot be repackaged or silently upgraded', () => {
  assert.throws(() => defineGitConnector({ ...options, api: 1 }), /v2/);
  const plugin = defineGitConnector(options);
  assert.equal(plugin.api, 2);
  assert.throws(() => encodeBundle({ ...plugin, api: 1 }), /v2/);
  assert.equal(registry([encodeBundle(plugin)], { name: 'test', version: '2' }).schemaVersion, 2);
});

test('an earlier bundle without a worker contract is rejected before invocation', () => {
  const files = unzipSync(encodeBundle(defineGitConnector(options)));
  const manifest = JSON.parse(new TextDecoder().decode(files['manifest.json']));
  assert.equal(manifest.runtime,'worker');
  delete manifest.runtime;
  files['manifest.json'] = Buffer.from(JSON.stringify(manifest));
  assert.throws(() => decodeBundle(zipSync(files)), /runtime/);
});

test('IM listeners have a finite ready deadline independent of stream lifetime', async () => {
  const { imReadyTimeoutMs } = await import('../index.js');
  assert.ok(Number.isSafeInteger(imReadyTimeoutMs) && imReadyTimeoutMs > 0 && imReadyTimeoutMs <= 60000);
});

test('authentication and sessions require all declared handlers', async () => {
  const { validateImProvider } = await import('../index.js');
  const api = { send(){}, identity(){}, listen(){} };
  assert.throws(() => validateImProvider(['message.listen','auth.connect'], api), /authenticate/);
  assert.throws(() => validateImProvider(['message.listen','chat.members'],api),/members/);
  const caps = ['message.send','auth.connect','session.refresh'];
  const handlers = {...api, authenticate(){}, session(){}};
  assert.throws(() => validateImProvider(caps, handlers), /refresh/);
  validateImProvider(caps, {...handlers, refresh(){}});
});
