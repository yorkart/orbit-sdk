import assert from 'node:assert/strict';
import test from 'node:test';
import { compile, run } from '../engine.mjs';
import { streamSocket } from '../socket.mjs';
import { validResources } from '../resources.mjs';

const url = 'wss://events.example.org/listen?ticket=opaque';
const domains = ['example.org'];
const policy = { socketDomains:domains, events:true, stream:true };
const open = compile('({async listen(url){await this.socket({action:"open",url})}, other(url){return this.listen(url)}})');

test('WSS grants do not imply HTTP, generic method or sibling domain access', async () => {
  const origin = 'https://api.example.org';
  assert.ok(validResources({socketDomains:domains},origin));
  for (const socketDomains of [[], ['org'], ['other.org'], ['*.example.org'], ['example.org:443']])
    assert.equal(validResources({socketDomains},origin),false);
  let connects = 0;
  const runtime = {signal:new AbortController().signal,connect: () => { connects++; throw Error(); }};
  for (const change of [{ socketDomains:undefined }, { events:false }, { stream:false }])
    await assert.rejects(run(open,'listen',url,{...runtime,policy:{...policy,...change}}),e => e.info.kind === 'denied');
  await assert.rejects(run(open,'other',url,{...runtime,policy}),e => e.info.kind === 'denied');
  for (const denied of ['ws://events.example.org','wss://example.org','wss://badexample.org','wss://evil.org',
    'wss://x.example.org.evil.org','wss://user@x.example.org','wss://x.example.org:444','wss://x.example.org/#fragment'])
    await assert.rejects(run(open,'listen',denied,{...runtime,policy}), /Unapproved/);
  assert.equal(connects,0);
});

test('one binary stream per listener, bounded reads, abort and oversized frame close the transport', async () => {
  for (const stop of ['abort', 'overflow','text','disconnect']) {
    const controller = new AbortController();
    let closed = 0;
    const socket = { readyState:1, bufferedAmount:0, close(){ closed++; } };
    const stream = streamSocket(domains,controller.signal,() => socket);
    const ready = stream.request({action:'open',url});
    socket.onopen();
    await ready;
    await assert.rejects(stream.request({action:'open',url}));
    const read = () => stream.request({action:'read',timeout:10});
    assert.equal(await read(),null);
    socket.onmessage({data:Uint8Array.of(0,255).buffer});
    assert.equal(await read(),'AP8=');
    const pending = read();
    if (stop === 'abort') controller.abort();
    if (stop === 'overflow') socket.onmessage({data:new ArrayBuffer(1024*1024+1)});
    if (stop === 'text') socket.onmessage({data:'text'});
    if (stop === 'disconnect') socket.onclose();
    await assert.rejects(pending);
    stream.close();
    assert.equal(closed,1);
  }
});

test('binary requests are limited to authorized attachment reads and reject oversized bodies', async () => {
  const program = compile('({attachment(){return this.http({path:"/file",response:"bytes"})},send(){return this.attachment()}})');
  const runtime = { signal: new AbortController().signal, policy: {origin:'https://api.example.org'},
    request: async () => new Response(Buffer.from([0,255])) };
  assert.deepEqual(await run(program,'attachment',{},runtime), {bytes:'AP8='});
  await assert.rejects(run(program,'send',{},runtime), e => e.info.kind === 'denied');
  await assert.rejects(run(program,'attachment',{}, { ...runtime, request: async () => new Response(Buffer.alloc(4194305)) }));
});

test('attachment failures expose bounded JSON to the handler, never as image bytes', async () => {
  const program = compile('({attachment(){return this.http({path:"/file",response:"bytes"})}})');
  const call = request=>run(program,'attachment',{}, {signal:new AbortController().signal,policy:{origin:'https://api.example.org'},request});
  for (const status of [200,401]) {
    assert.deepEqual(await call(async()=>Response.json({code:42},{status})),{status,data:{code:42}});
    assert.deepEqual(await call(async()=>Response.json('x'.repeat(65536),{status})),{status,data:null});
  }
});
