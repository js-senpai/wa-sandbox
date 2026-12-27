"""Exercise both SDKs against a local Node engine and a real loopback bot."""
import hashlib
import hmac
import json
import queue
from pathlib import Path
import subprocess
import tempfile
import threading
import unittest
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from urllib.error import HTTPError
from urllib.request import Request, urlopen

from wa_sandbox import Sandbox

ROOT = Path(__file__).resolve().parents[2]
NODE_SERVER = """
import { startServer } from './src/server.mjs';
const server = await startServer({port: 0});
console.log(server.url);
process.on('SIGTERM', async () => { await server.close(); process.exit(0); });
"""


class BotHandler(BaseHTTPRequestHandler):
    def do_POST(self):
        body = self.rfile.read(int(self.headers['Content-Length']))
        expected = 'sha256=' + hmac.new(b'sandbox-secret', body, hashlib.sha256).hexdigest()
        if self.headers.get('x-hub-signature-256') != expected:
            self.send_error(403)
            return
        value = json.loads(body)['entry'][0]['changes'][0]['value']
        if 'messages' in value:
            incoming = value['messages'][0]
            text = incoming['text']['body']
            # A wrong recipient must not satisfy the user's scenario expectation.
            target = '15559999999' if text == 'wrong-peer' else incoming['from']
            payload = {'to': target, 'type': 'text', 'text': {'body': 'Echo: ' + text}}
            request = Request(self.server.engine_url + '/v23.0/10001/messages',
                              data=json.dumps(payload).encode(),
                              headers={'Authorization': 'Bearer sandbox-token',
                                       'Content-Type': 'application/json'})
            try:
                with urlopen(request, timeout=3) as response:
                    response.read()
            except Exception as exc:
                self.server.errors.append(repr(exc))
                self.send_error(500)
                return
        self.send_response(200)
        self.end_headers()

    def log_message(self, fmt, *args):
        pass


class LiveIntegrationTests(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.engine = subprocess.Popen(['node', '--input-type=module', '-e', NODE_SERVER],
                                      cwd=ROOT, stdout=subprocess.PIPE,
                                      stderr=subprocess.PIPE, text=True)
        ready = queue.Queue()
        threading.Thread(target=lambda: ready.put(cls.engine.stdout.readline().strip()),
                         daemon=True).start()
        try:
            cls.engine_url = ready.get(timeout=10)
        except queue.Empty:
            cls.engine.kill()
            cls.engine.communicate(timeout=5)
            raise RuntimeError('Node engine did not start within 10 seconds')
        if not cls.engine_url.startswith('http://'):
            cls.engine.terminate()
            _, error = cls.engine.communicate(timeout=5)
            raise RuntimeError('Node engine did not start: ' + error)
        cls.bot = ThreadingHTTPServer(('127.0.0.1', 0), BotHandler)
        cls.bot.engine_url = cls.engine_url
        cls.bot.errors = []
        cls.bot_thread = threading.Thread(target=cls.bot.serve_forever, daemon=True)
        cls.bot_thread.start()
        cls.sandbox = Sandbox(cls.engine_url)
        cls.sandbox.webhook('http://127.0.0.1:%s/' % cls.bot.server_port)

    @classmethod
    def tearDownClass(cls):
        cls.bot.shutdown()
        cls.bot.server_close()
        cls.bot_thread.join(timeout=5)
        cls.engine.terminate()
        try:
            cls.engine.communicate(timeout=10)
        except subprocess.TimeoutExpired:
            cls.engine.kill()
            cls.engine.communicate(timeout=5)

    def test_python_and_javascript_bot_scenarios_and_failure(self):
        sandbox = self.sandbox
        sandbox.reset()
        sandbox.run([{'send': 'python', 'from': '15550100100'},
                     {'expect': 'Echo: python', 'timeout': 3000}])
        with self.assertRaises(AssertionError):
            sandbox.run([{'send': 'wrong-peer', 'from': '15550100100'},
                         {'expect': 'Echo: wrong-peer', 'timeout': 150}])
        with self.assertRaises(AssertionError):
            sandbox.run([{'send': 'single-python'},
                         {'expect': 'Echo: single-python', 'timeout': 3000},
                         {'expect': 'Echo: single-python', 'timeout': 150}])

        with tempfile.TemporaryDirectory() as temp:
            scenario = Path(temp) / 'scenario.json'
            scenario.write_text(json.dumps([{'send': 'javascript', 'from': '15550100100'},
                                            {'expect': 'Echo: javascript', 'timeout': 3000}]))
            result = subprocess.run(['node', 'src/cli.mjs', 'run', '--url', self.engine_url,
                                     str(scenario)], cwd=ROOT, capture_output=True,
                                    text=True, timeout=10)
            self.assertEqual(result.returncode, 0, result.stderr)
            self.assertIn('Scenario passed', result.stdout)
            scenario.write_text(json.dumps([{'send': 'wrong-peer', 'from': '15550100100'},
                                            {'expect': 'Echo: wrong-peer', 'timeout': 150}]))
            result = subprocess.run(['node', 'src/cli.mjs', 'run', '--url', self.engine_url,
                                     str(scenario)], cwd=ROOT, capture_output=True,
                                    text=True, timeout=10)
            self.assertNotEqual(result.returncode, 0)
            self.assertIn('Expected reply', result.stderr)
            scenario.write_text(json.dumps([{'send': 'single-js'},
                                            {'expect': 'Echo: single-js', 'timeout': 3000},
                                            {'expect': 'Echo: single-js', 'timeout': 150}]))
            result = subprocess.run(['node', 'src/cli.mjs', 'run', '--url', self.engine_url,
                                     str(scenario)], cwd=ROOT, capture_output=True,
                                    text=True, timeout=10)
            self.assertNotEqual(result.returncode, 0)
            self.assertIn('Expected reply', result.stderr)

        outgoing = next(m for m in sandbox.messages()
                        if m.get('direction') == 'outbound' and m.get('text', {}).get('body') == 'Echo: python')
        sandbox.set_status(outgoing['id'], 'delivered')
        self.assertTrue(any(e['kind'] == 'status' and e['value']['id'] == outgoing['id']
                            and e['value']['status'] == 'delivered' for e in sandbox.events()))

        sandbox.fail_next(status=429)
        payload = {'to': '15550100100', 'type': 'text', 'text': {'body': 'failure'}}
        with self.assertRaises(HTTPError) as failure:
            sandbox.request('/v23.0/10001/messages', payload)
        self.assertEqual(failure.exception.code, 429)
        sandbox.fail_next(status=429)
        sandbox.cancel_failure()
        self.assertIn('messages', sandbox.request('/v23.0/10001/messages', payload))
        sandbox.deliveries()  # Drain all queued callbacks before stopping the bot.
        self.assertFalse(self.bot.errors)
