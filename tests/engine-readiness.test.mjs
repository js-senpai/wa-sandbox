import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { Engine, USER } from '../src/engine.mjs';

const text = body => ({text:{body}});

test('concurrent SQLite engines reject stale writes without losing committed state', async t => {
  const dir = await mkdtemp(join(tmpdir(), 'wa-cas-'));
  t.after(() => rm(dir, {recursive:true, force:true}));
  const database = join(dir, 'state.sqlite');
  const a = new Engine({database, now:1000});
  const b = new Engine({database, now:1000});
  try {
    a.message('inbound',text('first'));
    assert.throws(() => b.message('inbound',text('lost')), {status:409});
    assert.deepEqual(b.state.messages.map(m=>m.text.body), ['first']);
    b.message('inbound',text('second'));
    assert.throws(() => a.reset(), {status:409});
    assert.deepEqual(a.state.messages.map(m=>m.text.body), ['first','second']);
  } finally {a.close();b.close();}
  const reopened = new Engine({database});
  try { assert.deepEqual(reopened.state.messages.map(m=>m.text.body), ['first','second']); }
  finally {reopened.close();}
});

test('commits outbound message and status before dispatch, even when a listener throws', async t => {
  const dir = await mkdtemp(join(tmpdir(), 'wa-event-'));
  t.after(() => rm(dir, {recursive:true, force:true}));
  const database = join(dir, 'state.sqlite');
  const engine = new Engine({database, now:1000});
  const dispatched = [];
  engine.on('event', event => { dispatched.push(event.kind); if (event.kind === 'message') throw new Error('listener failed'); });
  assert.throws(() => engine.message('outbound',{to:USER,...text('hello')}), /listener failed/);
  assert.deepEqual(dispatched, ['message','status']);
  engine.close();
  const reopened = new Engine({database});
  try {
    assert.equal(reopened.state.messages.length, 1);
    assert.deepEqual(reopened.state.events.map(e=>e.kind), ['message','status']);
    assert.deepEqual(reopened.state.events.map(e=>e.sequence), [1,2]);
    assert.equal(reopened.state.events[1].value.id, reopened.state.messages[0].id);
  } finally {reopened.close();}
});

test('nested sends dispatch events in their persisted sequence order', () => {
  const engine = new Engine({now:1000});
  const seen = [];
  engine.on('event', event => {
    seen.push(event.sequence);
    if (event.sequence === 1) engine.message('outbound',{to:USER,...text('nested')});
  });
  try {
    engine.message('outbound',{to:USER,...text('outer')});
    assert.deepEqual(seen, [1,2,3,4]);
    assert.deepEqual(engine.state.events.map(event => event.sequence), seen);
  } finally {engine.close();}
});

test('opens legacy database and detects state changes even when JSON is unchanged', async t => {
  const { DatabaseSync } = await import('node:sqlite');
  const dir = await mkdtemp(join(tmpdir(), 'wa-legacy-'));
  t.after(() => rm(dir, {recursive:true, force:true}));
  const database = join(dir, 'state.sqlite');
  const db = new DatabaseSync(database);
  db.exec('CREATE TABLE state (key TEXT PRIMARY KEY, value TEXT NOT NULL)');
  const state = {now:1000, messages:[], events:[], templates:[], media:{}, sequence:0, failure:null};
  db.prepare('INSERT INTO state VALUES (?,?)').run('session',JSON.stringify(state));
  db.close();
  const first = new Engine({database});
  const second = new Engine({database});
  try {
    assert.equal(first.state.now, 1000);
    first.advance(0);
    assert.throws(() => second.message('inbound',text('stale')), {status:409});
    second.message('inbound',text('fresh'));
  } finally { first.close();second.close(); }
  const reopened = new Engine({database});
  try { assert.equal(reopened.state.messages[0].text.body, 'fresh'); }
  finally { reopened.close(); }
});

