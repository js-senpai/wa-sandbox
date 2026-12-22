const $=id=>document.getElementById(id);
let local=false,scenario='hello',messages=[],events=[],busy=false;
let renderedMessages=new Set(),renderedEvents=0;
const token='sandbox-token';
const api=async(path,data)=>{
  const response=await fetch('/sandbox/'+path,{headers:{authorization:'Bearer '+token,'content-type':'application/json'},...(data===undefined?{}:{method:'POST',body:JSON.stringify(data)})});
  if(!response.ok)throw new Error('Sandbox request failed');
  return response.json();
};
function add(node,tag,text,className=''){const item=document.createElement(tag);item.textContent=text;item.className=className;node.append(item);return item;}
function render(){
  const chat=$('messages'),stream=$('timeline');
  chat.replaceChildren();stream.replaceChildren();
  add(chat,'div','Synthetic conversation','date');
  if(!messages.length)add(chat,'div','Send a message to begin a scenario.','empty');
  for(const message of messages){
    const bubble=add(chat,'div',message.text?.body??message.type,'bubble '+message.direction+(renderedMessages.has(message.id)?' existing':''));
    add(bubble,'small',message.status??'received');
  }
  if(!events.length)add(stream,'p','Events will appear here.');
  for(const [index,event] of events.entries()){
    const label=$('adapter').value==='Baileys'?(event.kind==='message'?'messages.upsert':'messages.update'):$('adapter').value==='whatsapp-web.js'?(event.kind==='message'?'message_create':'message_ack'):event.kind==='message'?'message event':event.kind==='status'?'status webhook':event.kind;
    const item=add(stream,'div','','event'+(index<renderedEvents?' existing':''));add(item,'b',label);add(item,'small',event.value?.text?.body??event.value?.status??'Synthetic event');
    item.tabIndex=0;item.setAttribute('role','button');item.setAttribute('aria-label','Inspect event '+(index+1));
    const inspect=()=>{$('event-json').textContent=JSON.stringify(event,null,2);$('event-detail').showModal();};
    item.addEventListener('click',inspect);item.addEventListener('keydown',key=>{if(key.key==='Enter'||key.key===' '){key.preventDefault();inspect();}});
  }
  renderedMessages=new Set(messages.map(message=>message.id));renderedEvents=events.length;
  $('event-count').textContent=events.length+' events';
  chat.scrollTop=chat.scrollHeight;stream.scrollTop=stream.scrollHeight;
}
async function refresh(){if(!local)return;const [next,log]=await Promise.all([api('messages'),api('events')]);if(JSON.stringify(next)!==JSON.stringify(messages)||JSON.stringify(log)!==JSON.stringify(events)){messages=next;events=log;render();}}
function demoMessage(direction,text,status){const message={id:crypto.randomUUID(),direction,type:'text',text:{body:text},status};messages.push(message);events.push({kind:'message',value:message});render();return message;}
async function send(text){
  if(local){await api('inbound',{type:'text',text:{body:text}});try{await refresh();}catch{$('lab-note').textContent='Message sent, but the conversation could not be refreshed.';}return;}
  demoMessage('inbound',text,'received');
  await new Promise(resolve=>setTimeout(resolve,420));
  const reply=scenario==='order'?'Your order #1042 is being prepared.':scenario==='failure'?'The delivery attempt failed. Try again.':'Hello! How can I help you today?';
  const message=demoMessage('outbound',reply,scenario==='failure'?'failed':'sent');
  events.push({kind:'status',value:{id:message.id,status:message.status}});render();
}
$('composer').addEventListener('submit',async event=>{
  event.preventDefault();if(busy)return;busy=true;
  const input=$('message'),original=input.value,text=original.trim();if(!text){busy=false;return;}
  try{await send(text);if(input.value===original)input.value='';}catch(error){$('lab-note').textContent=local?'Could not confirm sending. Check the conversation before retrying.':error.message;}finally{busy=false;}
});
document.querySelectorAll('.scenario').forEach(button=>button.addEventListener('click',()=>{scenario=button.dataset.scenario;document.querySelectorAll('.scenario').forEach(item=>item.classList.toggle('active',item===button));$('message').value={hello:'Hello',order:'Where is my order?',failure:'Send my receipt'}[scenario];$('message').focus();}));
$('reset').addEventListener('click',async()=>{if(busy)return;busy=true;try{if(local)await api('reset',{});messages=[];events=[];renderedMessages.clear();renderedEvents=0;render();}catch(error){$('lab-note').textContent=error.message;}finally{busy=false;}});
async function updateStatus(status){
  const message=messages.findLast(m=>m.direction==='outbound'&&m.status!=='failed'&&m.status!=='read'&&m.status!==status);
  if(!message)return;
  if(local){await api('status',{id:message.id,status});await refresh();}
  else {message.status=status;events.push({kind:'status',value:{id:message.id,status}});render();}
}
$('deliver').addEventListener('click',()=>updateStatus('delivered').catch(error=>$('lab-note').textContent=error.message));
$('read').addEventListener('click',()=>updateStatus('read').catch(error=>$('lab-note').textContent=error.message));
$('adapter').addEventListener('change',render);
const code={node:"# From a source checkout\nnpm pack\nnpm install ./wa-sandbox-0.1.1.tgz\n\nimport { Sandbox } from 'wa-sandbox';\nconst sandbox = await Sandbox.start();\nawait sandbox.sendMessage('Hello');\nawait sandbox.stop();",python:"python -m pip install ./python\n# Connect to a running Node server\nfrom wa_sandbox import Sandbox\nsandbox = Sandbox()\nsandbox.send_message('Hello')",docker:"docker build -t wa-sandbox .\ndocker run --rm -p 127.0.0.1:8787:8787 wa-sandbox"};
$('code').textContent=code.node;
document.querySelectorAll('[data-code]').forEach(button=>button.addEventListener('click',()=>{document.querySelectorAll('[data-code]').forEach(item=>item.classList.toggle('active',item===button));$('code').textContent=code[button.dataset.code];}));
$('copy').addEventListener('click',async()=>{await navigator.clipboard.writeText($('code').textContent);$('copy').textContent='Copied';setTimeout(()=>$('copy').textContent='Copy',1200);});
try{const response=await fetch('/health');if(response.ok&&(await response.json()).ok){await api('messages');local=true;$('mode').textContent='Local engine';$('lab-note').textContent='Connected to the local engine. Presets fill in message text; your connected bot determines the reply.';await refresh();setInterval(()=>refresh().catch(()=>{}),700);}}catch{}

$('close-detail').addEventListener('click',()=>$('event-detail').close());
const orb=document.querySelector('.orb');
let stage=0,visible=true;
const reduced=matchMedia('(prefers-reduced-motion: reduce)');
function updateStage(){
  orb.dataset.stage=String(stage);
  $('flow-stage').textContent=['MESSAGE RECEIVED','WEBHOOK DISPATCHED','DELIVERY CONFIRMED'][stage];
}
if(!reduced.matches){
  updateStage();
  new IntersectionObserver(([entry])=>{visible=entry.isIntersecting;orb.classList.toggle('paused',!visible);}).observe(orb);
  setInterval(()=>{if(visible&&!document.hidden){stage=(stage+1)%3;updateStage();}},2000);
}
