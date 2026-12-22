import { test } from 'node:test';
import assert from 'node:assert/strict';
import { Engine } from '../src/engine.mjs';
import { Client, MessageMedia } from '../src/webjs.mjs';
import { makeWASocket } from '../src/baileys.mjs';

test('webjs addresses incoming messages to the business and preserves media type', async () => {
  const engine = new Engine();
  const client = new Client({engine});
  await client.initialize();
  let incoming;
  client.on('message', message => { incoming = message; });
  engine.message('inbound', {from:'15550100100',type:'text',text:{body:'hi'}});
  assert.equal(incoming.to, '15550100001@c.us');
  assert.equal(incoming.from, '15550100100@c.us');
  const sent = await client.sendMessage('15550100100@c.us', new MessageMedia('image/png','YQ=='));
  assert.equal(sent.type, 'image');
  await client.destroy();
});

test('Baileys readMessages emits one update for a newly read inbound message', async () => {
  const engine = new Engine();
  const socket = makeWASocket({engine});
  const message = engine.message('inbound', {from:'15550100100',type:'text',text:{body:'hi'}});
  const updates = [];
  socket.ev.on('messages.update', update => updates.push(update));
  await socket.readMessages([{id:message.id}]);
  await socket.readMessages([{id:message.id}]);
  assert.equal(updates.length, 1);
  assert.equal(updates[0][0].key.fromMe, false);
  assert.equal(updates[0][0].update.status, 4);
  socket.end();
});

test('read status persists even when an update listener throws', async t => {
  const { mkdtemp, rm } = await import('node:fs/promises');
  const { tmpdir } = await import('node:os');
  const { join } = await import('node:path');
  const directory = await mkdtemp(join(tmpdir(), 'wa-read-'));
  t.after(() => rm(directory, {recursive:true, force:true}));
  const database = join(directory, 'state.sqlite');
  const engine = new Engine({database});
  const socket = makeWASocket({engine});
  const first = engine.message('inbound',{text:{body:'first'}});
  const second = engine.message('inbound',{text:{body:'second'}});
  socket.ev.on('messages.update', () => { throw new Error('listener failed'); });
  await assert.rejects(socket.readMessages([{id:first.id}, {id:second.id}]), /listener failed/);
  socket.end(); engine.close();
  const restored = new Engine({database});
  try { assert.deepEqual(restored.state.messages.map(m => m.status), ['read','read']); }
  finally { restored.close(); }
});
