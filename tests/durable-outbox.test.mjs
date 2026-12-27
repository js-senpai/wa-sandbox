import test from 'node:test';
import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { createInterface } from 'node:readline';
import { startServer } from '../src/server.mjs';

const headers={authorization:'Bearer sandbox-token','content-type':'application/json'};
const post=(url,path,data)=>fetch(url+path,{method:'POST',headers,body:JSON.stringify(data)});

async function startChild(database, webhookUrl, exitOnEvent=false) {
  const code = `import {startServer} from './src/server.mjs';const s=await startServer({database:process.argv[1],webhookUrl:process.argv[2] || undefined});if(process.argv[3] === 'exit-on-event') s.engine.on('event',()=>process.exit(91));console.log(s.url);`;
  const child=spawn(process.execPath,['--input-type=module','-e',code,database,webhookUrl || '',exitOnEvent ? 'exit-on-event' : ''],{stdio:['ignore','pipe','pipe']});
  const rl=createInterface({input:child.stdout});
  const [url]=await Promise.race([once(rl,'line'),once(child,'exit').then(()=>{throw new Error('child exited');})]);
  rl.close();
  return {child,url};
}

test('committed delivery survives a process crash and keeps the same delivery id', {timeout:8000}, async t=>{
  const dir=await mkdtemp(join(tmpdir(),'wa-outbox-'));
  const db=join(dir,'state.sqlite');
  const held=[];const calls=[];
  let firstResolve;const first=new Promise(resolve=>{firstResolve=resolve;});
  const receiver=createServer((req,res)=>{
    calls.push(req.headers['x-sandbox-delivery-id']);
    req.resume();
    if(calls.length===1){held.push(res);firstResolve();} else res.end('ok');
  });
  await new Promise(resolve=>receiver.listen(0,'127.0.0.1',resolve));
  t.after(async()=>{for(const response of held)response.destroy();await new Promise(resolve=>receiver.close(resolve));await rm(dir,{recursive:true,force:true});});
  const a=await startChild(db);
  t.after(()=>{if(a.child.exitCode===null && a.child.signalCode===null)a.child.kill('SIGKILL');});
  await post(a.url,'/sandbox/webhook',{url:`http://127.0.0.1:${receiver.address().port}`});
  assert.equal((await post(a.url,'/sandbox/inbound',{text:{body:'hello'}})).status,200);
  await first;
  const exited=once(a.child,'exit');a.child.kill('SIGKILL');await exited;
  const b=await startServer({database:db});
  t.after(()=>b.close());
  const deliveries=await (await fetch(b.url+'/sandbox/deliveries',{headers})).json();
  assert.equal(calls.length,2);
  assert.ok(calls[0]);
  assert.equal(calls[0],calls[1]);
  assert.equal(deliveries.at(-1).status,200);
});

test('events sent without a subscriber are not replayed after registration', {timeout:5000}, async t=>{
  const calls=[];
  const receiver=createServer((req,res)=>{calls.push(1);res.end('ok');});
  await new Promise(resolve=>receiver.listen(0,'127.0.0.1',resolve));
  t.after(()=>new Promise(resolve=>receiver.close(resolve)));
  const server=await startServer();t.after(()=>server.close());
  await post(server.url,'/sandbox/inbound',{text:{body:'before registration'}});
  assert.equal(server.engine.db.prepare('SELECT count(*) AS count FROM webhook_outbox').get().count,0);
  await post(server.url,'/sandbox/webhook',{url:`http://127.0.0.1:${receiver.address().port}`});
  assert.deepEqual(await (await fetch(server.url+'/sandbox/deliveries',{headers})).json(),[]);
  assert.equal(calls.length,0);
});

test('unstarted delivery recovers its prior subscriber if startup URL is omitted', {timeout:8000}, async t=>{
  const dir=await mkdtemp(join(tmpdir(),'wa-fallback-'));const db=join(dir,'state.sqlite');
  const calls=[];const held=[];let resolveFirst;const first=new Promise(resolve=>{resolveFirst=resolve;});
  const receiver=createServer((req,res)=>{
    req.resume();calls.push(req.headers['x-sandbox-delivery-id']);
    if(calls.length===1){held.push(res);resolveFirst();}else res.end('ok');
  });
  await new Promise(resolve=>receiver.listen(0,'127.0.0.1',resolve));
  t.after(async()=>{for(const response of held)response.destroy();await new Promise(resolve=>receiver.close(resolve));await rm(dir,{recursive:true,force:true});});
  const a=await startChild(db,`http://127.0.0.1:${receiver.address().port}`);
  t.after(()=>{if(a.child.exitCode===null && a.child.signalCode===null)a.child.kill('SIGKILL');});
  await post(a.url,'/sandbox/inbound',{text:{body:'first'}});await first;
  await post(a.url,'/sandbox/inbound',{text:{body:'second'}});
  const exit=once(a.child,'exit');a.child.kill('SIGKILL');await exit;
  const b=await startServer({database:db});t.after(()=>b.close());
  const records=await (await fetch(b.url+'/sandbox/deliveries',{headers})).json();
  assert.equal(calls.length,3);
  assert.equal(calls[0],calls[1]);
  assert.notEqual(calls[1],calls[2]);
  assert.deepEqual(records.map(r=>r.status),[200,200]);
});

