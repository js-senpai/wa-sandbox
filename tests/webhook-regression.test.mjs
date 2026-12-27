import test from 'node:test';
import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { startServer } from '../src/server.mjs';

const headers = { authorization: 'Bearer sandbox-token', 'content-type': 'application/json' };
const post = (url, path, data) => fetch(url + path, { method: 'POST', headers, body: JSON.stringify(data) });

test('invalid webhook URLs are client errors and failure injection can be cancelled', async t => {
  const server = await startServer();
  t.after(() => server.close());
  for (const data of [{url:'not-a-url'}, {}, null]) {
    assert.equal((await post(server.url, '/sandbox/webhook', data)).status, 400);
  }
  await post(server.url, '/sandbox/failure', {});
  await post(server.url, '/sandbox/failure', {cancel:true});
  assert.equal((await post(server.url, '/v23.0/10001/messages', {to:'15550100100', text:{body:'ok'}})).status, 200);
});

test('webhook registration survives restart and retries carry identifiers', async t => {
  const dir = await mkdtemp(join(tmpdir(), 'wa-webhook-'));
  t.after(() => rm(dir, {recursive:true, force:true}));
  const calls = [];
  const receiver = createServer((req, res) => {
    calls.push([req.headers['x-sandbox-sequence'], req.headers['x-sandbox-attempt']]);
    res.writeHead(calls.length === 1 ? 503 : 200).end();
  });
  await new Promise(resolve => receiver.listen(0, '127.0.0.1', resolve));
  t.after(() => new Promise(resolve => receiver.close(resolve)));
  const database = join(dir, 'state.sqlite');
  let server = await startServer({database});
  assert.equal((await post(server.url, '/sandbox/webhook', {url:`http://127.0.0.1:${receiver.address().port}`})).status, 200);
  await server.close();
  server = await startServer({database});
  t.after(() => server.close());
  await post(server.url, '/sandbox/inbound', {text:{body:'hello'}});
  const deliveries = await (await fetch(server.url + '/sandbox/deliveries', {headers})).json();
  assert.equal(deliveries.length, 2);
  assert.deepEqual(calls.map(c => c[1]), ['1','2']);
  assert.equal(calls[0][0], calls[1][0]);
});

test('scenario expects a reply newer than its send, including a fast reply', async t => {
  const { Sandbox } = await import('../src/index.mjs');
  const sandbox = await Sandbox.start();
  t.after(() => sandbox.stop());
  const outbound = () => post(sandbox.url, '/v23.0/10001/messages', {to:'15550100100', text:{body:'reply'}});
  await outbound();
  await assert.rejects(sandbox.run([{send:'no bot'}, {expect:'reply',timeout:50}]), /Expected reply/);
  const receiver = createServer(async (req, res) => {
    const chunks=[]; for await (const chunk of req) chunks.push(chunk);
    const value=JSON.parse(Buffer.concat(chunks)).entry[0].changes[0].value;
    if(value.messages) await outbound();
    res.end('ok');
  });
  await new Promise(resolve => receiver.listen(0, '127.0.0.1', resolve));
  t.after(() => new Promise(resolve => receiver.close(resolve)));
  await sandbox.webhook(`http://127.0.0.1:${receiver.address().port}`);
  await sandbox.run([{send:'new message'}, {expect:'reply',timeout:1000}]);
});

test('webhook timeout retries retain the original subscriber and carry attempt headers', async t => {
  const calls = [];
  let replacementCalls = 0;
  const replacement = createServer((req, res) => { replacementCalls++; res.end('ok'); });
  await new Promise(resolve => replacement.listen(0, '127.0.0.1', resolve));
  t.after(() => new Promise(resolve => replacement.close(resolve)));
  const sandbox = await startServer();
  t.after(() => sandbox.close());
  const receiver = createServer(async (req, res) => {
    calls.push([req.headers['x-sandbox-sequence'], req.headers['x-sandbox-attempt']]);
    if (calls.length === 1) {
      await post(sandbox.url, '/sandbox/webhook', {url:`http://127.0.0.1:${replacement.address().port}`});
      await new Promise(resolve => setTimeout(resolve, 2700));
    }
    res.end('ok');
  });
  await new Promise(resolve => receiver.listen(0, '127.0.0.1', resolve));
  t.after(() => new Promise(resolve => receiver.close(resolve)));
  await post(sandbox.url, '/sandbox/webhook', {url:`http://127.0.0.1:${receiver.address().port}`});
  await post(sandbox.url, '/sandbox/inbound', {text:{body:'timeout'}});
  const deliveries = await (await fetch(sandbox.url + '/sandbox/deliveries', {headers})).json();
  assert.equal(deliveries.length, 2);
  assert.ok(deliveries[0].error);
  assert.equal(deliveries[1].status, 200);
  assert.deepEqual(calls.map(item => item[1]), ['1','2']);
  assert.equal(calls[0][0], calls[1][0]);
  assert.equal(replacementCalls, 0);
  await post(sandbox.url, '/sandbox/inbound', {text:{body:'next'}});
  await fetch(sandbox.url + '/sandbox/deliveries', {headers});
  assert.equal(replacementCalls, 1);
});
