# Readiness for local bot testing

WA Sandbox is a local synthetic test tool, not a WhatsApp connection or a complete Cloud API implementation. Use one sandbox instance and an isolated SQLite file per parallel test worker. The compatibility boundaries are in [COMPATIBILITY.md](COMPATIBILITY.md).

## Reliability changes

- A scenario's expectations after `send` require a new outbound message to that contact; repeated expectations consume different message IDs. Direct `expectReply`/`expect_reply` retain their history-search default and accept an optional contact filter. Matching does not correlate replies to a particular inbound ID when a contact has concurrent traffic.
- An outbound message and its initial status event are saved together before event dispatch. Listener exceptions do not prevent other listeners receiving events, but are propagated after persistence; callers must treat the result as potentially committed.
- Each SQLite engine uses a snapshot. A stale write is rejected with 409 and refreshes that engine's snapshot rather than overwriting another engine. Reads and validation do not automatically refresh and multiple active engines do not form a shared synchronized session.
- SQLite stores webhook tasks atomically with their events. Pending tasks survive a process crash, have a stable delivery ID, and after three recorded failures remain available for explicit retry. A handler can inspect completed attempts with `GET /sandbox/deliveries?wait=false` without waiting on itself.
- Invalid webhook verification, malformed multipart, null message/status bodies, IPv6 server addresses, and closing a Baileys socket before its scheduled open are covered by regression tests.
- Release validation runs both Node tests and Python SDK tests, including a local signed webhook bot. CI is configured for Node 22.13.0, current 22 and 24, and Python 3.10, 3.11 and 3.13; configuration alone does not establish that remote jobs have passed.

## Remaining operating limits

- Webhook retries can duplicate processing, including after a crash. A slow subscriber delays later callbacks. Failed tasks require explicit retry after three recorded failures; repeated crashes can cause additional attempts. Persistence requires a file-backed database. Run only one server per database: multiple servers can deliver the same task concurrently.
- Each state write serializes the entire session, and messages/events are unbounded. This is suitable for isolated test sessions, not an unlimited or load-certified shared service. Reset sessions between runs and establish workload limits before depending on a particular throughput.
- The synthetic API does not enforce all production policies and does not establish fidelity to a specific upstream API, Baileys or whatsapp-web.js version. Add contract tests for the exact upstream versions and bot flows a team depends on; successful sandbox tests alone do not certify a real integration.
- Network binding is loopback-first; the default token and secret are test values. This is not a multi-tenant service or a safe replacement for a production messaging API.
