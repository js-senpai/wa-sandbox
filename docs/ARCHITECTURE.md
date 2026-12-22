# Architecture

The Node engine is shared by the HTTP API and dependency-injected test adapters. SQLite persists a single logical test session across process restarts. Each event has a sequence number that increases within the current session, a test-clock timestamp and a structured payload. The server queues signed outbound callbacks. SDKs and CLI use the HTTP control API. The static browser playground is completely self-contained; when served by the local engine it can inject inbound messages and read state.

## Test scenario

1. Start an isolated engine with a bot webhook on loopback.
2. Inject an inbound text from a synthetic contact.
3. The server emits an inbound webhook.
4. The bot replies using the local Cloud-style endpoint.
5. The SDK asserts the outbound text and injects delivered/read status.
6. Inspect the message/event and delivery records.

The currently implemented stack uses Node ESM and native HTTP/SQLite, with static HTML/CSS and Web Animations-compatible CSS motion. It avoids runtime third-party dependencies. Python is an HTTP client to the Node engine. JavaScript adapters share the in-process engine rather than impersonating a closed protocol.

The server defaults to loopback, uses synthetic bearer and HMAC credentials, bounds request bodies and restricts callback targets to loopback without redirects. Bind to non-loopback only in isolated development environments. Use unique test credentials when running shared infrastructure. State is a single-session local fixture, not multi-tenant hosting.
