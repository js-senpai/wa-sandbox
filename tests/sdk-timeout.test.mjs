import test from 'node:test';
import assert from 'node:assert/strict';
import {createServer} from 'node:http';
import {Sandbox} from '../src/index.mjs';

async function hangingServer(t) {
  const server=createServer(() => {});
  await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));
  t.after(()=>new Promise(resolve=>{server.closeAllConnections();server.close(resolve);}));
  return `http://127.0.0.1:${server.address().port}`;
}

test('scenario deadline bounds a nonresponsive messages request and reports transport timeout', async t => {
  const sandbox=new Sandbox(await hangingServer(t));
  const started=performance.now();
  await assert.rejects(sandbox.run([{expect:'missing',timeout:120}]), {code:'SANDBOX_REQUEST_TIMEOUT'});
  assert.ok(performance.now()-started<1500);
});

test('request accepts an explicit timeout for stalled response bodies', async t => {
  const server=createServer((req,res)=>{res.writeHead(200,{'content-type':'application/json'});res.write('{');});
  await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));
  t.after(()=>new Promise(resolve=>{server.closeAllConnections();server.close(resolve);}));
  const sandbox=new Sandbox(`http://127.0.0.1:${server.address().port}`);
  await assert.rejects(sandbox.request('/sandbox/messages',undefined,{timeoutMs:120}),{code:'SANDBOX_REQUEST_TIMEOUT'});
});

test('zero scenario timeout performs one real HTTP snapshot', async t => {
  const server=createServer((req,res)=>{
    res.writeHead(200,{'content-type':'application/json'});
    res.end(JSON.stringify([{id:'message',direction:'outbound',peer:'15550100100',text:{body:'ready'}}]));
  });
  await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));
  t.after(()=>new Promise(resolve=>{server.closeAllConnections();server.close(resolve);}));
  const sandbox=new Sandbox(`http://127.0.0.1:${server.address().port}`);
  await sandbox.run([{expect:'ready',timeout:0}]);
});

test('a reply arriving after the deadline is not accepted', async () => {
  const sandbox = new Sandbox('http://unused');
  sandbox.messages = async () => {
    await new Promise(resolve=>setTimeout(resolve,50));
    return [{id:'late',direction:'outbound',text:{body:'late'}}];
  };
  await assert.rejects(sandbox.run([{expect:'late',timeout:10}]),{code:'SANDBOX_REPLY_NOT_FOUND'});
});

test('a missing reply from a healthy API remains an assertion error', async t => {
  const server=createServer((req,res)=>{res.writeHead(200,{'content-type':'application/json'});res.end('[]');});
  await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));
  t.after(()=>new Promise(resolve=>{server.closeAllConnections();server.close(resolve);}));
  const sandbox=new Sandbox(`http://127.0.0.1:${server.address().port}`);
  await assert.rejects(sandbox.run([{expect:'missing',timeout:150}]),{code:'SANDBOX_REPLY_NOT_FOUND'});
});
