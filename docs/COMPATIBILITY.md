# Compatibility

This is a limited synthetic contract. The version segment of a Graph-style URL is accepted syntactically; individual upstream version parity has not been certified. Methods are independent implementations based on public interface descriptions. There is no real network account or Web protocol emulation.

## Cloud API (local server)

| Route | Method | Local behavior |
|---|---|---|
| /v{version}/10001/messages | POST | Outbound messages or mark inbound read |
| /v{version}/10001/media | POST | Multipart or JSON base64 fixture upload |
| /v{version}/{media_id} | GET, DELETE | Metadata and removal |
| /v{version}/{media_id}/download | GET | Authenticated fixture bytes |
| /v{version}/20001/message_templates | GET, POST, DELETE | List, approve synthetic template, delete by name |
| /v{version}/{template_id} | POST | Update fixture |
| /v{version}/20001/phone_numbers | GET | Synthetic phone list |
| /v{version}/10001, /v{version}/20001 | GET | Synthetic resources |

Types: text, image, video, audio, document, sticker, location, contacts, interactive, template, reaction, button. Text is validated, other types accept their corresponding payload objects. JSON media uploads require valid base64; absent MIME types default to `application/octet-stream`. Media links are stored as supplied and are not fetched. No complete upstream field validation, template component validation, billing, production account management, calling, group management or message-policy enforcement.

Webhooks use synthetic account/number identifiers and inbound or status events. With a persistent SQLite database, events and webhook tasks are committed together; pending tasks and attempt history survive process restart. Each task has a stable `X-Sandbox-Delivery-Id`, plus `X-Sandbox-Sequence` and `X-Sandbox-Attempt`. Sequence numbers restart after reset. Delivery can occur more than once: a process crash or timeout can cause duplicates, and repeated crashes can cause more than three actual attempts. A retained failed task requires an explicit retry; successful delivery is not guaranteed. Each cycle is limited to three recorded attempts with a 2.5-second timeout; failed tasks remain available for explicit retry. A slow subscriber delays subsequent tasks.

A task selects its target when delivery begins and keeps it for retries. If the server restarts without its startup URL, an unstarted task uses the URL recorded when it was created. The active process's signing secret is used on recovery; use the same secret after restart if the receiver expects it. Webhook registration and task URLs are stored in SQLite; avoid placing secrets in URLs. `GET /sandbox/deliveries` waits for queued work; use `?wait=false` inside a webhook handler to read completed attempts without waiting for that handler itself. Reset waits for active work and clears task and attempt history; it cannot cancel side effects in a receiver already processing a timed-out request. Simulated outbound transitions are sent, delivered, read and failed. Failure injection is one-shot. Reset preserves the current test clock and webhook registration.

Control API uses the same bearer token. Request bodies are limited to 8 MiB. `POST /sandbox/failure` with `{ "cancel": true }` clears an armed failure:
- GET /sandbox/messages, /sandbox/events, /sandbox/deliveries, /sandbox/outbox
- POST /sandbox/inbound, /sandbox/status, /sandbox/advance, /sandbox/failure, /sandbox/reset, /sandbox/webhook, /sandbox/outbox/retry

Use `GET /sandbox/outbox` to list pending and failed task IDs; `POST /sandbox/outbox/retry` with `{ "id": "..." }` starts a new retry cycle for a failed task or reschedules a pending task. For in-memory databases, tasks and history disappear when the process closes.

JavaScript SDK requests default to a 10-second timeout; configure `requestTimeoutMs` on `Sandbox.start` or the fourth constructor argument, or pass `timeoutMs` to `request` and `deliveries`. Python requests default to a 10-second socket timeout, configurable with `request_timeout` on the client or `timeout` on `request` and `deliveries`. Python socket timeouts limit inactivity, not the total duration of a continuously streaming response. Scenario expectations use their timeout as the matching deadline; the last request may take up to 100 ms beyond that deadline, and `timeout=0` performs one bounded check. A request timeout reports a transport error instead of a missing reply.

Message and event lists are unpaginated, session state grows with use, and each write serializes the complete session; reset or isolate long test runs. A database is a single session: run only one server for each database and use a separate database per parallel sandbox. Multiple servers sharing a file are unsupported and may deliver the same task concurrently. Stale concurrent writes return 409 and reload the latest snapshot; reads do not refresh automatically. In-process listener exceptions propagate after events are committed, so callers must not assume a thrown listener means no state change. Graceful shutdown waits for accepted requests and queued callbacks; incomplete HTTP headers are closed without a success response, and continuous traffic or a stalled request can prevent shutdown from completing. API errors use a simplified error object and do not reproduce every upstream error type or field. Typing indicators are not supported and are rejected explicitly.

## Baileys adapter

Import from `wa-sandbox/baileys` in the bot test harness. Pass a shared Engine instance to `makeWASocket({engine})` and inject messages through that instance. Supported: sendMessage, readMessages, sendPresenceUpdate, groupMetadata (synthetic static group metadata), downloadMediaMessage (base64 fixture), end. Events: messages.upsert, messages.update, connection.update, presence.update. `readMessages` emits a local `messages.update` once for a newly read inbound message; it does not add a status event to the engine log or emit a webhook. The supported message data shapes are deliberately limited. There is no auth state, wire-level connection or encryption.

## whatsapp-web.js adapter

Import Client and MessageMedia from `wa-sandbox/webjs`. Instantiate Client({engine}), call initialize, and inject in the shared engine. Supported: sendMessage, getChats, getContacts, getChatById, destroy, message.reply, fixture downloadMedia. Events: ready, message, message_create, message_ack, disconnected. No Puppeteer or real WhatsApp Web client is required.

Both adapters are local test substitutes requiring dependency injection/import substitution. They do not yet provide verified compatibility with pinned third-party releases or remote-engine adapter sessions.
