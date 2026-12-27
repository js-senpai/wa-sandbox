import { createServer } from 'node:http';
import { createHmac, randomUUID } from 'node:crypto';
import { Engine, ApiError, PHONE_ID, ACCOUNT_ID, webhook } from './engine.mjs';
import { readFile } from 'node:fs/promises';

const LIMIT = 8 * 1024 * 1024;
const json = (response, status, data) => {
  response.writeHead(status, {'content-type':'application/json; charset=utf-8'});
  response.end(JSON.stringify(data));
};
async function body(request) {
  const chunks = [];
  let length = 0;
  for await (const chunk of request) {
    length += chunk.length;
    if (length > LIMIT) throw new ApiError('Request too large', 413);
    chunks.push(chunk);
  }
  const bytes = Buffer.concat(chunks);
  const type = request.headers['content-type'] ?? '';
  if (type.startsWith('multipart/form-data')) {
    let data;
    try { data = await new Response(bytes, { headers: {'content-type':type} }).formData(); }
    catch { throw new ApiError('Invalid multipart form'); }
    const file = data.get('file');
    if (!(file instanceof Blob)) throw new ApiError('File required');
    return { type: file.type, filename: file.name, data: Buffer.from(await file.arrayBuffer()).toString('base64') };
  }
  try { return bytes.length ? JSON.parse(bytes.toString()) : {}; }
  catch { throw new ApiError('Invalid JSON'); }
}
function localURL(value) {
  let url;
  try { url = new URL(value); } catch { throw new ApiError('Webhook must target loopback'); }
  if (!['http:', 'https:'].includes(url.protocol) || !['127.0.0.1','localhost','[::1]'].includes(url.hostname) || url.username || url.password) throw new ApiError('Webhook must target loopback');
  return url;
}
export async function startServer({ port = 0, host = '127.0.0.1', database, token = 'sandbox-token', secret = 'sandbox-secret', webhookUrl, now } = {}) {
  const engine = new Engine({ database, now });
  const storedTarget = engine.db.prepare('SELECT value FROM state WHERE key=?').get('webhook')?.value;
  let target = webhookUrl ? localURL(webhookUrl) : storedTarget ? localURL(storedTarget) : null;
  let delivery = Promise.resolve();
  engine.outboxForEvents = events => events.flatMap(event => {
    const payload = webhook(event);
    return payload && target ? [{id:randomUUID(), sequence:event.sequence, payload:JSON.stringify(payload), fallbackTarget:target.href}] : [];
  });
  const drain = async () => {
    while (true) {
      const row = engine.db.prepare('SELECT * FROM webhook_outbox WHERE attempts < 3 ORDER BY position LIMIT 1').get();
      if (!row) return;
      let destination = row.target;
      if (!destination) {
        destination = target?.href ?? row.fallback_target;
        if (!destination) throw new Error('Pending webhook has no destination');
        engine.db.prepare('UPDATE webhook_outbox SET target=? WHERE position=?').run(destination, row.position);
      }
      const attempt = row.attempts + 1;
      let record;
      try {
        const response = await fetch(localURL(destination), { method:'POST', body:row.payload, redirect:'error', signal:AbortSignal.timeout(2500), headers: {
          'content-type':'application/json', 'x-sandbox-sequence':String(row.sequence), 'x-sandbox-attempt':String(attempt), 'x-sandbox-delivery-id':row.id,
          'x-hub-signature-256':'sha256=' + createHmac('sha256', secret).update(row.payload).digest('hex')
        }});
        record = {delivery_id:row.id, sequence:row.sequence, attempt, status:response.status};
      } catch (error) { record = {delivery_id:row.id, sequence:row.sequence, attempt, error:error.message}; }
      let inTransaction = false;
      try {
        engine.db.exec('BEGIN IMMEDIATE');
        inTransaction = true;
        const current = engine.db.prepare('SELECT id, attempts FROM webhook_outbox WHERE position=?').get(row.position);
        if (current?.id === row.id && current.attempts === row.attempts) {
          engine.db.prepare('INSERT INTO webhook_deliveries (record) VALUES (?)').run(JSON.stringify(record));
          if (record.status >= 200 && record.status < 300) {
            engine.db.prepare('DELETE FROM webhook_outbox WHERE position=?').run(row.position);
          } else {
            engine.db.prepare('UPDATE webhook_outbox SET attempts=? WHERE position=?').run(attempt, row.position);
          }
        }
        engine.db.exec('COMMIT');
        inTransaction = false;
      } catch (error) {
        if (inTransaction) engine.db.exec('ROLLBACK');
        throw error;
      }
    }
  };
  const scheduleDelivery = () => { delivery = delivery.catch(() => {}).then(drain); delivery.catch(() => {}); };
  engine.on('event', scheduleDelivery);
  const activeRequests = new Set();
  const server = createServer(async (req,res) => {
    let finishRequest, handlerDone = false, responseDone = false;
    const done = new Promise(resolve => { finishRequest = resolve; });
    const finishIfComplete = () => { if (handlerDone && responseDone && activeRequests.delete(done)) finishRequest(); };
    activeRequests.add(done);
    res.once('finish', () => { responseDone = true; finishIfComplete(); });
    res.once('close', () => { responseDone = true; finishIfComplete(); });
    try {
      const url = new URL(req.url, 'http://localhost');
      const path = url.pathname;
      const method = req.method;
      if (method === 'GET' && ['/', '/docs.html'].includes(path)) {
        res.writeHead(200, {'content-type':'text/html; charset=utf-8'});
        return res.end(await readFile(new URL(path==='/'?'../site/index.html':'../site/docs.html', import.meta.url)));
      }
      if (method === 'GET' && ['/styles.css','/app.mjs','/landing.css','/landing.mjs','/story.css','/studio.css'].includes(path)) {
        res.writeHead(200, {'content-type':path.endsWith('.css')?'text/css':'text/javascript'});
        return res.end(await readFile(new URL('../site'+path, import.meta.url)));
      }
      if (path === '/health') return json(res,200,{ok:true});
      if (req.headers.authorization !== 'Bearer ' + token) throw new ApiError('Invalid sandbox token', 401, 190);
      const data = ['POST','PUT','PATCH'].includes(method) ? await body(req) : {};
      if (path.startsWith('/sandbox/')) {
        if (path === '/sandbox/messages' && method === 'GET') return json(res,200,engine.state.messages);
        if (path === '/sandbox/events' && method === 'GET') return json(res,200,engine.state.events);
        if (path === '/sandbox/deliveries' && method === 'GET') { if (url.searchParams.get('wait') !== 'false') await delivery; return json(res,200,engine.db.prepare('SELECT record FROM webhook_deliveries ORDER BY position').all().map(row => JSON.parse(row.record))); }
        if (path === '/sandbox/outbox' && method === 'GET') return json(res,200,engine.db.prepare('SELECT id, sequence, attempts FROM webhook_outbox ORDER BY position').all().map(row=>({...row,state:row.attempts >= 3 ? 'failed' : 'pending'})));
        if (path === '/sandbox/outbox/retry' && method === 'POST') {
          if (!data || typeof data.id !== 'string' || !data.id) throw new ApiError('Delivery id required');
          const item=engine.db.prepare('SELECT id, attempts FROM webhook_outbox WHERE id=?').get(data.id);
          if (!item) throw new ApiError('Pending delivery not found',404);
          if (item.attempts >= 3) engine.db.prepare('UPDATE webhook_outbox SET attempts=0 WHERE id=? AND attempts>=3').run(data.id);
          scheduleDelivery();
          return json(res,200,{ok:true});
        }
        if (path === '/sandbox/inbound' && method === 'POST') return json(res,200,engine.message('inbound',data));
        if (path === '/sandbox/status' && method === 'POST') { if (!data || typeof data !== 'object' || Array.isArray(data)) throw new ApiError('Status body required'); return json(res,200,engine.status(data.id,data.status,data.errors)); }
        if (path === '/sandbox/advance' && method === 'POST') return json(res,200,{now:engine.advance(data.ms)});
        if (path === '/sandbox/failure' && method === 'POST') { engine.state.failure = data === null || data?.cancel === true ? null : data; engine.save(); return json(res,200,{ok:true}); }
        if (path === '/sandbox/reset' && method === 'POST') { await delivery; engine.reset(); return json(res,200,{ok:true}); }
        if (path === '/sandbox/webhook' && method === 'POST') {
          const next = localURL(data?.url);
          if (data.verifyToken) {
            next.searchParams.set('hub.mode','subscribe');
            next.searchParams.set('hub.verify_token',data.verifyToken);
            const challenge = randomUUID();
            next.searchParams.set('hub.challenge',challenge);
            let response;
            try { response = await fetch(next, {redirect:'error',signal:AbortSignal.timeout(3000)}); }
            catch { throw new ApiError('Webhook verification could not reach subscriber', 502); }
            if (!response.ok || await response.text() !== challenge) throw new ApiError('Webhook verification failed');
          }
          target = localURL(data.url);
          engine.db.prepare('INSERT OR REPLACE INTO state VALUES (?, ?)').run('webhook', target.href);
          return json(res,200,{ok:true});
        }
      }
      const match = path.match(/^\/v\d+\.\d+\/(.+)$/);
      if (!match) throw new ApiError('Unknown endpoint',404);
      const [id, resource] = match[1].split('/');
      if (id === PHONE_ID && resource === 'messages' && method === 'POST') {
        if (data?.status === 'read') {
          if (data.typing_indicator !== undefined) throw new ApiError('Typing indicator is not supported');
          const inbound = engine.state.messages.find(m=>m.id===data.message_id && m.direction==='inbound');
          if (!inbound) throw new ApiError('Unknown inbound message');
          inbound.status='read';engine.save();
          return json(res,200,{success:true});
        }
        const message = engine.message('outbound',data);
        return json(res,200,{messaging_product:'whatsapp',contacts:[{input:message.peer,wa_id:message.peer}],messages:[{id:message.id}]});
      }
      if (id === PHONE_ID && resource === 'media' && method === 'POST') {
        if (typeof data?.data !== 'string' || !data.data) throw new ApiError('Media data required');
        if (!/^(?:[A-Za-z0-9+/]{4})*(?:[A-Za-z0-9+/]{2}(?:==)?|[A-Za-z0-9+/]{3}=?)?$/.test(data.data) || Buffer.from(data.data, 'base64').toString('base64').replace(/=+$/, '') !== data.data.replace(/=+$/, '')) throw new ApiError('Invalid base64 media data');
        data.type ||= 'application/octet-stream';
        const mediaId = randomUUID();
        engine.state.media[mediaId]=data;engine.save();
        return json(res,200,{id:mediaId});
      }
      if (!resource && engine.state.media[id]) {
        const media = engine.state.media[id];
        if (method === 'DELETE') { delete engine.state.media[id];engine.save();return json(res,200,{success:true}); }
        if (method === 'GET') return json(res,200,{id,mime_type:media.type,file_size:Buffer.from(media.data,'base64').length,url:'http://'+req.headers.host+'/v1.0/'+id+'/download'});
      }
      if (resource === 'download' && engine.state.media[id] && method === 'GET') {
        const media=engine.state.media[id];res.writeHead(200,{'content-type':media.type || 'application/octet-stream'});return res.end(Buffer.from(media.data,'base64'));
      }
      if (id === ACCOUNT_ID && resource === 'message_templates') {
        if (method === 'GET') return json(res,200,{data:engine.state.templates});
        if (method === 'POST') {
          if (!data.name || !data.language) throw new ApiError('Template name and language required');
          const template={...data,id:randomUUID(),status:'APPROVED'};engine.state.templates.push(template);engine.save();return json(res,200,{id:template.id,status:template.status});
        }
        if (method === 'DELETE') { if (!url.searchParams.get('name')) throw new ApiError('Template name required'); engine.state.templates=engine.state.templates.filter(t=>t.name!==url.searchParams.get('name'));engine.save();return json(res,200,{success:true}); }
      }
      const template = engine.state.templates.find(t=>t.id===id);
      if (!resource && template && method==='POST') { Object.assign(template,data,{id});engine.save();return json(res,200,{success:true}); }
      if (id===ACCOUNT_ID && resource==='phone_numbers' && method==='GET') return json(res,200,{data:[{id:PHONE_ID,display_phone_number:'15550100001',verified_name:'Sandbox business'}]});
      if (!resource && method==='GET' && [PHONE_ID,ACCOUNT_ID].includes(id)) return json(res,200,{id,name:'Sandbox business',...(id===PHONE_ID?{display_phone_number:'15550100001'}:{})});
      throw new ApiError('Unsupported sandbox endpoint',404);
    } catch (error) {
      if (!res.headersSent) json(res,error.status ?? 500,{error:{message:error.message,type:'OAuthException',code:error.code ?? 1}});
      else res.end();
    } finally { handlerDone = true; finishIfComplete(); }
  });
  const sockets = new Set();
  server.on('connection', socket => { sockets.add(socket); socket.once('close', () => sockets.delete(socket)); });
  await new Promise((resolve,reject)=>{server.once('error',reject);server.listen(port,host,resolve);});
  scheduleDelivery();
  const clientHost = host === '0.0.0.0' ? '127.0.0.1' : host === '::' ? '::1' : host;
  const urlHost = clientHost.includes(':') && !clientHost.startsWith('[') ? '['+clientHost+']' : clientHost;
  let closing;
  const close = () => {
    if (closing) return closing;
    closing = (async () => {
      let failure;
      while (true) {
        await Promise.all(activeRequests);
        const observed = delivery;
        try { await observed; } catch (error) { failure ??= error; }
        if (activeRequests.size === 0 && delivery === observed) break;
      }
      // No parsed request or webhook is active. Close idle sockets (including
      // incomplete headers) before stopping the listener, so they cannot be
      // acknowledged after the final drain. Clients can retry on a new server.
      for (const socket of sockets) socket.destroy();
      await new Promise((resolve,reject)=>server.close(error=>error ? reject(error) : resolve()));
      try { await delivery; } catch (error) { failure ??= error; }
      engine.close();
      if (failure) throw failure;
    })();
    return closing;
  };
  return { engine, url:'http://'+urlHost+':'+server.address().port, close };
}
