import { startServer } from './server.mjs';
export { startServer };
export { Engine, PHONE_ID, ACCOUNT_ID, USER } from './engine.mjs';

export class Sandbox {
  static async start(options = {}) {
    const server = await startServer(options);
    return new Sandbox(server.url, options.token, server, {requestTimeoutMs:options.requestTimeoutMs});
  }
  constructor(url, token = 'sandbox-token', server = null, {requestTimeoutMs = 10000} = {}) {
    this.url = url.replace(/\/$/,'');
    this.token = token;
    this.server = server;
    this.requestTimeoutMs = requestTimeoutMs;
  }
  async request(path, data, {timeoutMs = this.requestTimeoutMs} = {}) {
    if (!Number.isFinite(timeoutMs) || timeoutMs < 0 || timeoutMs > 2147483647) throw new RangeError('Invalid request timeout');
    const signal = AbortSignal.timeout(Math.max(1, Math.ceil(timeoutMs)));
    try {
      const response = await fetch(this.url + path, {method:data === undefined?'GET':'POST', signal, headers:{authorization:'Bearer '+this.token,'content-type':'application/json'},...(data===undefined?{}:{body:JSON.stringify(data)})});
      const result = await response.json();
      if (!response.ok) throw Object.assign(new Error(result.error.message),{status:response.status,code:result.error.code});
      return result;
    } catch (error) {
      if (signal.aborted) throw Object.assign(new Error('Sandbox HTTP request timed out'), {code:'SANDBOX_REQUEST_TIMEOUT', cause:error});
      throw error;
    }
  }
  sendMessage(text, from) { return this.request('/sandbox/inbound',{type:'text',text:{body:text},from}); }
  inject(payload) { return this.request('/sandbox/inbound',payload); }
  messages(options) { return this.request('/sandbox/messages',undefined,options); }
  events() { return this.request('/sandbox/events'); }
  deliveries({wait = true, timeoutMs} = {}) { return this.request('/sandbox/deliveries'+(wait ? '' : '?wait=false'),undefined,timeoutMs === undefined ? undefined : {timeoutMs}); }
  outbox() { return this.request('/sandbox/outbox'); }
  retryDelivery(id) { return this.request('/sandbox/outbox/retry',{id}); }
  setStatus(id,status,errors) { return this.request('/sandbox/status',{id,status,...(errors === undefined ? {} : {errors})}); }
  advance(ms) { return this.request('/sandbox/advance',{ms}); }
  failNext(options={}) { return this.request('/sandbox/failure',options); }
  cancelFailure() { return this.request('/sandbox/failure',{cancel:true}); }
  webhook(url, verifyToken) { return this.request('/sandbox/webhook',{url,verifyToken}); }
  reset() { return this.request('/sandbox/reset',{}); }
  async expectReply(text, {since = [], peer, timeoutMs} = {}) {
    const previous = new Set(since);
    const matches=(await this.messages(timeoutMs === undefined ? undefined : {timeoutMs})).filter(m=>!previous.has(m.id) && m.direction==='outbound' && (peer === undefined || m.peer === String(peer)) && m.text?.body===text);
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
        const timeout = step.timeout??3000;
        if (!Number.isFinite(timeout) || timeout < 0 || timeout > 2147483647) throw new RangeError('Invalid scenario timeout');
        const deadline=performance.now()+timeout;
        while (true) {
          try { const reply = await this.expectReply(step.expect, {since, peer, timeoutMs:timeout === 0 ? Math.min(this.requestTimeoutMs, 1000) : Math.min(this.requestTimeoutMs, Math.max(100, deadline-performance.now()))});if (timeout !== 0 && performance.now() > deadline) throw Object.assign(new Error('Expected reply: '+step.expect), {code:'SANDBOX_REPLY_NOT_FOUND'});if (peer !== undefined) since.add(reply.id);break; }
          catch (error) {
            if (error.code !== 'SANDBOX_REPLY_NOT_FOUND') throw error;
            const remaining=deadline-performance.now();
            if (remaining <= 0) throw error;
            await new Promise(r=>setTimeout(r,Math.min(30,remaining)));
            if (performance.now() >= deadline) throw error;
          }
        }
      } else if (step.advance !== undefined) await this.advance(step.advance);
      else if (step.fail) await this.failNext(step.fail);
      else throw new Error('Unsupported scenario step');
    }
  }
  async stop() { await this.server?.close(); }
}
