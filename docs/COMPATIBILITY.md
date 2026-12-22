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

Webhooks use synthetic account/number identifiers and inbound or status events. Optional challenge verification, HMAC SHA-256, max 3 delivery attempts, and delivery log. Retry is immediate and bounded: each attempt times out after 2.5 seconds. All attempts for one event use the webhook target selected when delivery begins; queued events use the target active when their delivery begins. A timed-out receiver may still finish processing, so retries can produce duplicate side effects. Receivers should handle duplicates. `X-Sandbox-Sequence` identifies the event within the current session and `X-Sandbox-Attempt` identifies the attempt; sequence numbers restart after reset. Webhook registration is stored in the SQLite database and restored after restart; a startup webhook URL overrides it for that process. Delivery history is in memory and is lost on restart. Avoid putting secrets in webhook URLs because they are stored in the database. Simulated outbound transitions: sent, delivered, read, failed. Failed status accepts an optional non-empty `errors` array of objects; otherwise a canned error is used. Failure injection is one-shot. Test clock advances explicitly. Reset clears session data and restarts event sequence numbers, but preserves the current test clock and webhook registration.

Control API uses the same bearer token. Request bodies are limited to 8 MiB. `POST /sandbox/failure` with `{ "cancel": true }` clears an armed failure:
- GET /sandbox/messages, /sandbox/events, /sandbox/deliveries
- POST /sandbox/inbound, /sandbox/status, /sandbox/advance, /sandbox/failure, /sandbox/reset, /sandbox/webhook

Message and event lists are unpaginated and session state grows with use. API errors use a simplified error object and do not reproduce every upstream error type or field. Typing indicators are not supported and are rejected explicitly.

## Baileys adapter

Import from `wa-sandbox/baileys` in the bot test harness. Pass a shared Engine instance to `makeWASocket({engine})` and inject messages through that instance. Supported: sendMessage, readMessages, sendPresenceUpdate, groupMetadata (synthetic static group metadata), downloadMediaMessage (base64 fixture), end. Events: messages.upsert, messages.update, connection.update, presence.update. `readMessages` emits a local `messages.update` once for a newly read inbound message; it does not add a status event to the engine log or emit a webhook. The supported message data shapes are deliberately limited. There is no auth state, wire-level connection or encryption.

## whatsapp-web.js adapter

Import Client and MessageMedia from `wa-sandbox/webjs`. Instantiate Client({engine}), call initialize, and inject in the shared engine. Supported: sendMessage, getChats, getContacts, getChatById, destroy, message.reply, fixture downloadMedia. Events: ready, message, message_create, message_ack, disconnected. No Puppeteer or real WhatsApp Web client is required.

Both adapters are local test substitutes requiring dependency injection/import substitution. They do not yet provide verified compatibility with pinned third-party releases or remote-engine adapter sessions.