test('a conflicting state write rolls back its webhook task', {timeout:5000}, async t=>{
  const {Engine}=await import('../src/engine.mjs');
  const dir=await mkdtemp(join(tmpdir(),'wa-outbox-conflict-'));const db=join(dir,'state.sqlite');
  t.after(()=>rm(dir,{recursive:true,force:true}));
  const server=await startServer({database:db});t.after(()=>server.close());
  const other=new Engine({database:db});t.after(()=>other.close());
  await post(server.url,'/sandbox/webhook',{url:'http://127.0.0.1:1'});
  other.message('inbound',{text:{body:'other'}});
  const response=await post(server.url,'/sandbox/inbound',{text:{body:'conflict'}});
  assert.equal(response.status,409);
  assert.equal(server.engine.db.prepare('SELECT count(*) AS count FROM webhook_outbox').get().count,0);
  assert.deepEqual(await (await fetch(server.url+'/sandbox/deliveries',{headers})).json(),[]);
});

test('reset waits for current delivery and atomically clears queue and attempt history', {timeout:5000}, async t=>{
  let response;let resolveFirst;const first=new Promise(resolve=>{resolveFirst=resolve;});
  const receiver=createServer((req,res)=>{req.resume();response=res;resolveFirst();});
  await new Promise(resolve=>receiver.listen(0,'127.0.0.1',resolve));
  t.after(()=>new Promise(resolve=>receiver.close(resolve)));
  const server=await startServer();t.after(()=>server.close());
  await post(server.url,'/sandbox/webhook',{url:`http://127.0.0.1:${receiver.address().port}`});
  await post(server.url,'/sandbox/inbound',{text:{body:'before reset'}});await first;
  const resetting=post(server.url,'/sandbox/reset',{});response.end('ok');
  assert.equal((await resetting).status,200);
  assert.equal(server.engine.db.prepare('SELECT count(*) AS count FROM webhook_outbox').get().count,0);
  assert.deepEqual(await (await fetch(server.url+'/sandbox/deliveries',{headers})).json(),[]);
});

test('exhausted webhook remains inspectable and can be retried after subscriber recovery', {timeout:6000}, async t=>{
  const dir=await mkdtemp(join(tmpdir(),'wa-failed-'));const db=join(dir,'state.sqlite');
  t.after(()=>rm(dir,{recursive:true,force:true}));
  const calls=[];let healthy=false;
  const receiver=createServer((req,res)=>{req.resume();calls.push(req.headers['x-sandbox-delivery-id']);res.writeHead(healthy?200:503).end();});
  await new Promise(resolve=>receiver.listen(0,'127.0.0.1',resolve));
  t.after(()=>new Promise(resolve=>receiver.close(resolve)));
  let a=await startServer({database:db});
  t.after(async()=>{if(a) await a.close();});
  await post(a.url,'/sandbox/webhook',{url:`http://127.0.0.1:${receiver.address().port}`});
  await post(a.url,'/sandbox/inbound',{text:{body:'fixture'}});
  let records=await (await fetch(a.url+'/sandbox/deliveries',{headers})).json();
  assert.deepEqual(records.map(r=>r.status),[503,503,503]);
  let items=await (await fetch(a.url+'/sandbox/outbox',{headers})).json();
  assert.deepEqual(items.map(i=>[i.state,i.attempts]),[['failed',3]]);
  assert.equal(items[0].id,calls[0]);
  assert.equal((await fetch(a.url+'/sandbox/outbox')).status,401);
  await a.close();a=null;healthy=true;
  const b=await startServer({database:db});t.after(()=>b.close());
  let replacementCalls=0;
  const replacement=createServer((req,res)=>{replacementCalls++;res.end('ok');});
  await new Promise(resolve=>replacement.listen(0,'127.0.0.1',resolve));
  t.after(()=>new Promise(resolve=>replacement.close(resolve)));
  await post(b.url,'/sandbox/webhook',{url:`http://127.0.0.1:${replacement.address().port}`});
  assert.equal((await post(b.url,'/sandbox/outbox/retry',{id:'unknown'})).status,404);
  assert.equal((await post(b.url,'/sandbox/outbox/retry',{id:items[0].id})).status,200);
  records=await (await fetch(b.url+'/sandbox/deliveries',{headers})).json();
  assert.deepEqual(records.map(r=>r.status),[503,503,503,200]);
  assert.equal(calls[3],calls[0]);
  assert.equal(replacementCalls,0);
  items=await (await fetch(b.url+'/sandbox/outbox',{headers})).json();
  assert.deepEqual(items,[]);
});

