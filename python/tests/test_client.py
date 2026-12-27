import unittest

from wa_sandbox import Sandbox


class ExpectReplyTests(unittest.TestCase):
    def test_ignores_non_text_messages_with_null_text(self):
        sandbox = Sandbox()
        sandbox.messages = lambda: [
            {"direction": "outbound", "text": {"body": "hello"}},
            {"direction": "outbound", "type": "image", "image": {}, "text": None},
        ]
        self.assertEqual(sandbox.expect_reply("hello", timeout=0)["text"]["body"], "hello")


if __name__ == "__main__":
    unittest.main()

class ScenarioTests(unittest.TestCase):
    def test_run_ignores_old_reply_and_accepts_fast_new_reply(self):
        sandbox = Sandbox()
        messages = [{"id": "old", "direction": "outbound", "text": {"body": "ok"}}]
        sandbox.messages = lambda: list(messages)
        def send(*_):
            messages.append({"id": "new", "peer": "15550100100", "direction": "outbound", "text": {"body": "ok"}})
            return {"peer": "15550100100"}
        sandbox.send_message = send
        sandbox.run([{"send": "hello"}, {"expect": "ok", "timeout": 0}])
        self.assertEqual(sandbox.expect_reply("ok", timeout=0, since={"old"})["id"], "new")

    def test_boolean_failure_and_cancellation(self):
        sandbox = Sandbox()
        calls = []
        sandbox.request = lambda path, data=None: calls.append((path, data))
        sandbox.run([{"fail": True}])
        sandbox.cancel_failure()
        self.assertEqual(calls, [("/sandbox/failure", {}), ("/sandbox/failure", {"cancel": True})])

class HTTPErrorTests(unittest.TestCase):
    def test_api_error_message_and_body_remain_available(self):
        import io
        from unittest.mock import patch
        from urllib.error import HTTPError

        body = b'{"error":{"message":"Invalid sandbox token"}}'
        error = HTTPError('http://localhost', 401, 'Unauthorized', {}, io.BytesIO(body))
        with patch('wa_sandbox.urlopen', side_effect=error):
            with self.assertRaises(HTTPError) as caught:
                Sandbox().messages()
        self.assertIn('Invalid sandbox token', str(caught.exception))
        self.assertEqual(caught.exception.read(), body)

class ScenarioPeerTests(unittest.TestCase):
    @staticmethod
    def fixture(replies):
        sandbox = Sandbox()
        messages = []
        sandbox.messages = lambda: list(messages)
        def send(*_):
            messages.extend({"direction": "outbound", "text": {"body": "ok"}, **reply} for reply in replies)
            return {"peer": "15550100100"}
        sandbox.send_message = send
        return sandbox

    def test_other_contact_cannot_satisfy_scenario_and_standalone_is_compatible(self):
        sandbox = self.fixture([{"id": "other", "peer": "15559999999"}])
        with self.assertRaisesRegex(AssertionError, 'Expected reply'):
            sandbox.run([{"send": "hello"}, {"expect": "ok", "timeout": 0}])
        self.assertEqual(sandbox.expect_reply('ok', timeout=0)['id'], 'other')
        with self.assertRaisesRegex(AssertionError, 'Expected reply'):
            sandbox.expect_reply('ok', timeout=0, peer='15550100100')

    def test_fast_replies_and_repeated_expectations(self):
        single = self.fixture([{"id": "one", "peer": "15550100100"}])
        with self.assertRaisesRegex(AssertionError, 'Expected reply'):
            single.run([{"send": "hello"}, {"expect": "ok", "timeout": 0}, {"expect": "ok", "timeout": 0}])
        multiple = self.fixture([{"id": "one", "peer": "15550100100"}, {"id": "two", "peer": "15550100100"}])
        multiple.run([{"send": "hello"}, {"expect": "ok", "timeout": 0}, {"expect": "ok", "timeout": 0}])

    def test_run_propagates_transport_error(self):
        sandbox = self.fixture([])
        def fail():
            raise ConnectionError('connection lost')
        sandbox.messages = fail
        with self.assertRaisesRegex(ConnectionError, 'connection lost'):
            sandbox.run([{"expect": "ok", "timeout": 0}])

class OutboxTests(unittest.TestCase):
    def test_delivery_controls(self):
        sandbox = Sandbox()
        calls = []
        sandbox.request = lambda path, data=None: calls.append((path, data))
        sandbox.deliveries(wait=False)
        sandbox.outbox()
        sandbox.retry_delivery('delivery-id')
        self.assertEqual(calls, [('/sandbox/deliveries?wait=false', None),
                                 ('/sandbox/outbox', None),
                                 ('/sandbox/outbox/retry', {'id': 'delivery-id'})])
