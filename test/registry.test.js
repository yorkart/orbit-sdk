import test from 'node:test';
import assert from 'node:assert/strict';
import { defineConnector, defineGitConnector, encodeBundle, decodeBundle, registry } from '../index.js';

const options = { id: 'test', name: 'Test', version: '1.0.0', origin: 'https://git.example.org', handlers: '{}', skill: 'Use git' };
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
  assert.throws(() => defineGitConnector({ ...options, permissionsHeader: 'authorization' }), /Invalid/);
});
