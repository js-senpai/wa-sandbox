import threading
import time
import unittest
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from wa_sandbox import Sandbox

class HangingHandler(BaseHTTPRequestHandler):
    def do_GET(self):
        if self.server.reply is not None:
            import json
            body = json.dumps(self.server.reply).encode()
            self.send_response(200)
            self.send_header('Content-Type', 'application/json')
            self.send_header('Content-Length', str(len(body)))
            self.end_headers()
            self.wfile.write(body)
            return
        if self.path == '/body':
            self.send_response(200)
            self.send_header('Content-Type', 'application/json')
            self.end_headers()
            self.wfile.write(b'{')
            self.wfile.flush()
        self.server.release.wait(2)
    def log_message(self, *args):
        pass

class TimeoutTests(unittest.TestCase):
    def setUp(self):
        self.server = ThreadingHTTPServer(('127.0.0.1', 0), HangingHandler)
        self.server.daemon_threads = True
        self.server.release = threading.Event()
        self.server.reply = None
        self.thread = threading.Thread(target=self.server.serve_forever, daemon=True)
        self.thread.start()
        self.sandbox = Sandbox('http://127.0.0.1:%s' % self.server.server_port)

    def tearDown(self):
        self.server.release.set()
        self.server.shutdown()
        self.server.server_close()
        self.thread.join(timeout=2)

    def test_scenario_deadline_bounds_hung_request(self):
        started=time.monotonic()
        with self.assertRaises(TimeoutError):
            self.sandbox.run([{'expect':'missing','timeout':120}])
        self.assertLess(time.monotonic()-started,1.5)

    def test_explicit_request_timeout(self):
        with self.assertRaises(TimeoutError):
            self.sandbox.request('/sandbox/messages',timeout=0.12)

    def test_stalled_response_body_times_out(self):
        with self.assertRaises(TimeoutError):
            self.sandbox.request('/body', timeout=0.12)

    def test_configured_request_timeout(self):
        sandbox = Sandbox(self.sandbox.url, request_timeout=0.12)
        with self.assertRaises(TimeoutError):
            sandbox.messages()

    def test_zero_timeout_takes_one_real_snapshot(self):
        self.server.reply = [{'id': 'ready', 'direction': 'outbound', 'text': {'body': 'ready'}}]
        self.assertEqual(self.sandbox.expect_reply('ready', timeout=0)['id'], 'ready')

    def test_late_response_is_not_accepted(self):
        def late():
            time.sleep(0.05)
            return [{'id': 'late', 'direction': 'outbound', 'text': {'body': 'late'}}]
        self.sandbox.messages = late
        with self.assertRaisesRegex(AssertionError, 'Expected reply'):
            self.sandbox.expect_reply('late', timeout=0.01)

    def test_healthy_api_missing_reply_is_an_assertion(self):
        self.server.reply = []
        with self.assertRaisesRegex(AssertionError, 'Expected reply'):
            self.sandbox.expect_reply('missing', timeout=0.15)
