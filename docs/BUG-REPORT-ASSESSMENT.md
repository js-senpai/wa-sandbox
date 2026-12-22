# Assessment of the v0.1.2 emulator report

The PDF's summary counts do not match its detailed tables: chapter 5 lists eight BUG items, chapter 6 lists eleven GAP items and chapter 7 lists seventeen MIN items. This assessment uses those individual IDs. Comparisons with the real Cloud API are the report's claims, not an independent certification of upstream behavior.

## Confirmed bugs

| ID | Assessment and disposition |
|---|---|
| BUG-01 | Malformed or missing webhook URLs returned 500. Fixed: client error 400. |
| BUG-02 | Scenario assertions could match an old reply. Fixed in both runners by taking a snapshot before each send; standalone expect methods keep their existing history behavior and accept `since`. This does not correlate concurrent unrelated replies. |
| BUG-03 | Armed failure could not be cancelled through the SDKs. Fixed with cancel methods and `{ "cancel": true }`. |
| BUG-04 | A timed-out receiver can continue processing, so retries can duplicate side effects. This is inherent to timeout retries; attempt and sequence headers and documentation were added. Exactly-once delivery is not promised. |
| BUG-05 | Webhook registration was lost after restart. Fixed for SQLite; delivery history remains in memory, as documented. |
| BUG-06 | webjs inbound destination was the peer. Fixed to use the synthetic business address. |
| BUG-07 | Baileys readMessages emitted no update. Fixed locally in the adapter; inbound reads do not create engine status events or webhooks. |
| BUG-08 | Python scenario `fail: true` crashed. Fixed. |

## Compatibility gaps

| ID | Assessment and disposition |
|---|---|
| GAP-1 | Optional `messaging_product` is part of the existing permissive synthetic contract; strict upstream validation is a new capability, not a demonstrated contract violation. |
| GAP-2 | Full upstream text-length validation is not promised. Enforcing it would change existing accepted inputs. |
| GAP-3 | Template send validation is deliberately incomplete; not a confirmed regression. |
| GAP-4 | Template duplicate validation is not promised; adding upstream uniqueness rules requires an explicit compatibility contract. |
| GAP-5 | Invalid base64 was silently decoded. Fixed with validation. |
| GAP-6 | SDK delivery accessors were missing. Added in both SDKs. |
| GAP-7 | Webhook registration survives restart; see BUG-05. |
| GAP-8 | The 24-hour messaging window is not implemented; message-policy enforcement is explicitly out of scope. |
| GAP-9 | Automatic throughput limits are not implemented; manual failure injection remains available. |
| GAP-10 | Extra production endpoints are outside this limited synthetic API. |
| GAP-11 | Media URLs are retained as fixtures and are not fetched. Documented; unrestricted server-side URL fetching would change the local network boundary. |

## Minor findings

| ID | Assessment and disposition |
|---|---|
| MIN-1 | Missing template name on delete silently succeeded. Fixed to return 400. |
| MIN-2 | Missing upload MIME led to absent metadata. Fixed with `application/octet-stream`. |
| MIN-3 | Outbound button is an explicitly supported synthetic type, not a claim of upstream parity. |
| MIN-4 | Synthetic inbound types are deliberately permissive, not a complete upstream validator. |
| MIN-5 | Missing non-text type gave a misleading text error. Fixed while retaining the text default. |
| MIN-6 | Version segments are syntactic only, explicitly documented. |
| MIN-7 | Typing indicator was silently ignored. Fixed to reject it as unsupported. |
| MIN-8 | The 8 MiB request limit is now documented; it remains an intentional local limit. |
| MIN-9 | Unknown message returns 404, which is already a 4xx client error. |
| MIN-10 | Failed status now accepts optional custom error objects; the original canned default remains. |
| MIN-11 | webjs media MIME now selects image, video or audio; other types remain documents. |
| MIN-12 | Python HTTPError now includes API detail and preserves the response body. |
| MIN-13 | CLI supports `--url` before or after the scenario path. |
| MIN-14 | CLI help lists host and URL; missing option values produce an error. |
| MIN-15 | Reset intentionally retains the test clock and restarts the event sequence. This is documented to preserve existing deterministic scenarios. |
| MIN-16 | Error envelope is simplified and uses OAuthException; upstream error fidelity is not promised. Documented rather than inventing mappings. |
| MIN-17 | State and list responses are unbounded and unpaginated. Documented as a local-session limitation; changing the existing response shape would break existing SDKs. Optional pagination could be added compatibly in future. |