test('a failing listener does not prevent later listeners and once handlers from receiving events', () => {
  const engine = new Engine({now:1000});
  const seen=[];
  engine.on('event', () => { throw new Error('listener failed'); });
  engine.once('event', event => { seen.push('once:'+event.sequence); });
  engine.on('event', event => { seen.push('later:'+event.sequence); });
  try {
    assert.throws(() => engine.message('outbound',{to:USER,...text('hello')}), /listener failed/);
    assert.deepEqual(seen,['once:1','later:1','later:2']);
  } finally { engine.close(); }
});

test('message payloads and returned objects cannot mutate stored session state', async t => {
  const dir = await mkdtemp(join(tmpdir(), 'wa-copy-'));
  t.after(() => rm(dir, {recursive:true, force:true}));
  const database = join(dir, 'state.sqlite');
  const engine = new Engine({database});
  const payload = text('original');
  const message = engine.message('inbound', payload);
  payload.text.body = 'input mutation';
  message.text.body = 'return mutation';
  engine.advance(1);
  engine.close();
  const restored = new Engine({database});
  try {
    assert.equal(restored.state.messages[0].text.body,'original');
    assert.equal(restored.state.events[0].value.text.body,'original');
  } finally { restored.close(); }
});

test('non-JSON in-process payload rolls back completely and permits subsequent messages', () => {
  const engine = new Engine({now:1000});
  try {
    assert.throws(() => engine.message('inbound',{text:{body:'invalid'}, extra:1n}), TypeError);
    assert.equal(engine.state.messages.length,0);
    assert.equal(engine.state.events.length,0);
    assert.equal(engine.state.sequence,0);
    assert.equal(engine.message('inbound', text('valid')).text.body,'valid');
  } finally {engine.close();}
});

test('binary buffers keep their public type without mutating the saved message', async () => {
  const {makeWASocket} = await import('../src/baileys.mjs');
  const engine = new Engine();
  const socket = makeWASocket({engine});
  const data = Buffer.from('abc');
  try {
    const result=await socket.sendMessage('15550100100@s.whatsapp.net',{image:data});
    assert.equal(Buffer.isBuffer(result.message.imageMessage),true);
    data[0]=0x7a;
    assert.equal(result.message.imageMessage.toString(),'abc');
    assert.equal(engine.state.messages[0].image.toString(),'abc');
  } finally {socket.end();engine.close();}
});

test('message cloning preserves Blob payloads and nested Buffer values', () => {
  const engine = new Engine();
  try {
    const blob=new Blob(['image'],{type:'image/png'});
    const payload={type:'image',image:{blob,data:Buffer.from('abc')}};
    const message=engine.message('inbound',payload);
    assert.equal(message.image.blob instanceof Blob,true);
    assert.equal(message.image.blob.size,5);
    assert.equal(Buffer.isBuffer(message.image.data),true);
    assert.equal(message.image.data.toString(),'abc');
  } finally {engine.close();}
});

test('message cloning does not invoke payload getters more than structuredClone', () => {
  const engine = new Engine();
  let calls=0;
  try {
    const payload={text:{body:'hello'}, get optional(){ calls++; return 'value'; }};
    const result=engine.message('inbound',payload);
    assert.equal(result.optional,'value');
    assert.equal(calls,1);
  } finally {engine.close();}
});

test('a getter mutating a source Map does not corrupt the completed structured clone', () => {
  const engine=new Engine();
  try {
    const map=new Map([['key',Buffer.from('abc')]]);
    const image={map, get trigger(){map.clear();return 'ok';}};
    const result=engine.message('inbound',{type:'image',image});
    assert.equal(result.image.map.size,1);
    assert.equal(Buffer.from(result.image.map.get('key')).toString(),'abc');
  } finally {engine.close();}
});

test('cloning keeps captured bytes when later getters mutate source and preserves view sharing', () => {
  const engine=new Engine();
  try {
    const data=Buffer.from('abc');
    const image={nested:{data}, view:new Uint8Array(data.buffer,data.byteOffset,data.length), get trigger(){data[0]=0x7a;return true;}};
    const result=engine.message('inbound',{type:'image',image});
    assert.equal(Buffer.from(result.image.nested.data).toString(),'abc');
    assert.equal(Buffer.from(result.image.view).toString(),'abc');
    result.image.nested.data[0]=0x71;
    assert.equal(result.image.view[0],0x71);
  } finally {engine.close();}
});
