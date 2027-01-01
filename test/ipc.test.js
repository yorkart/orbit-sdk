import assert from 'node:assert/strict';
import test from 'node:test';
import { dispatch } from '@yorkart/orbit-sdk/ipc';

test('dispatch binds only invocation data and protocol operations', async () => {
  const events = [];
  const handlers = { async check(input) {
    assert.equal(this.operation, 'check');
    assert.equal(this.http, undefined);
    await this.report({ kind: 'write' });
    await this.publish({ publish: [] });
    await this.emit({ type: 'ready' });
    return [input, this.root, this.platform.id];
  } };
  const controller = new AbortController();
  const call = (name, root) => dispatch(handlers, name, 42, { signal: controller.signal, root,
    platform: { id: 'test' }, forward: event => events.push(event) });
  assert.deepEqual(await call(''), ['check']);
  assert.deepEqual(await call('check', '/one'), [42, '/one', 'test']);
  assert.deepEqual(events.map(x => x.kind), ['write','batch','event']);
  assert.equal(handlers.root, undefined);
  await assert.rejects(call('constructor'));
  controller.abort();
  await assert.rejects(call('check'), {name:'AbortError'});
});

test('IM byte limit includes the UTF-8 envelope and oversized emit rejects before delivery', async () => {
  const { maxImEventBytes, isImEvent, isImMessage } = await import('@yorkart/orbit-sdk/im-events');
  const message = {id:'m',chat:'c',sender:'u',human:true,mentioned:true,direct:false,thread:'',parent:'',root:'',time:0,text:'中'};
  const event = {type:'message',message};
  message.text += 'a'.repeat(maxImEventBytes - Buffer.byteLength(JSON.stringify(event)));
  assert.ok(isImEvent(event));
  const calls = [];
  const run = () => dispatch({ listen() { return this.emit(event); } }, 'listen', null,
    { signal:new AbortController().signal, forward:() => calls.push(1) });
  await run();
  message.text += '中';
  assert.equal(isImMessage(message), false);
  await assert.rejects(run(), RangeError);
  assert.equal(calls.length, 1);
});

test('IPC preserves only the public IM diagnostic contract', async () => {
  const { failureInfo } = await import('@yorkart/orbit-sdk/ipc');
  const { ImFailure } = await import('@yorkart/orbit-sdk/im-events');
  const error = new ImFailure('credentials','Please sign in again',{code:42});
  error.info.token = 'private';
  assert.deepEqual(failureInfo(error),{kind:'im',category:'credentials',message:error.message,code:42,retryable:false});
  assert.deepEqual(failureInfo({info:{kind:'im', message:'private'}}),{kind:'execution'});
});
