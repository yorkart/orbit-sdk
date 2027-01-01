import test from 'node:test';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { createInterface } from 'node:readline';
import { fileURLToPath } from 'node:url';
import { once } from 'node:events';
import { createServer } from 'node:http';
import { mkdtemp, rm, stat, symlink } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { defineImConnector } from '../index.js';

function runtime(t, root) {
  const runner = fileURLToPath(new URL('../runner.mjs', import.meta.url));
  const child = spawn(process.execPath, ['--permission', ...['engine','storage','command','socket','im-events'].map(file =>
    '--allow-fs-read=' + fileURLToPath(new URL('../' + file + '.mjs', import.meta.url))),
    ...(root ? ['--allow-fs-read=' + root, '--allow-fs-write=' + root] : []), runner], {
    stdio: ['pipe', 'pipe', 'ignore'], env: {},
  });
  t.after(() => child.kill());
  const lines = createInterface({ input: child.stdout })[Symbol.asyncIterator]();
  const send = frame => child.stdin.write(JSON.stringify(frame) + '\n');
  const receive = async () => JSON.parse((await lines.next()).value);
  return {
    send, receive, child,
    async load(handlers) {
      send({ id: 0, method: 'initialize', params: { api: 2, handlers, root } });
      assert.deepEqual(await receive(), { id: 0, type: 'result', result: { api: 2 } });
    },
    call(id, name, input, policy) { send({ id, method:'invoke', params:{ name, input, policy } }); },
  };
}

test('a single invocation emits ordered batches without any acknowledgement or network proxy', async t => {
  const server = createServer((req,res) => res.end(JSON.stringify({ page:req.url }))).listen(0,'127.0.0.1');
  await once(server, 'listening');
  t.after(() => server.close());
  const origin = 'http://127.0.0.1:' + server.address().port;
  const w = runtime(t);
  await w.load(`({ async pollIntake(path){
    const page = await this.http({path});
    await this.publish({publish:[page]});
    await this.publish({publish:[],checkpoint:"next"});
    return [];
  } })`);
  w.call(1,'pollIntake','/items',{origin,git:true,publish:true});
  for (const [i, value] of [{publish:[{page:'/items'}]},{publish:[],checkpoint:'next'}].entries()) {
    assert.deepEqual(await w.receive(), {id:1,type:'event',sequence:i+1,value:{kind:'batch',value,failed:false}});
  }
  assert.deepEqual(await w.receive(), {id:1,type:'result',result:[]});
  w.call(2,'pollIntake','//example.invalid',{origin,git:true,publish:true});
  assert.equal((await w.receive()).error.kind,'denied');
});

test('stream cancellation is per call and an event never requires a reply', async t => {
  const w = runtime(t);
  await w.load('({async listen(){await this.emit({type:"ready"});await this.delay(60000)}, ok(){return true}})');
  w.call(1,'listen',{}, {stream:true,events:true});
  assert.equal((await w.receive()).value.value.type,'ready');
  w.send({method:'cancel',params:{call:1}});
  w.call(2,'ok',{});
  assert.deepEqual(await w.receive(),{id:2,type:'result',result:true});
});

test('UUID storage isolates secrets, rejects traversal and symlinks and survives restart', async t => {
  const root = await mkdtemp(join(tmpdir(),'orbit-sdk-'));
  t.after(() => rm(root,{recursive:true,force:true}));
  const handlers = `({async save(){await this.secrets.set("key","private"); return this.storage.get("key")},
    async read(key){return this.secrets.get(key)}, async erase(){await this.secrets.delete("key");return this.secrets.list()} })`;
  const w = runtime(t,root);
  await w.load(handlers);
  w.call(1,'save',null,{storage:true});
  assert.equal((await w.receive()).result,null);
  assert.equal((await stat(join(root,'secrets/key'))).mode & 0o777,0o600);
  w.child.kill();
  const next = runtime(t,root);
  await next.load(handlers);
  await symlink('key',join(root,'secrets','link'));
  for (const key of ['..','../key','link','/etc/passwd']) {
    next.call(2,'read',key,{storage:true});
    assert.equal((await next.receive()).type,'error');
  }
  next.call(3,'read','key',{storage:true});
  assert.equal((await next.receive()).result,'private');
  next.call(4,'read','key');
  assert.equal((await next.receive()).error.kind,'metadata');
  next.call(5,'erase',null,{storage:true});
  assert.deepEqual((await next.receive()).result,[]);
});

test('rejects legacy initialization and IM capability mismatches', async t => {
  const { child, send } = runtime(t);
  const done = once(child, 'exit');
  send({ id: 0, method: 'initialize', params: { api: 1, handlers: '{}' } });
  assert.equal((await done)[0],70);
  const input = { html:'<form></form>', id:'chat-service', name:'Chat', version:'1.0.0', origin:'https://chat.example.org', handlers:'({async listen(){}})' };
  assert.throws(()=>defineImConnector({...input,capabilities:['message.history']}));
  assert.equal(defineImConnector({...input,capabilities:['message.listen']}).api,2);
});

