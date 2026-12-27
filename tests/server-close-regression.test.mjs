import test from 'node:test';
import assert from 'node:assert/strict';
import { createServer, request } from 'node:http';
import { setTimeout as delay } from 'node:timers/promises';
import { startServer } from '../src/server.mjs';

const auth = {authorization:'Bearer sandbox-token','content-type':'application/json'};

test('graceful close drains already accepted requests and replies produced by webhook handlers', {timeout:10000}, async t => {
  const callbacks=[];
  let resolveFirst;
  const receivedFirst = new Promise(resolve => { resolveFirst=resolve; });
  const bot = createServer(async (req,res) => {
    const chunks=[]; for await (const chunk of req) chunks.push(chunk);
    const value=JSON.parse(Buffer.concat(chunks)).entry[0].changes[0].value;
    if (value.messages) {
      callbacks.push('inbound');
      resolveFirst();
      await delay(30);
      const reply=await fetch(sandbox.url+'/v23.0/10001/messages',{method:'POST',headers:auth,body:JSON.stringify({to:value.messages[0].from,text:{body:'reply'}})});
      assert.equal(reply.status,200);
    } else if (value.statuses) callbacks.push('status');
    res.end('ok');
  });
  await new Promise(resolve=>bot.listen(0,'127.0.0.1',resolve));
  t.after(()=>new Promise(resolve=>bot.close(resolve)));
  const sandbox=await startServer();
  let stopped=false;
  t.after(async()=>{if(!stopped)await sandbox.close();});
  await fetch(sandbox.url+'/sandbox/webhook',{method:'POST',headers:auth,body:JSON.stringify({url:`http://127.0.0.1:${bot.address().port}`})});
  const data=JSON.stringify({text:{body:'before close'}});
  let resolveResponse, rejectResponse;
  const response=new Promise((resolve,reject)=>{resolveResponse=resolve;rejectResponse=reject;});
  const req=request(sandbox.url+'/sandbox/inbound',{method:'POST',headers:{...auth,'content-length':Buffer.byteLength(data),'connection':'close'}},res=>{
    res.resume();res.on('end',()=>resolveResponse(res.statusCode));
  });
  req.on('error',rejectResponse);
  req.flushHeaders();
  req.write(data.slice(0,1));
  await delay(50);
  const close=sandbox.close().then(()=>{stopped=true;});
  req.end(data.slice(1));
  assert.equal(await response,200);
  await receivedFirst;
  await close;
  assert.deepEqual(callbacks,['inbound','status']);
});

test('graceful close handles a connection whose HTTP headers are still arriving', {timeout:10000}, async t => {
  const {createConnection} = await import('node:net');
  const calls=[];
  let sandbox;
  const bot=createServer(async (req,res)=>{
    const chunks=[];for await(const chunk of req) chunks.push(chunk);
    const value=JSON.parse(Buffer.concat(chunks)).entry[0].changes[0].value;
    if(value.messages){
      calls.push('inbound');
      const response=await fetch(sandbox.url+'/v23.0/10001/messages',{method:'POST',headers:auth,body:JSON.stringify({to:value.messages[0].from,text:{body:'reply'}})});
      assert.equal(response.status,200);
    } else if(value.statuses) calls.push('status');
    res.end('ok');
  });
  await new Promise(resolve=>bot.listen(0,'127.0.0.1',resolve));
  t.after(()=>new Promise(resolve=>bot.close(resolve)));
  sandbox=await startServer();
  let stopped=false;t.after(async()=>{if(!stopped)await sandbox.close();});
  await fetch(sandbox.url+'/sandbox/webhook',{method:'POST',headers:auth,body:JSON.stringify({url:`http://127.0.0.1:${bot.address().port}`})});
  const url=new URL(sandbox.url);
  const socket=createConnection({host:url.hostname,port:Number(url.port)});
  t.after(()=>socket.destroy());
  await new Promise((resolve,reject)=>{socket.once('connect',resolve);socket.once('error',reject);});
  const result=new Promise(resolve=>{let raw='';socket.on('data',chunk=>raw+=chunk);socket.once('close',()=>resolve(raw));socket.on('error',()=>{});});
  socket.write('POST /sandbox/inbound HTTP/1.1\r\nHost: localhost\r\n');
  await delay(50);
  const close=sandbox.close().then(()=>{stopped=true;});
  const body=JSON.stringify({text:{body:'partial headers'}});
  socket.write(`Authorization: Bearer sandbox-token\r\nContent-Type: application/json\r\nContent-Length: ${Buffer.byteLength(body)}\r\nConnection: close\r\n\r\n${body}`);
  const raw=await result;
  await close;
  assert.doesNotMatch(raw,/HTTP\/1\.1 200/);
  assert.deepEqual(calls,[]);
});

test('graceful close does not wait for idle keep-alive connections', {timeout:3000}, async t => {
  const {Agent} = await import('node:http');
  const sandbox=await startServer();
  const agent=new Agent({keepAlive:true});
  t.after(()=>agent.destroy());
  const result=await new Promise((resolve,reject)=>{
    const req=request(sandbox.url+'/health',{agent},res=>{res.resume();res.once('end',()=>resolve(res.statusCode));});
    req.once('error',reject);req.end();
  });
  assert.equal(result,200);
  const first=sandbox.close();
  const second=sandbox.close();
  assert.equal(first,second);
  await first;
});
