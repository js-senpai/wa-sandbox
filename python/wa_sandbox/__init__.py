"""Synchronous client for the local WA Sandbox HTTP control API."""
import json
from io import BytesIO
import time
from urllib.request import Request, urlopen
from urllib.error import HTTPError


class Sandbox:
    def __init__(self, url="http://127.0.0.1:8787", token="sandbox-token"):
        self.url = url.rstrip("/")
        self.token = token

    def request(self, path, data=None):
        request = Request(self.url + path,
                          data=None if data is None else json.dumps(data).encode(),
                          headers={"Authorization": f"Bearer {self.token}",
                                   "Content-Type": "application/json"})
        try:
            with urlopen(request, timeout=10) as response:
                return json.load(response)
        except HTTPError as error:
            body = error.fp.read() if error.fp is not None else b""
            error.fp = BytesIO(body)
            error.file = error.fp
            try:
                detail = json.loads(body).get("error", {}).get("message")
            except (ValueError, AttributeError):
                detail = None
            if detail:
                error.msg = f"{error.reason}: {detail}"
            raise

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

    def deliveries(self, wait=True):
        return self.request("/sandbox/deliveries" if wait else "/sandbox/deliveries?wait=false")

    def outbox(self):
        return self.request("/sandbox/outbox")

    def retry_delivery(self, delivery_id):
        return self.request("/sandbox/outbox/retry", {"id": delivery_id})

    def set_status(self, message_id, status, errors=None):
        data = {"id": message_id, "status": status}
        if errors is not None:
            data["errors"] = errors
        return self.request("/sandbox/status", data)

    def advance(self, ms):
        return self.request("/sandbox/advance", {"ms": ms})

    def fail_next(self, **options):
        return self.request("/sandbox/failure", options)

    def cancel_failure(self):
        return self.request("/sandbox/failure", {"cancel": True})

    def webhook(self, url, verify_token=None):
        return self.request("/sandbox/webhook", {"url": url, "verifyToken": verify_token})

    def reset(self):
        return self.request("/sandbox/reset", {})

    def expect_reply(self, text, timeout=3, since=(), peer=None):
        deadline = time.monotonic() + timeout
        while True:
            for message in reversed(self.messages()):
                content = message.get("text")
                if message.get("id") not in since and message["direction"] == "outbound" and (peer is None or message.get("peer") == str(peer)) and isinstance(content, dict) and content.get("body") == text:
                    return message
            if time.monotonic() >= deadline:
                raise AssertionError(f"Expected reply: {text}")
            time.sleep(0.03)

    def run(self, steps):
        since = set()
        peer = None
        for step in steps:
            if "send" in step:
                since = {m.get("id") for m in self.messages()}
                inbound = self.send_message(step["send"], step.get("from"))
                if not isinstance(inbound, dict) or not isinstance(inbound.get("peer"), str) or not inbound["peer"]:
                    raise ValueError("Inbound response missing peer")
                peer = inbound["peer"]
            elif "expect" in step:
                reply = self.expect_reply(step["expect"], step.get("timeout", 3000) / 1000, since, peer)
                if peer is not None:
                    since.add(reply["id"])
            elif "advance" in step:
                self.advance(step["advance"])
            elif "fail" in step:
                self.fail_next(**(step["fail"] if isinstance(step["fail"], dict) else {}))
            else:
                raise ValueError("Unsupported scenario step")
