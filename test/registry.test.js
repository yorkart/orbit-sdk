import test from 'node:test';
import { unzipSync, zipSync } from 'fflate';
import assert from 'node:assert/strict';
import { defineConnector, defineGitConnector, encodeBundle, decodeBundle, registry } from '../index.js';

const options = { id: 'test', name: 'Test', version: '1.0.0', origin: 'https://git.example.org', handlers: 'export default {}', skill: 'Use git' };
test('catalog metadata rejects remote, active, oversized and malformed content at every boundary', () => {
  const icon = { size: 24, paths: [{ fill: '#7853ff', d: 'M2 2h20v20Z' }] };
  const git = defineGitConnector({ ...options, icon, description: 'Code review', descriptionI18n: { 'zh-CN': '代码审查' } });
  const files = unzipSync(encodeBundle(git));
  const manifest = JSON.parse(Buffer.from(files['manifest.json']));
  for (const change of [
    { nameI18n: {} }, { nameI18n: { 'zh_CN': '名称' } }, { nameI18n: { en: ' ' } }, { nameI18n: { en: 'x'.repeat(81) } },
    { description: ' ' }, { descriptionI18n: { 'bad/key': 'No' } }, { descriptionI18n: { en: 'a'.repeat(513) } },
    { icon: 'https://example.org/a.svg' }, { icon: { ...icon, size: 0 } }, { icon: { ...icon, paths: [] } },
    { icon: { ...icon, paths: Array(7).fill(icon.paths[0]) } },
    ...[{ fill: 'url(#link)' }, { onload: 'bad' }, { d: '<svg/>' }, { d: 'M' + '0'.repeat(2048) }]
      .map(attrs => ({ icon: { ...icon, paths: [{ ...icon.paths[0], ...attrs }] } })),
  ]) {
    assert.throws(() => defineGitConnector({ ...options, ...change }), /icon|description|name/);
    assert.throws(() => encodeBundle({ ...git, ...change }), /icon|description|name/);
    const bytes = zipSync({ ...files, 'manifest.json': Buffer.from(JSON.stringify({ ...manifest, ...change })) });
    assert.throws(() => registry([bytes], { name: 'Test', version: '1' }), /icon|description|name/);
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
  assert.throws(() => defineGitConnector({ ...options, origin: 'http://example.org' }), /HTTPS/);
  assert.throws(() => defineConnector({ id: options.id, version: options.version, name: options.name, handlers: options.handlers, origin: options.origin, capabilities: ['message.send'] }), /HTML/);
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

test('workbench access and issue routing are explicit and pinned', () => {
  const git = { ...options, workbench:true, issuePath:'-/tickets', features:['issues'], preserveCase:true };
  const plugin = defineGitConnector(git);
  assert.deepEqual(plugin.capabilities, ['git.listen','git.read']);
  assert.equal(plugin.git.issuePath, '-/tickets');
  assert.equal(plugin.git.preserveCase, true);
  for (const issuePath of [undefined,'../bad','pull','//domain'])
    assert.throws(() => defineGitConnector({ ...git, issuePath }), /issue path/);
});

test('legacy packages and grant declarations are rejected', () => {
  const plugin = defineGitConnector(options);
  for (const changes of [{ api: 1 }, { api: 2 }, { resources: {} }, { permissions: [] }, { tokenHeader: 'private-token' }]) {
    assert.throws(() => defineGitConnector({ ...options, ...changes }));
    assert.throws(() => encodeBundle({ ...plugin, ...changes }));
  }
  assert.throws(() => defineGitConnector({ ...options, authentication: 'unknown' }), /authentication/);
  assert.equal(registry([encodeBundle(plugin)], { name: 'test', version: '3' }).schemaVersion, 3);
});

test('an earlier bundle without a worker contract is rejected before invocation', () => {
  const files = unzipSync(encodeBundle(defineGitConnector(options)));
  const manifest = JSON.parse(new TextDecoder().decode(files['manifest.json']));
  assert.equal(manifest.runtime,'node');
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

test('the host and publisher share manifest, registry and operation rules', async () => {
  const { validateConnector, validateRegistry, requiredHandlers } = await import('../index.js');
  const p = defineGitConnector({ ...options, replies:true, workbench:true, features:['preflight'] });
  validateConnector(p);
  for (const key of ['identity','verify','commitLinks','pullRequestDiff','reply','prepareReply'])
    assert.ok(requiredHandlers(p).includes(key));
  const data = registry([encodeBundle(p)],{name:'N',version:'1'});
  validateRegistry(data);
  for (const change of [{permissions:[]},{api:2},{id:'tasks'},{capabilities:['message.send','git.listen']}]) {
    assert.throws(() => validateRegistry({...data,plugins:[{...data.plugins[0],...change}]}));
    assert.throws(() => validateConnector({...p,...change}));
  }
  assert.throws(() => validateConnector({...p,git:{...p.git,unknown:true}}));
});
