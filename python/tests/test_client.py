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
