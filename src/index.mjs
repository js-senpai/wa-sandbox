import { startServer } from './server.mjs';
export { startServer };
export { Engine, PHONE_ID, ACCOUNT_ID, USER } from './engine.mjs';

export class Sandbox {
  static async start(options = {}) {
    const server = await startServer(options);
    return new Sandbox(server.url, options.token, server);
  }
  constructor(url, token = 'sandbox-token', server = null) {
    this.url = url.replace(/\/$/,'');
    this.token = token;
    this.server = server;
  }
  async request(path, data) {
    const response = await fetch(this.url + path, {method:data === undefined?'GET':'POST', headers:{authorization:'Bearer '+this.token,'content-type':'application/json'},...(data===undefined?{}:{body:JSON.stringify(data)})});
    const result = await response.json();
    if (!response.ok) throw Object.assign(new Error(result.error.message),{status:response.status,code:result.error.code});
    return result;
  }
  sendMessage(text, from) { return this.request('/sandbox/inbound',{type:'text',text:{body:text},from}); }
  inject(payload) { return this.request('/sandbox/inbound',payload); }
  messages() { return this.request('/sandbox/messages'); }
  events() { return this.request('/sandbox/events'); }
  deliveries({wait = true} = {}) { return this.request('/sandbox/deliveries'+(wait ? '' : '?wait=false')); }
  outbox() { return this.request('/sandbox/outbox'); }
  retryDelivery(id) { return this.request('/sandbox/outbox/retry',{id}); }
  setStatus(id,status,errors) { return this.request('/sandbox/status',{id,status,...(errors === undefined ? {} : {errors})}); }
  advance(ms) { return this.request('/sandbox/advance',{ms}); }
  failNext(options={}) { return this.request('/sandbox/failure',options); }
  cancelFailure() { return this.request('/sandbox/failure',{cancel:true}); }
  webhook(url, verifyToken) { return this.request('/sandbox/webhook',{url,verifyToken}); }
  reset() { return this.request('/sandbox/reset',{}); }
  async expectReply(text, {since = [], peer} = {}) {
    const previous = new Set(since);
    const matches=(await this.messages()).filter(m=>!previous.has(m.id) && m.direction==='outbound' && (peer === undefined || m.peer === String(peer)) && m.text?.body===text);
    if (!matches.length) throw Object.assign(new Error('Expected reply: '+text), {code:'SANDBOX_REPLY_NOT_FOUND'});
    return matches.at(-1);
  }
  async run(steps) {
    let since = new Set();
    let peer;
    for (const step of steps) {
      if (step.send !== undefined) {
        since = new Set((await this.messages()).map(m=>m.id));
        const inbound = await this.sendMessage(step.send,step.from);
        if (typeof inbound?.peer !== 'string' || !inbound.peer) throw new Error('Inbound response missing peer');
        peer = inbound.peer;
      }
      else if (step.expect !== undefined) {
        const deadline=Date.now()+(step.timeout??3000);
        while (true) {
          try { const reply = await this.expectReply(step.expect, {since, peer});if (peer !== undefined) since.add(reply.id);break; }
          catch (error) { if (error.code !== 'SANDBOX_REPLY_NOT_FOUND' || Date.now()>=deadline) throw error;await new Promise(r=>setTimeout(r,30)); }
        }
      } else if (step.advance !== undefined) await this.advance(step.advance);
      else if (step.fail) await this.failNext(step.fail);
      else throw new Error('Unsupported scenario step');
    }
  }
  async stop() { await this.server?.close(); }
}
