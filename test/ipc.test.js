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