test('reset during a direct engine delivery does not restore discarded attempt history', {timeout:5000}, async t=>{
  let response;let resolveFirst;const first=new Promise(resolve=>{resolveFirst=resolve;});
  const receiver=createServer((req,res)=>{req.resume();response=res;resolveFirst();});
  await new Promise(resolve=>receiver.listen(0,'127.0.0.1',resolve));
  t.after(()=>new Promise(resolve=>receiver.close(resolve)));
  const server=await startServer();t.after(()=>server.close());
  await post(server.url,'/sandbox/webhook',{url:`http://127.0.0.1:${receiver.address().port}`});
  await post(server.url,'/sandbox/inbound',{text:{body:'before reset'}});await first;
  server.engine.reset();response.end('ok');
  assert.deepEqual(await (await fetch(server.url+'/sandbox/deliveries',{headers})).json(),[]);
});

test('storage error keeps delivery pending and it can be rescheduled', {timeout:6000}, async t=>{
  const {DatabaseSync}=await import('node:sqlite');
  const dir=await mkdtemp(join(tmpdir(),'wa-outbox-lock-'));const db=join(dir,'state.sqlite');
  t.after(()=>rm(dir,{recursive:true,force:true}));
  let firstResolve;const first=new Promise(resolve=>{firstResolve=resolve;});let held;let calls=0;
  const receiver=createServer((req,res)=>{req.resume();calls++;if(calls===1){held=res;firstResolve();}else res.end('ok');});
  await new Promise(resolve=>receiver.listen(0,'127.0.0.1',resolve));
  t.after(()=>new Promise(resolve=>receiver.close(resolve)));
  const server=await startServer({database:db});t.after(()=>server.close());
  await post(server.url,'/sandbox/webhook',{url:`http://127.0.0.1:${receiver.address().port}`});
  await post(server.url,'/sandbox/inbound',{text:{body:'storage failure'}});await first;
  const lock=new DatabaseSync(db);lock.exec('BEGIN EXCLUSIVE');
  held.end('ok');
  await new Promise(resolve=>setTimeout(resolve,100));
  lock.exec('ROLLBACK');lock.close();
  const items=await (await fetch(server.url+'/sandbox/outbox',{headers})).json();
  assert.equal(items.length,1);
  assert.equal(items[0].state,'pending');
  assert.equal((await post(server.url,'/sandbox/outbox/retry',{id:items[0].id})).status,200);
  const records=await (await fetch(server.url+'/sandbox/deliveries',{headers})).json();
  assert.equal(records.at(-1).status,200);
  assert.equal(calls,2);
});

test('outbox is committed before event listeners can terminate the engine', {timeout:6000}, async t=>{
  const dir=await mkdtemp(join(tmpdir(),'wa-outbox-atomic-'));const db=join(dir,'state.sqlite');
  const calls=[];const receiver=createServer((req,res)=>{req.resume();calls.push(req.headers['x-sandbox-delivery-id']);res.end('ok');});
  await new Promise(resolve=>receiver.listen(0,'127.0.0.1',resolve));
  t.after(async()=>{await new Promise(resolve=>receiver.close(resolve));await rm(dir,{recursive:true,force:true});});
  const a=await startChild(db,`http://127.0.0.1:${receiver.address().port}`,true);
  t.after(()=>{if(a.child.exitCode===null && a.child.signalCode===null)a.child.kill('SIGKILL');});
  const exited=once(a.child,'exit');
  await assert.rejects(post(a.url,'/sandbox/inbound',{text:{body:'persist before dispatch'}}));
  const [code]=await exited;assert.equal(code,91);
  const b=await startServer({database:db});t.after(()=>b.close());
  const deliveries=await (await fetch(b.url+'/sandbox/deliveries',{headers})).json();
  assert.equal(b.engine.state.messages[0].text.body,'persist before dispatch');
  assert.equal(deliveries.length,1);
  assert.equal(deliveries[0].status,200);
  assert.ok(calls[0]);
});
