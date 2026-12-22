import { EventEmitter } from 'node:events';
import { Engine } from './engine.mjs';
const peerId = peer => peer+'@c.us';
const businessId = peerId('15550100001');
export class Client extends EventEmitter {
  constructor({engine = new Engine()}={}) { super();this.engine=engine;this.listener=event=>{
    if(event.kind==='message'){const message=this.wrap(event.value);this.emit('message_create',message);if(!message.fromMe)this.emit('message',message);}
    if(event.kind==='status'){const message=engine.state.messages.find(m=>m.id===event.value.id);if(message)this.emit('message_ack',this.wrap(message),{sent:1,delivered:2,read:3,failed:-1}[event.value.status]);}
  }; }
  async initialize(){if(this.active)return;this.active=true;this.engine.on('event',this.listener);this.emit('ready');}
  wrap(m){const outgoing=m.direction==='outbound';return {id:{_serialized:m.id,remote:peerId(m.peer),fromMe:outgoing},from:outgoing?businessId:peerId(m.peer),to:outgoing?peerId(m.peer):businessId,fromMe:outgoing,body:m.text?.body??'',type:m.type,timestamp:Number(m.timestamp),hasMedia:!!m[m.type]?.data,reply:content=>this.sendMessage(peerId(m.peer),content),downloadMedia:async()=>m[m.type]?.data?m[m.type]:undefined};}
  async sendMessage(id,content){const mime=content?.mimetype?.split('/')[0];const type=['image','video','audio'].includes(mime)?mime:'document';const payload=typeof content==='string'?{type:'text',text:{body:content}}:{type,[type]:content};return this.wrap(this.engine.message('outbound',{to:id.split('@')[0],...payload}));}
  async getContacts(){return [...new Set(this.engine.state.messages.map(m=>m.peer))].map(peer=>({id:{_serialized:peerId(peer)},number:peer,name:'Sandbox contact'}));}
  async getChats(){return (await this.getContacts()).map(contact=>({id:contact.id,name:contact.name,sendMessage:content=>this.sendMessage(contact.id._serialized,content)}));}
  async getChatById(id){return (await this.getChats()).find(chat=>chat.id._serialized===id);}
  async destroy(){if(!this.active)return;this.active=false;this.engine.off('event',this.listener);this.emit('disconnected','SANDBOX_STOPPED');}
}
export class MessageMedia {constructor(mimetype,data,filename){Object.assign(this,{mimetype,data,filename});}}
