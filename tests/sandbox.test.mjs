import test from 'node:test';
import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { createHmac } from 'node:crypto';
import { Sandbox, Engine, PHONE_ID, USER } from '../src/index.mjs';
import { makeWASocket } from '../src/baileys.mjs';
import { Client } from '../src/webjs.mjs';
const auth={authorization:'Bearer sandbox-token','content-type':'application/json'};
test('event listeners and callers cannot mutate event history', () => {
  const engine = new Engine({now: 1000});
  try {
    engine.on('event', event => { event.value.text.body = 'changed by listener'; });
    const event = engine.emitEvent('message', {text: {body: 'original'}});
    event.value.text.body = 'changed by caller';
    assert.equal(engine.state.events[0].value.text.body, 'original');
  } finally { engine.close(); }
});
test('Cloud API, webhook signature, retry, response, status and failure',async t=>{
  const sandbox=await Sandbox.start({now:1000});t.after(()=>sandbox.stop());
  let attempts=0;
  const replies=[];
  const server=createServer(async(req,res)=>{
    if(req.method==='GET'){res.end(new URL(req.url,'http://localhost').searchParams.get('hub.challenge'));return;}
    const chunks=[];for await(const chunk of req)chunks.push(chunk);
    const raw=Buffer.concat(chunks);
    assert.equal(req.headers['x-hub-signature-256'],'sha256='+createHmac('sha256','sandbox-secret').update(raw).digest('hex'));
    const value=JSON.parse(raw).entry[0].changes[0].value;
    if(value.messages && ++attempts===1){res.writeHead(503);res.end();return;}
    if(value.messages){
      const response=await fetch(sandbox.url+'/v23.0/'+PHONE_ID+'/messages',{method:'POST',headers:auth,body:JSON.stringify({to:USER,type:'text',text:{body:'Echo: '+value.messages[0].text.body}})});
      replies.push((await response.json()).messages[0].id);
    }
    res.end('ok');
  });
  await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));
  t.after(()=>new Promise(resolve=>server.close(resolve)));
  await sandbox.webhook('http://127.0.0.1:'+server.address().port,'verify');
  await sandbox.run([{send:'hello'},{expect:'Echo: hello'}]);
  const response=await sandbox.expectReply('Echo: hello');
  await sandbox.setStatus(response.id,'delivered');
  await sandbox.setStatus(response.id,'read');
  assert.equal((await sandbox.messages())[1].status,'read');
  assert.equal(attempts,2);
  assert.equal(replies.length,1);
  await sandbox.failNext({status:429});
  const failure=await fetch(sandbox.url+'/v23.0/'+PHONE_ID+'/messages',{method:'POST',headers:auth,body:JSON.stringify({to:USER,type:'text',text:{body:'fail'}})});
  assert.equal(failure.status,429);
  assert.equal((await fetch(sandbox.url+'/sandbox/messages')).status,401);
  await sandbox.request('/sandbox/deliveries');
});
test('Baileys and web client process shared synthetic messages',async()=>{
  const engine=new Engine();
  const baileys=makeWASocket({engine});
  const web=new Client({engine});
  await web.initialize();
  const received=[];
  baileys.ev.on('messages.upsert',event=>received.push(event.messages[0].message.conversation));
  web.on('message',msg=>msg.reply('web: '+msg.body));
  engine.message('inbound',{type:'text',text:{body:'hello'}});
  await baileys.sendMessage(USER+'@s.whatsapp.net',{text:'baileys reply'});
  assert.deepEqual(received,['hello','web: hello','baileys reply']);
  assert.equal((await web.getChats()).length,1);
  await web.destroy();baileys.end();engine.close();
});
test('multipart media, templates, synthetic account and reset',async t=>{
  const sandbox=await Sandbox.start();t.after(()=>sandbox.stop());
  const base=sandbox.url+'/v23.0/';
  const multipart=new FormData();multipart.set('file',new Blob(['sample'],{type:'text/plain'}),'sample.txt');
  const upload=await fetch(base+PHONE_ID+'/media',{method:'POST',headers:{authorization:auth.authorization},body:multipart});
  assert.equal(upload.status,200);
  const {id}=await upload.json();
  const metadata=await (await fetch(base+id,{headers:auth})).json();
  assert.equal(await (await fetch(metadata.url,{headers:auth})).text(),'sample');
  const template=await fetch(base+'20001/message_templates',{method:'POST',headers:auth,body:JSON.stringify({name:'welcome',language:'en_US',components:[]})});
  assert.equal(template.status,200);
  assert.equal((await (await fetch(base+'20001/message_templates',{headers:auth})).json()).data.length,1);
  await sandbox.reset();
  assert.equal((await sandbox.messages()).length,0);
});
test('SQLite persistence, deterministic timestamps and immutable event values',async t=>{
  const {mkdtemp,rm}=await import('node:fs/promises');
  const {tmpdir}=await import('node:os');
  const {join}=await import('node:path');
  const directory=await mkdtemp(join(tmpdir(),'wa-sandbox-'));
  t.after(()=>rm(directory,{recursive:true,force:true}));
  const database=join(directory,'sandbox.sqlite');
  const first=new Engine({database,now:1000});
  first.advance(1000);
  const message=first.message('outbound',{to:USER,type:'text',text:{body:'persist'}});
  first.status(message.id,'delivered');first.close();
  const second=new Engine({database});
  assert.equal(second.state.now,2000);
  assert.equal(second.state.messages[0].status,'delivered');
  assert.equal(second.state.events[0].value.status,'sent');
  second.close();
});

test('failed status accepts custom errors without changing the default or allowing invalid input', () => {
  const engine = new Engine({now:1000});
  try {
    const message = engine.message('outbound',{to:USER,text:{body:'status'}});
    assert.throws(() => engine.status(message.id,'failed',[]), /Errors must/);
    assert.equal(engine.state.messages[0].status, 'sent');
    const errors = [{code:131047,title:'Custom failure'}];
    const event = engine.status(message.id,'failed',errors);
    errors[0].code = 1;
    assert.equal(event.value.errors[0].code,131047);
    assert.equal(engine.state.events.at(-1).value.errors[0].code,131047);
    const other = engine.message('outbound',{to:USER,text:{body:'default'}});
    assert.equal(engine.status(other.id,'failed').value.errors[0].code,131000);
  } finally { engine.close(); }
});

test('missing non-text type has a clear error and text still defaults', () => {
  const engine = new Engine();
  try {
    assert.throws(() => engine.message('inbound',{image:{id:'fixture'}}), /type required/);
    assert.equal(engine.message('inbound',{text:{body:'hello'}}).type,'text');
  } finally { engine.close(); }
});
