# WA Sandbox Python client

A synchronous client for the independent WA Sandbox local messaging-bot test environment. The Python client requires Python 3.10+ and a **running Node.js WA Sandbox engine** (Node 22.13+); it does not start the engine. This project is not affiliated with Meta or WhatsApp.

## Install from a source checkout

```sh
python -m pip install ./python
npm start  # in the repository, in a separate terminal
```

These are local build instructions. Verify registry availability before using a published package.

## Use

```python
from wa_sandbox import Sandbox

sandbox = Sandbox("http://127.0.0.1:8787", token="sandbox-token")
sandbox.send_message("hello")
print(sandbox.messages())
# After connecting a bot that produces this reply:
# sandbox.expect_reply("Echo: hello", timeout=3)
```

`send_message` injects a synthetic inbound message. It does not produce an automatic bot reply. Configure a loopback webhook with `sandbox.webhook(url, verify_token)` and run your own bot to generate replies. The default token is a test credential; use synthetic data only.

Other methods include `inject`, `events`, `deliveries`, `outbox`, `retry_delivery`, `set_status`, `advance`, `fail_next`, `cancel_failure`, `reset` and `run`. Pass prior message IDs as `since` and optionally a `peer` to `expect_reply` to filter replies; `run` automatically excludes prior IDs, matches the last sender, and consumes a distinct reply per expectation. Matching does not correlate replies to inbound message IDs. `expect_reply` accepts a timeout in seconds. In `run`, the scenario step timeout is in milliseconds. `reset` clears the current synthetic session.

```python
sandbox.run([{"send": "hello"}, {"expect": "Echo: hello", "timeout": 3000}])
```

The client implements a limited local HTTP contract, not the complete production API. See the [project documentation](https://wa-sandbox.pages.dev/docs.html), [compatibility guide](https://github.com/js-senpai/wa-sandbox/blob/main/docs/COMPATIBILITY.md) and [source](https://github.com/js-senpai/wa-sandbox). Licensed under Apache-2.0.
