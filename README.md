# WA Sandbox

[![Validate](https://github.com/js-senpai/Wapp-Sandbox/actions/workflows/ci.yml/badge.svg)](https://github.com/js-senpai/Wapp-Sandbox/actions/workflows/ci.yml)

[Website](https://wa-sandbox.pages.dev/) · [Documentation](https://wa-sandbox.pages.dev/docs.html)

Independent, local-first messaging bot test environment. Original source code is licensed under Apache-2.0. The project is unaffiliated with Meta and WhatsApp.

## Development quickstart

Requires Node.js 22.13+ with SQLite.

```sh
npm test
npm start
```

Open http://127.0.0.1:8787. Configure your bot to use the local API base URL, e.g. http://127.0.0.1:8787/v23.0, test number ID 10001 and bearer token `sandbox-token`. Set the bot webhook URL through the SDK. A sample business account ID is 20001.

```js
import { Sandbox } from './src/index.mjs';
const sandbox = await Sandbox.start();
await sandbox.webhook('http://127.0.0.1:3000/webhook', 'verify-token');
await sandbox.sendMessage('hello');
await sandbox.run([{ expect: 'Hello!' }]);
await sandbox.stop();
```

There is also a browser-only sample bot demo in the static site. Run `npm run build:site` and serve `site/dist`.

## Distribution (local builds)

```sh
npm pack
npm install ./wa-sandbox-0.1.0.tgz
python -m pip install ./python
docker build -t wa-sandbox .
docker run --rm -p 127.0.0.1:8787:8787 wa-sandbox
```

The Python SDK connects to the running Node engine. The Docker image uses persistent storage at /data/state.sqlite; mount a volume to retain data across containers. Webhooks target loopback only, so run the test bot inside the same container/network namespace for Docker webhook tests.

```python
from wa_sandbox import Sandbox
sandbox = Sandbox()
sandbox.send_message("hello")
sandbox.expect_reply("Hello!")
```

CLI: `wa-sandbox serve --port 8787 --db state.sqlite`, `wa-sandbox run scenario.json --url http://127.0.0.1:8787`, `wa-sandbox reset`.

See [compatibility](docs/COMPATIBILITY.md), [architecture](docs/ARCHITECTURE.md) and [release review](docs/RELEASE.md). Public distribution and branding remain subject to the legal review agreed in the plan.

## Runnable examples

With the sandbox started, run `node examples/cloud-bot.mjs` in a second terminal, then `node src/cli.mjs run examples/scenario.json` in a third. The web playground will show the synthetic reply. Run `node examples/adapters.mjs` for an in-process demonstration of both JavaScript adapters.
