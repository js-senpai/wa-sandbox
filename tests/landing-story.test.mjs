import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import vm from 'node:vm';
import { Sandbox } from '../src/index.mjs';

test('local server serves the landing assets without authentication', async t => {
  const sandbox = await Sandbox.start();
  t.after(() => sandbox.stop());
  for (const [path, contentType] of [['/landing.css', 'text/css'], ['/landing.mjs', 'text/javascript'], ['/story.css', 'text/css'], ['/studio.css', 'text/css']]) {
    const response = await fetch(sandbox.url + path);
    assert.equal(response.status, 200);
    assert.match(response.headers.get('content-type'), new RegExp(contentType));
    assert.ok((await response.text()).length > 0);
  }
});

test('scroll story advances the message trace and provides a complete reduced-motion view', async () => {
  const steps = Array.from({ length: 4 }, () => ({ classList: { toggle() {} } }));
  const story = { offsetHeight: 3000, dataset: {}, getBoundingClientRect: () => ({ top: -1500 }) };
  const trace = { textContent: '' }, detail = { textContent: '' };
  const motion = { matches: false, addEventListener() {} };
  const context = {
    document: { querySelector: selector => ({ '.story': story, '.stage-message p': trace, '.stage-message code': detail })[selector], querySelectorAll: () => steps },
    matchMedia: () => motion, innerHeight: 1000, innerWidth: 1200,
    addEventListener() {}, requestAnimationFrame() {},
  };
  const source = await readFile(new URL('../site/landing.mjs', import.meta.url), 'utf8');
  vm.runInNewContext(source, context);
  assert.equal(story.dataset.stage, '3');
  assert.match(trace.textContent, /Echo: hello/);
  story.getBoundingClientRect = () => ({ top: -500 });
  vm.runInNewContext('updateStory()', context);
  assert.equal(story.dataset.stage, '1');
  assert.match(detail.textContent, /webhook event/);
  motion.matches = true;
  vm.runInNewContext('updateStory()', context);
  assert.match(detail.textContent, /response and events inspected/);
});
