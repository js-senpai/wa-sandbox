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

Types: text, image, video, audio, document, sticker, location, contacts, interactive, template, reaction, button. Text is validated, other types accept their corresponding payload objects. No complete upstream field validation, template component validation, billing, production account management, calling, group management or message-policy enforcement.

Webhooks use synthetic account/number identifiers and inbound or status events. Optional challenge verification, HMAC SHA-256, max 3 delivery attempts, and delivery log. Retry is immediate and bounded. Simulated outbound transitions: sent, delivered, read, failed. Failure injection is one-shot. Test clock advances explicitly.

Control API uses the same bearer token:
- GET /sandbox/messages, /sandbox/events, /sandbox/deliveries
- POST /sandbox/inbound, /sandbox/status, /sandbox/advance, /sandbox/failure, /sandbox/reset, /sandbox/webhook

## Baileys adapter

Import from `wapp-sandbox/baileys` in the bot test harness. Pass a shared Engine instance to `makeWASocket({engine})` and inject messages through that instance. Supported: sendMessage, readMessages, sendPresenceUpdate, groupMetadata (synthetic static group metadata), downloadMediaMessage (base64 fixture), end. Events: messages.upsert, messages.update, connection.update, presence.update. The supported message data shapes are deliberately limited. There is no auth state, wire-level connection or encryption.

## whatsapp-web.js adapter

Import Client and MessageMedia from `wapp-sandbox/webjs`. Instantiate Client({engine}), call initialize, and inject in the shared engine. Supported: sendMessage, getChats, getContacts, getChatById, destroy, message.reply, fixture downloadMedia. Events: ready, message, message_create, message_ack, disconnected. No Puppeteer or real WhatsApp Web client is required.

Both adapters are local test substitutes requiring dependency injection/import substitution. They do not yet provide verified compatibility with pinned third-party releases or remote-engine adapter sessions.
