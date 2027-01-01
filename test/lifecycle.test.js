import test from 'node:test';
import assert from 'node:assert/strict';
import { installationContract, upgradeIssue } from '@yorkart/orbit-sdk/lifecycle';

const base = { id: 'work', version: '1.9.0', origin: 'https://example.org', capabilities: ['git.listen', 'git.reply'],
  git: { noun: 'MR', reviewPath: 'reviews', features: ['checks'], skill: 'private' }, handlers: 'code' };
const old = installationContract(base, 'a'.repeat(64));
const issue = changes => upgradeIssue(old, installationContract({ ...base, version: '1.10.0', ...changes }, 'b'.repeat(64)));

test('versioned contracts reject replacements and rollback and exclude executable content', () => {
  assert.doesNotMatch(JSON.stringify(old), /private|code/);
  assert.throws(() => installationContract(base, 'broken'), /digest/);
  assert.equal(upgradeIssue(old, structuredClone(old)), undefined);
  assert.equal(issue({}), undefined);
  for (const version of ['1.8.0', '1.9.0']) assert.equal(issue({ version }), 'version');
  assert.equal(issue({ origin: 'https://other.org' }), 'identity');
  assert.equal(issue({ git: undefined }), 'kind');
  assert.equal(issue({ capabilities: ['git.listen'] }), 'capabilities');
});
test('Git URLs, access mode, layout, review type and advertised features survive upgrades', () => {
  for (const change of [{ webOrigin: 'https://other.org' }, { reviewPath: 'new' }, { authentication: 'plugin' },
    { issuePath: '-/issues' }, { preserveCase: true }, { tokenHeader:'auth-token' }, { layout: 'owner' }, { artifact: 'another' }, { noun: 'PR' }, { features: [] }])
    assert.equal(issue({ git: { ...base.git, ...change } }), 'git');
  assert.equal(issue({ git: { ...base.git, authentication: 'token', features: ['checks', 'issues'] } }), undefined);
});
test('IM contracts preserve existing operations and never persist a tool recipe', () => {
  const im = { ...base, git: undefined, capabilities: ['message.send'], resources: { tool: {} } };
  const before = installationContract(im, '1'.repeat(64));
  assert.equal(before.resources, true);
  const after = installationContract({ ...im, version: '2.0.0' }, '2'.repeat(64));
  assert.equal(upgradeIssue(before, { ...after, resources: false }), 'capabilities');
  assert.equal(upgradeIssue(before, { ...after, capabilities: ['message.listen'] }), 'capabilities');
});
