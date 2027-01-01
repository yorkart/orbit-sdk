import test from 'node:test';
import assert from 'node:assert/strict';
import { compile, run } from '../engine.mjs';

const program = compile(`({
  decodeHttp({status, headers}) {
    return status === 403 ? {forbidden:true} : {next:headers['x-next']};
  },
  async listPullRequests(options) { return this.http(options); },
  async pullRequestDiff(input) { return this.decodeFile(input); }
})`);
const invoke = (name, input, status = 200) => run(program, name, input, {
  policy: { git:true, origin:'https://forge.example', tokenHeader:'api-token' },
  signal: AbortSignal.timeout(3000),
  request: async (url, { headers, redirect }) => {
    assert.equal(url, 'https://forge.example/reviews');
    assert.equal(headers.get('api-token'), 'secret');
    assert.equal(redirect, 'error');
    return Response.json([], { status, headers:{ 'x-next':'2' } });
  },
});
test('Git response decoding stays inside the worker and cannot grant network or write access', async () => {
  const options = {path:'/reviews', headers:{'api-token':'secret'}};
  assert.deepEqual(await invoke('listPullRequests', options), {data:[], next:'2'});
  await assert.rejects(invoke('listPullRequests', options, 403), e => e.info.forbidden);
  for (const change of [{method:'POST'}, {path:'//other.example/reviews'}, {headers:{'private-token':'secret'}}])
    await assert.rejects(invoke('listPullRequests', {...options,...change}), e => e.info.kind === 'denied');
});
test('file decoding distinguishes UTF-8, binary and oversized content', async () => {
  const decode = data => invoke('pullRequestDiff', Buffer.from(data).toString('base64'));
  assert.deepEqual(await decode('文本'), {text:'文本',binary:false,truncated:false});
  assert.equal((await decode([255])).binary, true);
  assert.equal((await decode([0])).binary, true);
  assert.equal((await decode(Buffer.alloc(1048577))).truncated, true);
});
