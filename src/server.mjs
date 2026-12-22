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
    const data = await new Response(bytes, { headers: {'content-type':type} }).formData();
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
  const deliveries = [];
  const send = async event => {
    const payload = webhook(event);
    if (!payload || !target) return;
    const destination = target;
    const raw = JSON.stringify(payload);
    for (let attempt = 1; attempt <= 3; attempt++) {
      try {
        const response = await fetch(destination, { method:'POST', body:raw, redirect:'error', signal:AbortSignal.timeout(2500), headers: {
          'content-type':'application/json','x-sandbox-sequence':String(event.sequence),'x-sandbox-attempt':String(attempt),'x-hub-signature-256':'sha256=' + createHmac('sha256', secret).update(raw).digest('hex')
        }});
        deliveries.push({ sequence:event.sequence, attempt, status:response.status });
        if (response.ok) return;
      } catch (error) { deliveries.push({ sequence:event.sequence, attempt, error:error.message }); }
    }
  };
  engine.on('event', event => { delivery = delivery.then(() => send(event)); });
  const server = createServer(async (req,res) => {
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
        if (path === '/sandbox/deliveries' && method === 'GET') { await delivery; return json(res,200,deliveries); }
        if (path === '/sandbox/inbound' && method === 'POST') return json(res,200,engine.message('inbound',data));
        if (path === '/sandbox/status' && method === 'POST') return json(res,200,engine.status(data.id,data.status,data.errors));
        if (path === '/sandbox/advance' && method === 'POST') return json(res,200,{now:engine.advance(data.ms)});
        if (path === '/sandbox/failure' && method === 'POST') { engine.state.failure = data === null || data?.cancel === true ? null : data; engine.save(); return json(res,200,{ok:true}); }
        if (path === '/sandbox/reset' && method === 'POST') { await delivery; engine.reset(); deliveries.length=0; return json(res,200,{ok:true}); }
        if (path === '/sandbox/webhook' && method === 'POST') {
          const next = localURL(data?.url);
          if (data.verifyToken) {
            next.searchParams.set('hub.mode','subscribe');
            next.searchParams.set('hub.verify_token',data.verifyToken);
            const challenge = randomUUID();
            next.searchParams.set('hub.challenge',challenge);
            const response = await fetch(next, {redirect:'error',signal:AbortSignal.timeout(3000)});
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
        if (data.status === 'read') {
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
    }
  });
  await new Promise((resolve,reject)=>{server.once('error',reject);server.listen(port,host,resolve);});
  return { engine, url:'http://'+(host==='0.0.0.0'?'127.0.0.1':host)+':'+server.address().port,
    close:async()=>{await delivery;await new Promise(resolve=>server.close(resolve));engine.close();} };
}
