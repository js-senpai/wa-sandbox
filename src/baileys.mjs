import { EventEmitter } from 'node:events';
import { Engine } from './engine.mjs';
const jid = peer => peer+'@s.whatsapp.net';
function encode(m) {
  const content = m.type==='text'?{conversation:m.text.body}:{[m.type+'Message']:m[m.type]};
  return {key:{remoteJid:jid(m.peer),fromMe:m.direction==='outbound',id:m.id},message:content,messageTimestamp:Number(m.timestamp)};
}
export function makeWASocket({ engine = new Engine() } = {}) {
  const ev=new EventEmitter();
  let closed=false;
  const listener=event=>{
    if(event.kind==='message') ev.emit('messages.upsert',{type:'notify',messages:[encode(event.value)]});
    if(event.kind==='status') ev.emit('messages.update',[{key:{id:event.value.id,remoteJid:jid(event.value.recipient_id),fromMe:true},update:{status:{sent:2,delivered:3,read:4,failed:0}[event.value.status]}}]);
  };
  engine.on('event',listener);
  queueMicrotask(()=>{if(!closed) ev.emit('connection.update',{connection:'open'});});
  return {ev,engine,
    async sendMessage(remoteJid,content) {
      const type=Object.keys(content).find(k=>['text','image','video','audio','document','location','contacts','reaction'].includes(k));
      if(!type) throw new Error('Unsupported adapter content');
      const payload=type==='text'?{text:{body:content.text}}:{[type]:content[type]};
      return encode(engine.message('outbound',{to:remoteJid.split('@')[0],type,...payload}));
    },
    async readMessages(keys) { const updates=[];for(const key of keys){const m=engine.state.messages.find(x=>x.id===key.id && x.direction==='inbound');if(m && m.status!=='read'){m.status='read';updates.push({key:{id:m.id,remoteJid:jid(m.peer),fromMe:false},update:{status:4}});}}engine.save();for(const update of updates) ev.emit('messages.update',[update]); },
    async sendPresenceUpdate(type,remoteJid){ev.emit('presence.update',{id:remoteJid,presences:{[remoteJid]:{lastKnownPresence:type}}});},
    async groupMetadata(id){return {id,subject:'Sandbox group',participants:[]};},
    async downloadMediaMessage(message){const value=Object.values(message.message??{})[0];return Buffer.from(value?.data??'','base64');},
    end(){if(closed)return;closed=true;engine.off('event',listener);ev.emit('connection.update',{connection:'close'});}
  };
}
export default makeWASocket;
