import test from 'node:test';
import assert from 'node:assert/strict';
import { Sandbox } from '../src/index.mjs';

function fixture(replies) {
  const sandbox = new Sandbox('http://unused');
  const messages = [];
  sandbox.messages = async () => [...messages];
  sandbox.sendMessage = async () => {
    messages.push(...replies.map(m => ({direction:'outbound', text:{body:'ok'}, ...m})));
    return {peer:'15550100100'};
  };
  return sandbox;
}

test('scenario ignores old and other-contact replies while retaining standalone matching', async () => {
  const sandbox = fixture([{id:'other', peer:'15559999999'}]);
  await assert.rejects(sandbox.run([{send:'hello'}, {expect:'ok', timeout:0}]), /Expected reply/);
  assert.equal((await sandbox.expectReply('ok')).id, 'other');
  await assert.rejects(sandbox.expectReply('ok', {peer:'15550100100'}), /Expected reply/);
});

test('scenario accepts fast replies and requires distinct replies for repeated assertions', async () => {
  const single = fixture([{id:'one', peer:'15550100100'}]);
  await assert.rejects(single.run([{send:'hello'}, {expect:'ok', timeout:0}, {expect:'ok', timeout:0}]), /Expected reply/);
  const multiple = fixture([{id:'one', peer:'15550100100'}, {id:'two', peer:'15550100100'}]);
  await multiple.run([{send:'hello'}, {expect:'ok', timeout:0}, {expect:'ok', timeout:0}]);
});

test('scenario propagates send and reply retrieval errors', async () => {
  const sandbox = fixture([]);
  sandbox.sendMessage = async () => { throw new Error('send failed'); };
  await assert.rejects(sandbox.run([{send:'hello'}]), /send failed/);
  sandbox.messages = async () => { throw new Error('fetch failed'); };
  await assert.rejects(sandbox.run([{expect:'ok', timeout:0}]), /fetch failed/);
});

test('SDK exposes delivery outbox controls and non-blocking history', async () => {
  const sandbox = new Sandbox('http://unused');
  const calls = [];
  sandbox.request = async (path, data) => {calls.push([path,data]);};
  await sandbox.deliveries({wait:false});
  await sandbox.outbox();
  await sandbox.retryDelivery('delivery-id');
  assert.deepEqual(calls,[['/sandbox/deliveries?wait=false',undefined],['/sandbox/outbox',undefined],['/sandbox/outbox/retry',{id:'delivery-id'}]]);
});
