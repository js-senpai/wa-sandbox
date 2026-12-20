import { createServer } from 'node:http';
import { createHmac, timingSafeEqual } from 'node:crypto';
const api=process.env.SANDBOX_URL??'http://127.0.0.1:8787';
const token=process.env.SANDBOX_TOKEN??'sandbox-token';
const secret=process.env.SANDBOX_SECRET??'sandbox-secret';
const webhookServer=createServer(async(req,res)=>{
  if(req.method==='GET'){
    const query=new URL(req.url,'http://localhost').searchParams;
    if(query.get('hub.verify_token')!=='verify-token'){res.writeHead(403);return res.end();}
    return res.end(query.get('hub.challenge'));
  }
  try {
    const chunks=[];for await(const chunk of req)chunks.push(chunk);
    const raw=Buffer.concat(chunks);
    const supplied=Buffer.from(req.headers['x-hub-signature-256']??'');
    const expected=Buffer.from('sha256='+createHmac('sha256',secret).update(raw).digest('hex'));
    if(supplied.length!==expected.length||!timingSafeEqual(supplied,expected)){res.writeHead(403);return res.end();}
    for(const entry of JSON.parse(raw).entry??[]){
      for(const change of entry.changes??[]){
        for(const message of change.value.messages??[]){
          const response=await fetch(api+'/v23.0/10001/messages',{method:'POST',headers:{authorization:'Bearer '+token,'content-type':'application/json'},body:JSON.stringify({messaging_product:'whatsapp',to:message.from,type:'text',text:{body:'Echo: '+(message.text?.body??message.type)}})});
          if(!response.ok)throw Error('Reply failed');
        }
      }
    }
    res.end('OK');
  }catch(error){console.error(error.message);res.writeHead(500);res.end();}
});
await new Promise((resolve,reject)=>{webhookServer.once('error',reject);webhookServer.listen(3000,'127.0.0.1',resolve);});
const response=await fetch(api+'/sandbox/webhook',{method:'POST',headers:{authorization:'Bearer '+token,'content-type':'application/json'},body:JSON.stringify({url:'http://127.0.0.1:3000/webhook',verifyToken:'verify-token'})});
if(!response.ok){webhookServer.close();throw Error('Could not register webhook');}
console.log('Example bot ready');
