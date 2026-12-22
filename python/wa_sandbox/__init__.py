"""Synchronous client for the local WA Sandbox HTTP control API."""
import json
import time
from urllib.request import Request, urlopen


class Sandbox:
    def __init__(self, url="http://127.0.0.1:8787", token="sandbox-token"):
        self.url = url.rstrip("/")
        self.token = token

    def request(self, path, data=None):
        request = Request(self.url + path,
                          data=None if data is None else json.dumps(data).encode(),
                          headers={"Authorization": f"Bearer {self.token}",
                                   "Content-Type": "application/json"})
        with urlopen(request, timeout=10) as response:
            return json.load(response)

    def send_message(self, text, sender=None):
        payload = {"type": "text", "text": {"body": text}}
        if sender is not None:
            payload["from"] = sender
        return self.inject(payload)

    def inject(self, payload):
        return self.request("/sandbox/inbound", payload)

    def messages(self):
        return self.request("/sandbox/messages")

    def events(self):
        return self.request("/sandbox/events")

    def set_status(self, message_id, status):
        return self.request("/sandbox/status", {"id": message_id, "status": status})

    def advance(self, ms):
        return self.request("/sandbox/advance", {"ms": ms})

    def fail_next(self, **options):
        return self.request("/sandbox/failure", options)

    def webhook(self, url, verify_token=None):
        return self.request("/sandbox/webhook", {"url": url, "verifyToken": verify_token})

    def reset(self):
        return self.request("/sandbox/reset", {})

    def expect_reply(self, text, timeout=3):
        deadline = time.monotonic() + timeout
        while True:
            for message in reversed(self.messages()):
                content = message.get("text")
                if message["direction"] == "outbound" and isinstance(content, dict) and content.get("body") == text:
                    return message
            if time.monotonic() >= deadline:
                raise AssertionError(f"Expected reply: {text}")
            time.sleep(0.03)

    def run(self, steps):
        for step in steps:
            if "send" in step:
                self.send_message(step["send"], step.get("from"))
            elif "expect" in step:
                self.expect_reply(step["expect"], step.get("timeout", 3000) / 1000)
            elif "advance" in step:
                self.advance(step["advance"])
            elif "fail" in step:
                self.fail_next(**step["fail"])
            else:
                raise ValueError("Unsupported scenario step")
