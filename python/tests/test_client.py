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
        sandbox.send_message = lambda *_: messages.append({"id": "new", "direction": "outbound", "text": {"body": "ok"}})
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
