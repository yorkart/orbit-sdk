import assert from 'node:assert/strict';
import test from 'node:test';
import { connect } from '../bridge.js';

test('settings bridge binds once to its parent and correlates authentication and session calls', async t => {
  const parent = {};
  const events = new EventTarget();
  Object.assign(globalThis, { window: events, parent });
  t.after(() => { delete globalThis.window; delete globalThis.parent; });
  const api = connect();
  const {port1,port2} = new MessageChannel();
  const calls = [];
  const incoming = source => events.dispatchEvent(Object.assign(new Event('message'), {
    source, data:'orbit.connect.v3', ports:[source === parent ? port1 : {postMessage:()=>assert.fail()}],
  }));
  try {
    incoming({});
    incoming(parent);
    const first = api.saveConfig({app:'work'},0);
    const second = api.session();
    port2.onmessage = ({data}) => {
      calls.push(data);
      if (calls.length === 2) {
        port2.postMessage({id:data.id,value:{ready:false,verification:null}});
        port2.postMessage({id:calls[0].id,value:{prompt:{text:'Code',input:true}}});
      } else if (calls.length > 2) port2.postMessage({id:data.id,value:{}});
    };
    assert.deepEqual(await second,{ready:false,verification:null});
    assert.deepEqual(await first,{prompt:{text:'Code',input:true}});
    await api.continueAuth('123');
    await api.cancelAuth();
    await api.testDelivery();
    await api.receipt('test',true);
    assert.deepEqual(calls.map(row=>row.method),['saveConfig','session','continueAuth','cancelAuth','testDelivery','receipt']);
    assert.deepEqual(calls[2].params,{answer:'123'});
    assert.deepEqual(calls[5].params,{testId:'test',received:true});
  } finally { port1.close(); port2.close(); }
});
