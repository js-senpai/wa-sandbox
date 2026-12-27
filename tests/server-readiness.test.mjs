import test from 'node:test';
import assert from 'node:assert/strict';
import { startServer } from '../src/server.mjs';
import { Engine } from '../src/engine.mjs';
import { makeWASocket } from '../src/baileys.mjs';

const auth = {authorization:'Bearer sandbox-token','content-type':'application/json'};

test('closed Baileys socket does not reopen on its queued connection event', async () => {
  const engine = new Engine();
  const socket = makeWASocket({engine});
  const events=[];
  socket.ev.on('connection.update', event=>events.push(event.connection));
  socket.end();
  await Promise.resolve();
  assert.deepEqual(events,['close']);
  engine.close();
});

test('failed webhook verification reports subscriber failure', async t => {
  const server = await startServer();
  t.after(() => server.close());
  const {createServer} = await import('node:http');
  const closed = createServer();
  await new Promise(resolve => closed.listen(0,'127.0.0.1',resolve));
  const port = closed.address().port;
  await new Promise(resolve => closed.close(resolve));
  const response=await fetch(server.url+'/sandbox/webhook',{method:'POST',headers:auth,body:JSON.stringify({url:`http://127.0.0.1:${port}`,verifyToken:'token'})});
  assert.equal(response.status,502);
  assert.match((await response.json()).error.message,/verification/i);
});

test('IPv6 loopback server returns a usable URL', async t => {
  let server;
  try {server=await startServer({host:'::1'});} catch(error) {
    if (['EAFNOSUPPORT','EADDRNOTAVAIL','EPERM'].includes(error.code)) return t.skip('IPv6 loopback unavailable');
    throw error;
  }
  t.after(() => server.close());
  assert.equal(new URL(server.url).hostname,'[::1]');
  assert.equal((await fetch(server.url+'/health')).status,200);
});

test('webhook handler can inspect delivery log without waiting for itself', async t => {
  const {createServer} = await import('node:http');
  const sandbox=await startServer();
  t.after(()=>sandbox.close());
  let received;
  const receiver=createServer(async (req,res)=>{
    const response=await fetch(sandbox.url+'/sandbox/deliveries?wait=false',{headers:auth});
    received=await response.json();
    res.end('ok');
  });
  await new Promise(resolve=>receiver.listen(0,'127.0.0.1',resolve));
  t.after(()=>new Promise(resolve=>receiver.close(resolve)));
  await fetch(sandbox.url+'/sandbox/webhook',{method:'POST',headers:auth,body:JSON.stringify({url:`http://127.0.0.1:${receiver.address().port}`})});
  await fetch(sandbox.url+'/sandbox/inbound',{method:'POST',headers:auth,body:JSON.stringify({text:{body:'x'}})});
  const deliveries=await (await fetch(sandbox.url+'/sandbox/deliveries',{headers:auth})).json();
  assert.deepEqual(received,[]);
  assert.equal(deliveries.length,1);
  assert.equal(deliveries[0].status,200);
});

test('null JSON and malformed multipart are reported as client errors', async t => {
  const server = await startServer();
  t.after(() => server.close());
  for (const path of ['/v23.0/10001/messages','/sandbox/status']) {
    const response=await fetch(server.url+path,{method:'POST',headers:auth,body:'null'});
    assert.equal(response.status,400);
  }
  const response=await fetch(server.url+'/v23.0/10001/media',{method:'POST',headers:{authorization:auth.authorization,'content-type':'multipart/form-data'},body:'bad'});
  assert.equal(response.status,400);
  const cancellation=await fetch(server.url+'/sandbox/failure',{method:'POST',headers:auth,body:'null'});
  assert.equal(cancellation.status,200);
});
