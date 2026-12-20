import { Engine } from '../src/index.mjs';
import { makeWASocket } from '../src/baileys.mjs';
import { Client } from '../src/webjs.mjs';
const engine=new Engine();
const socket=makeWASocket({engine});
const client=new Client({engine});
await client.initialize();
socket.ev.on('messages.upsert',async ({messages})=>{
  for(const message of messages){
    if(!message.key.fromMe)await socket.sendMessage(message.key.remoteJid,{text:'Baileys: '+message.message.conversation});
  }
});
client.on('message',message=>message.reply('Web client: '+message.body));
engine.message('inbound',{type:'text',text:{body:'hello'}});
console.log(engine.state.messages.map(message=>message.text.body));
await client.destroy();socket.end();engine.close();
