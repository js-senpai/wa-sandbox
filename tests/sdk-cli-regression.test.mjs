import test from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { Sandbox } from '../src/index.mjs';

test('scenario does not hide errors encountered while checking replies', async () => {
  const sandbox = new Sandbox('http://unused');
  sandbox.messages = async () => { throw Object.assign(new Error('Invalid sandbox token'), {status:401}); };
  await assert.rejects(sandbox.run([{expect:'reply', timeout:3000}]), {message:'Invalid sandbox token', status:401});
});

test('CLI reports missing option values and documents host and URL', () => {
  const cli = new URL('../src/cli.mjs', import.meta.url).pathname;
  const missing = spawnSync(process.execPath, [cli, 'serve', '--port'], {encoding:'utf8'});
  assert.equal(missing.status, 1);
  assert.match(missing.stderr, /Missing value for --port/);
  const help = spawnSync(process.execPath, [cli, '--help'], {encoding:'utf8'});
  assert.match(help.stdout, /--host/);
  assert.match(help.stdout, /--url/);
});
