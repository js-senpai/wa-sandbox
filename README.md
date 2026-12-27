# WA Sandbox

[![Validate](https://github.com/js-senpai/wa-sandbox/actions/workflows/ci.yml/badge.svg)](https://github.com/js-senpai/wa-sandbox/actions/workflows/ci.yml)

[Website](https://wa-sandbox.pages.dev/) · [Documentation](https://wa-sandbox.pages.dev/docs.html) · [Compatibility](docs/COMPATIBILITY.md)

WA Sandbox is an independent local test environment for messaging bots. It provides a limited Cloud-style HTTP API, synthetic webhooks, an event log and in-process Baileys and whatsapp-web.js test adapters. It is not affiliated with Meta or WhatsApp. Use fictional data and test credentials only.

## Requirements and installation

The engine and JavaScript SDK require Node.js **22.13 or newer**. The Python client requires **Python 3.10 or newer** and a running Node engine. Node's SQLite module may emit an experimental warning.

From a source checkout, install the Python client if needed:

```sh
python -m pip install ./python
```

These commands describe local development artifacts; registry availability and publication have not been established here. The Python client does not start the engine.

## Start the local engine

```sh
npm start
# Or from a separate project after npm install wa-sandbox:
npx wa-sandbox serve --port 8787 --db state.sqlite
```

Open `http://127.0.0.1:8787` for the local playground. The default API base is `http://127.0.0.1:8787/v23.0`, phone ID `10001`, business account ID `20001` and bearer token `sandbox-token`. Set `SANDBOX_TOKEN` and `SANDBOX_SECRET` to override the test token and webhook signing secret. The default server binds to loopback; non-loopback use belongs only in isolated development environments.

## Run a complete example

From the checkout, start the engine with `npm start`, then in another terminal run:

```sh
node examples/cloud-bot.mjs
```

In a third terminal run the scenario:

```sh
node src/cli.mjs run examples/scenario.json
```

The example bot registers a loopback webhook and replies `Echo: hello`. The scenario injects `hello` and checks the response. Run `node examples/adapters.mjs` for an in-process adapter example.

## JavaScript SDK

```js
import { Sandbox } from 'wa-sandbox';

const sandbox = await Sandbox.start();
try {
  // A bot must be listening on loopback and return the verification challenge.
  await sandbox.webhook('http://127.0.0.1:3000/webhook', 'verify-token');
  await sandbox.run([{ send: 'hello' }, { expect: 'Echo: hello', timeout: 3000 }]);
  console.log(await sandbox.events());
} finally {
  await sandbox.stop();
}
```

Use `new Sandbox('http://127.0.0.1:8787')` to connect to an existing engine. The SDK also provides `inject`, `messages`, `events`, `deliveries`, `outbox`, `retryDelivery`, `setStatus`, `advance`, `failNext`, `cancelFailure` and `reset`. `expectReply` checks current state immediately; pass `{ since: priorIds }` to exclude message IDs already seen. `run` records existing IDs before each send, then waits for new replies to the same contact. Each `expect` after a send consumes a distinct reply; a reply sent to a different contact cannot satisfy it. The matcher does not prove which inbound message caused a reply when the same contact has concurrent activity.

## Python client

Start the Node engine separately before using the synchronous client:

```python
from wa_sandbox import Sandbox

sandbox = Sandbox("http://127.0.0.1:8787")
sandbox.send_message("hello")
print(sandbox.messages())
# If a connected bot replies:
# sandbox.expect_reply("Echo: hello", timeout=3)
```

The Python client also supports `inject`, `events`, `deliveries`, `outbox`, `retry_delivery`, `set_status`, `advance`, `fail_next`, `cancel_failure`, `webhook`, `reset` and `run`. Pass prior message IDs as `since` and optionally a `peer` to `expect_reply` to filter replies; `run` automatically excludes prior IDs, matches the last sender, and consumes a distinct reply per expectation. A reply is not correlated to an inbound message ID. Its `expect_reply` timeout is in seconds; a `run` scenario's `timeout` is in milliseconds.

## CLI, storage and Docker

`wa-sandbox serve [--port 8787] [--db state.sqlite]`, `wa-sandbox run scenario.json [--url URL]` and `wa-sandbox reset [--url URL]` operate on the local engine. Without `--db`, state is in memory. Reset clears the current synthetic session. Use a separate SQLite file per parallel sandbox; concurrent writers to one file are rejected with a conflict rather than silently overwriting state.

```sh
docker build -t wa-sandbox .
docker run --rm -p 127.0.0.1:8787:8787 -v wa-data:/data wa-sandbox
```

The image stores SQLite data at `/data/state.sqlite`. Webhook targets are loopback-only; for a containerized engine, the bot must share its network namespace. The hosted website's demo runs in browser memory; it does not connect to a real account or bot.

## Verify and troubleshoot

Run `npm test` and `npm run build:site` from the checkout. The static build is written to `site/dist`. The test suite uses local TCP ports. If a port is already in use, stop the conflicting process or choose a different port. For webhook failures, confirm the bot is running, the URL is loopback, the challenge handler returns the supplied challenge, and both sides use the same signing secret. Check `/sandbox/deliveries` with the bearer token for delivery attempts.

The implemented contracts are deliberately limited: there is no real messaging service, WhatsApp Web protocol, complete upstream API validation, or certified compatibility with particular third-party library versions. See [compatibility](docs/COMPATIBILITY.md), [architecture](docs/ARCHITECTURE.md) and [release review](docs/RELEASE.md). Public distribution and branding remain subject to the project's release review.

Licensed under [Apache-2.0](LICENSE).
