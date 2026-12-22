import test from 'node:test';
import assert from 'node:assert/strict';
import { startServer } from '../src/server.mjs';

test('media validation, fallback MIME, template deletion and unsupported typing', async t => {
  const s = await startServer(); t.after(() => s.close());
  const headers = {authorization:'Bearer sandbox-token','content-type':'application/json'};
  const req = (path, data) => fetch(s.url + path, {method:'POST',headers,body:JSON.stringify(data)});
  assert.equal((await req('/v1.0/10001/media',{data:'garbage!'})).status,400);
  const upload = await req('/v1.0/10001/media',{data:Buffer.from('abc').toString('base64')});
  assert.equal(upload.status,200);
  const {id} = await upload.json();
  const meta = await (await fetch(s.url+'/v1.0/'+id,{headers})).json();
  assert.equal(meta.mime_type,'application/octet-stream');
  assert.equal(await (await fetch(meta.url,{headers})).text(),'abc');
  assert.equal((await fetch(s.url+'/v1.0/20001/message_templates',{method:'DELETE',headers})).status,400);
  const sent = await (await req('/v1.0/10001/messages',{to:'15550100100', text:{body:'x'}})).json();
  const status = await req('/sandbox/status',{id:sent.messages[0].id,status:'failed',errors:[{code:123,title:'Custom'}]});
  assert.equal((await status.json()).value.errors[0].code,123);
  assert.equal((await req('/v1.0/10001/messages',{status:'read',message_id:'x',typing_indicator:{type:'text'}})).status,400);
});
