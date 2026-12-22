import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import vm from 'node:vm';

async function setup(postSucceeds) {
  const handlers = {};
  const elements = new Map();
  const element = id => {
    if (!elements.has(id)) elements.set(id, { value: '', textContent: '', addEventListener(type, fn) { handlers[id + ':' + type] = fn; }, classList: { toggle() {} }, replaceChildren() {}, append() {} });
    return elements.get(id);
  };
  let calls = 0;
  const context = { document: { getElementById: element, querySelectorAll: () => [], querySelector: () => element('orb'), createElement: () => element('created') }, fetch: async path => {
    if (path === '/health') return { ok: true, json: async () => ({ok:true}) };
    if (path === '/sandbox/inbound') { if (!postSucceeds) throw new Error('offline'); return { ok:true, json: async () => ({}) }; }
    if (++calls > 3) throw new Error('refresh failed');
    return {ok:true,json:async()=>[]};
  }, matchMedia: () => ({matches:true}), setInterval() {}, setTimeout() {}, crypto: {randomUUID:()=> 'id'}, IntersectionObserver: class {}, console };
  await vm.runInNewContext(`(async()=>{${await readFile(new URL('../site/app.mjs', import.meta.url),'utf8')}\n})()`, context);
  return { element, handlers };
}

test('failed send retains text and warns delivery is uncertain', async () => {
  const {element, handlers}=await setup(false); element('message').value='hello';
  await handlers['composer:submit']({preventDefault(){}});
  assert.equal(element('message').value,'hello'); assert.match(element('lab-note').textContent,/confirm sending/);
});

test('successful send with failed refresh clears text and reports refresh failure', async () => {
  const {element, handlers}=await setup(true); element('message').value='hello';
  await handlers['composer:submit']({preventDefault(){}});
  assert.equal(element('message').value,''); assert.match(element('lab-note').textContent,/Message sent.*could not be refreshed/);
});