test('interactive auth and session operations are available to installed IM plugins', async t => {
  const input = { id:'custom-chat', name:'Chat', version:'1.0.0', origin:'https://example.org', html:'<form/>', handlers:'({})' };
  assert.throws(() => defineImConnector({...input, html:undefined, capabilities:['message.listen']}), /settings HTML/);
  const capabilities = ['message.send','auth.connect','session.refresh'];
  assert.deepEqual(defineImConnector({...input, capabilities}).capabilities, capabilities);
  for (const bad of [['message.send','message.reply'], ['message.listen','git.listen'], ['auth.connect'], ['message.send','auth.qr'], ['message.listen','session.refresh']])
    assert.throws(() => defineImConnector({...input,capabilities:bad}));
  const root = await mkdtemp(join(tmpdir(), 'sdk-session-'));
  t.after(() => rm(root,{recursive:true,force:true}));
  const w = runtime(t,root);
  await w.load('({ update([old,next]) { return this.storage.compareExchange("context",old,next) }, request(origin) {return this.http({origin,path:"/"})} })');
  for (const [id,old,next,expected] of [[1,null,'first',true],[2,'first','second',true],[3,'first',null,false]]) {
    w.call(id,'update',[old,next],{storage:true});
    assert.equal((await w.receive()).result,expected);
  }
  for(const origin of ['https://other.org','https://badexample.org','https://sub.example.org:1234','http://sub.example.org']) {
    w.call(4,'request',origin,{origin:'https://example.org',domains:['example.org']});
    assert.equal((await w.receive()).error.kind,'denied');
  }
});

test('connection caches are private to a worker, credential-bound and unavailable to UI operations', async t => {
  const a = runtime(t), b = runtime(t);
  const backend = '({async test({set}) { if (set) await this.cache.set("token",set); return this.cache.get("token"); }})';
  for (const worker of [a,b]) await worker.load(backend);
  const call = async (worker, secret, set, storage = true) => {
    worker.call(1, 'test', { secret, set }, { storage });
    return worker.receive();
  };
  assert.equal((await call(a,'one','value')).result, 'value');
  assert.equal((await call(b,'one')).result, null);
  assert.equal((await call(a,'one',undefined,false)).type, 'error');
  assert.equal((await call(a,'one')).result, 'value');
  assert.equal((await call(a,'two')).result, null);
  assert.equal((await call(a,'one')).result, null);
});

const message = { id:'one',chat:'room',sender:'user',time:1,text:'hello',direct:false,mentioned:true,
  human:true,root:'',thread:'',parent:'' };

test('a restarted listener replays a journaled message until the host admits it', async t => {
  const { acknowledge } = await import('../storage.mjs');
  const root = await mkdtemp(join(tmpdir(),'orbit-inbox-'));
  t.after(() => rm(root,{recursive:true,force:true}));
  async function listen(write) {
    const w = runtime(t, root);
    await w.load('({async listen(write){await this.emit({type:"ready"});if(write)await this.emit({type:"message",message:write})}})');
    w.call(1,'listen',write && message,{stream:true,events:true,storage:true,...(write && {socketDomains:['example.org']})});
    assert.equal((await w.receive()).value.value.type,'ready');
    return w.receive();
  }
  const first = await listen(true);
  assert.equal(first.value.value.message.id,'one');
  assert.deepEqual(await listen(false), first);
  assert.throws(() => acknowledge(root, '../secrets/token'));
  acknowledge(root, first.value.receipt);
  assert.equal((await listen(false)).type,'result');
});

test('invalid live and corrupt persisted messages cannot block later replay', async t => {
  const { acknowledge, journal } = await import('../storage.mjs');
  const { isImMessage } = await import('../im-events.mjs');
  const { readdir, writeFile } = await import('node:fs/promises');
  const root = await mkdtemp(join(tmpdir(),'orbit-quarantine-'));
  t.after(() => rm(root,{recursive:true,force:true}));
  const events = [];
  const send = journal(root, async frame => events.push(frame));
  const emit = m => send({kind:'event',value:{type:'message', message:m}});
  const ready = {kind:'event',value:{type:'ready'}};
  for (const bad of [{id:''},{time:Infinity},{images:['x','x']},{extra:true},{images:['a'.repeat(513)]},
    {images:Array.from({length:257},(_,i)=>String(i))}]) {
    assert.equal(isImMessage({...message,...bad}),false);
    await emit({...message,...bad});
    assert.equal(events.pop().value.type,'invalid');
  }
  await emit(message);
  const good = events.pop();
  const dir = join(root,'inbox');
  assert.deepEqual(await readdir(dir),[good.receipt]);
  for (const [i,text] of ['{', 'null', '{"type":"message","message":{}}'].entries())
    await writeFile(join(dir,'1000000000000-00000000-' + 'a'.repeat(35) + i),text);
  await send(ready);
  assert.deepEqual(events.splice(0).map(f=>f.value.type),['ready','invalid','invalid','invalid','message']);
  await assert.rejects(journal(root, async f=>{ if (f.receipt) throw Error('busy'); })(ready),/busy/);
  await send(ready);
  assert.deepEqual(events,[ready,good]);
  acknowledge(root,good.receipt);
  assert.equal((await readdir(dir)).filter(name=>name.startsWith('.invalid-')).length,3);
});

test('late token rejection cannot clear a more recent grant', async t => {
  const w = runtime(t);
  await w.load('({async check(){await this.cache.set("token","B");return [await this.cache.delete("token","A"),await this.cache.get("token"),await this.cache.delete("token","B")]}})');
  w.call(1,'check',{}, {storage:true});
  assert.deepEqual((await w.receive()).result,[false,'B',true]);
});
