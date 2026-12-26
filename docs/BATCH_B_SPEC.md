# Batch B — WhatsApp Channel: Reliable Message In and Out

**Status:** Active implementation specification, superseding the frozen `stage-b-whatsapp-channel` draft.  
**Base:** `main` at merge commit `780715f003dd71f4aa9ae88252521ff339e87765`.  
**Implementation branch:** `batch-b-green-api-channel`.  
**Test provider:** Green API only.  
**Launch provider:** Official Meta WhatsApp Cloud API, in a later adapter batch.  
**Review/merge/deploy:** No merge or deployment without separate explicit approval.

The old `stage-b-whatsapp-channel` branch is unreviewed and frozen. Do not cherry-pick it wholesale. The original `Zweepee-` repository is reference material only; do not copy its legacy processing flow or architecture.

## 1. Outcome and boundary

An inbound message from an allowlisted WhatsApp number reaches the Worker, is authenticated, replay-protected and de-duplicated, linked to an identity and conversation, sealed, and durably recorded. An outbound reply is durably queued, sent through Green API, and its delivery evidence recorded.

There is **no AI, task creation, task interpretation, rule-book resolution, capability execution, approval action, media download, or file processing** in Batch B. The Worker only routes health and WhatsApp webhook requests and runs the outbox sweeper.

## 2. Provider decision and port

- Build only the Green API adapter in this batch.
- Keep `ChannelPort` provider-neutral with exactly these methods:
  - `verifyRequest(request)`
  - `parseInbound(body)` — returns supported inbound-message and delivery-status events.
  - `send(outboundMessage)` — returns exactly one of `accepted`, `rejected`, or `unknown`.
- The adapter lives under `src/infrastructure/channel/green-api.js`.
- Meta Cloud API is a later, separate adapter batch. Do not implement Meta here.
- Green API is unofficial. Use only B's own test number and low message volume during a separately approved live test.
- Configuration is injected. Secret names may appear in code/docs; secret values must never appear in the repository, logs, test fixtures, or error messages:
  - `GREEN_API_WEBHOOK_TOKEN`
  - `MRAI_HMAC_KEYS`
  - `MRAI_SEAL_KEYS`
  - `GREEN_API_INSTANCE_ID`
  - `GREEN_API_API_TOKEN`

Plain variables:
- `MRAI_ACTIVE_HMAC_KEY_ID`
- `MRAI_ACTIVE_SEAL_KEY_ID`
- `GREEN_API_BASE_URL`
- `CHANNEL_TEST_ACK`

## 3. Architecture and files

The pure rule remains: **nothing in `src/core/` performs I/O**. The architecture boundary test must enforce this.

- `src/core/contracts/`: closed schemas for `inbound-event.js`, `outbound-message.js`, and `delivery-evidence.js`. They reject unknown fields.
- `src/core/channel/`: pure normalization, deduplication policy, outbox state machine, and ingress orchestration. All effects go through injected ports.
- `ChannelPort`: the three methods specified above.
- `src/infrastructure/channel/green-api.js`: Green API adapter.
- `src/infrastructure/d1/`: new channel repositories.
- `src/worker.js`: composition root. `fetch` routes `GET /health` and `POST /webhook/whatsapp`; `scheduled` runs the sweeper.
- No Queues and no new infrastructure in this batch.
- Drain the outbox immediately after durable ingress using `ctx.waitUntil`, and also through a scheduled sweeper. A crash after persistence must not lose the queued message.
- Preserve Batch A architecture and migration conventions. Migration `0001` is immutable.

## 4. Migration `0002_channel_ingress.sql`

Add a forward-only migration. It creates:

- `conversations`
- `channel_routes`: identity link, sealed delivery address reference, and HMAC lookup hash; never plaintext phone numbers.
- `inbound_events`: provider, provider event identity/type, owning identity and conversation, payload reference, timestamps and processing state. Enforce message uniqueness on `(channel, provider_message_id)`; status-event deduplication must also be enforced on `(channel, provider_message_id, status)`.
- `outbound_messages`: outbox state, lease expiry, fencing token, attempt count, idempotency key, conversation and protected-payload references.
- `outbound_attempts`: append-only record for each send attempt and its outcome.
- `delivery_evidence`: append-only evidence, matched to the exact outbound message and owning conversation.

Every content field is a reference into `protected_payloads`. No channel table stores plaintext message text, phone numbers, delivery addresses, or message bodies. Keep foreign keys and indexes. Use guarded writes and verify affected-row counts.

## 5. Green API webhook security and replay defence

Green API webhooks do not carry an HMAC signature. They carry the configured `webhookUrlToken` in the HTTP `Authorization` header as the full value `Bearer <token>`.

- `verifyRequest` compares the complete Authorization header to the expected complete Bearer value in constant time.
- Missing, malformed, weak/unconfigured, or incorrect credentials fail closed: return HTTP 401 and write nothing.
- The token is a runtime secret; only its name appears in the repository. `GREEN_API_BASE_URL` must use HTTPS and contain no credentials, IP literal, or localhost hostname.
- Enforce a 256 KiB request-body cap with a streaming read before JSON parsing; the `Content-Length` header is only an early rejection hint, never the sole enforcement.
- Reject malformed JSON and invalid event shapes without writes.
- Green API's shared token is weaker than a request signature. Mandatory replay protections:
  - Deduplicate incoming messages by `idMessage`.
  - Deduplicate outgoing status events by (`idMessage`, status).
  - Reject events whose provider `timestamp` is more than approximately 25 hours old.
- An IP allowlist for Green API's published source IPs may be an additional defence only. It must not replace token authentication and replay protection.
- Never log request bodies, message text, phone numbers, Authorization headers, tokens, instance IDs, API tokens, or credential-bearing URLs. Log reason codes and opaque internal IDs only.

## 6. Event handling and durable ingress

Use `typeWebhook` to distinguish event types.

- Process `incomingMessageReceived` and `outgoingMessageStatus`.
- Any other Green API event type receives HTTP 200 and is ignored without processing.
- For an allowlisted sender, ingress order is: authenticate; cap/read/parse body; validate event type and timestamp; normalize; verify allowlist; insert the deduplicated durable event; resolve the identity using an HMAC lookup; ensure the conversation; seal content; persist the protected payload reference and event state.
- HTTP 200 is returned only after the durable inbound event and required references have committed. If persistence fails, return HTTP 500 so Green API retries. Dedupe makes retries safe.
- A bad Bearer token returns 401. Malformed JSON, malformed/unrecognised event bodies, and unsupported webhook event types return 200 with no writes. Oversized bodies return 413 with no writes.
- Sending a reply is never performed inline in the webhook request. Trigger outbox draining only after durable persistence, using `ctx.waitUntil`.
- Unknown senders receive HTTP 200 with no processing and no reply; do not reveal whether an identity exists.
- Duplicate messages create no second event and no second outbox row.
- A status callback that arrives before its corresponding outbound row/evidence can be matched is retained as unmatched evidence and reconciled later. Never guess a match by chat ID or timestamp.
- Identity lookup uses HMAC; delivery addresses are sealed. An operator provisions an allowlisted number using `scripts/provision-test-route.js`. Set `MRAI_TEST_CHAT_ID`, optionally `MRAI_TEST_USER_ID`, and the local cryptographic environment variables, then redirect the script output to a local SQL file. The script inserts the active identity, the sealed `whatsapp-route-address` payload, and the active `channel_routes` row only. It must not create an `assurance_grants` row: baseline channel access is represented by the active identity and active route. Persist only the HMAC lookup and sealed address, never the plaintext number.

## 7. Outbox and delivery reliability

States: `PENDING` → `SENDING` (claimed by lease and fencing token using guarded updates) → `SENT_ACCEPTED`, `FAILED_FINAL`, or `UNKNOWN`.

- Persist the outbox row before attempting provider send.
- Use a unique idempotency key internally. Do not assume Green API provides idempotent sends.
- Claim leases last 60 seconds. The scheduled sweeper runs every two minutes (`*/2 * * * *`), marks expired `SENDING` rows `UNKNOWN`, drains at most 10 pending messages, and recovers at most 10 unacknowledged inbound events per run.
- Record every attempt in `outbound_attempts`.
- Green API `send` maps a clear provider acceptance to `accepted`, a definitive rejection to `rejected`, and ambiguous outcomes/timeouts to `unknown`.
- A timeout or ambiguous network failure becomes `UNKNOWN`. **UNKNOWN is never automatically resent.**
- Because a timed-out send may not return Green API's `idMessage`, a later callback cannot be safely correlated. Leave it for human review; do not guess using chat ID or timestamp.
- The sweeper reconciles only through an authoritative provider status lookup where one exists. Otherwise it flags the row for human review.
- Two workers attempting to claim the same message must produce exactly one provider send. Lease expiry alone must not permit a second send after an ambiguous send; fencing and state checks must preserve the UNKNOWN rule.
- Delivery receipts update evidence for exactly the matching outbound message and only within its owning conversation.
- Add `delivery_class` to `OutboundMessage`, with only `session` and `template`. The Green API adapter rejects `template`. This keeps the contract ready for Meta's later 24-hour session/template distinction without implementing Meta here.

## 8. Allowlist and payload privacy

- Only allowlisted WhatsApp numbers are processed.
- Compare numbers using keyed HMAC lookup values; do not persist plaintext numbers.
- All message text, location content, and other sensitive content are sealed using the existing protected-payload mechanism before persistence.
- Do not log plaintext or include it in error messages.
- Runtime keys are supplied through `MRAI_HMAC_KEYS` and `MRAI_SEAL_KEYS`, each a JSON object mapping key IDs to base64url-encoded 32-byte keys. Key IDs must match `^[a-z0-9][a-z0-9-]{2,31}# Batch B — WhatsApp Channel: Reliable Message In and Out

**Status:** Active implementation specification, superseding the frozen `stage-b-whatsapp-channel` draft.  
**Base:** `main` at merge commit `780715f003dd71f4aa9ae88252521ff339e87765`.  
**Implementation branch:** `batch-b-green-api-channel`.  
**Test provider:** Green API only.  
**Launch provider:** Official Meta WhatsApp Cloud API, in a later adapter batch.  
**Review/merge/deploy:** No merge or deployment without separate explicit approval.

The old `stage-b-whatsapp-channel` branch is unreviewed and frozen. Do not cherry-pick it wholesale. The original `Zweepee-` repository is reference material only; do not copy its legacy processing flow or architecture.

## 1. Outcome and boundary

An inbound message from an allowlisted WhatsApp number reaches the Worker, is authenticated, replay-protected and de-duplicated, linked to an identity and conversation, sealed, and durably recorded. An outbound reply is durably queued, sent through Green API, and its delivery evidence recorded.

There is **no AI, task creation, task interpretation, rule-book resolution, capability execution, approval action, media download, or file processing** in Batch B. The Worker only routes health and WhatsApp webhook requests and runs the outbox sweeper.

## 2. Provider decision and port

- Build only the Green API adapter in this batch.
- Keep `ChannelPort` provider-neutral with exactly these methods:
  - `verifyRequest(request)`
  - `parseInbound(body)` — returns supported inbound-message and delivery-status events.
  - `send(outboundMessage)` — returns exactly one of `accepted`, `rejected`, or `unknown`.
- The adapter lives under `src/infrastructure/channel/green-api.js`.
- Meta Cloud API is a later, separate adapter batch. Do not implement Meta here.
- Green API is unofficial. Use only B's own test number and low message volume during a separately approved live test.
- Configuration is injected. Secret names may appear in code/docs; secret values must never appear in the repository, logs, test fixtures, or error messages:
  - `GREEN_API_WEBHOOK_TOKEN`
  - `MRAI_HMAC_KEYS`
  - `MRAI_SEAL_KEYS`
  - `GREEN_API_INSTANCE_ID`
  - `GREEN_API_API_TOKEN`

Plain variables:
- `MRAI_ACTIVE_HMAC_KEY_ID`
- `MRAI_ACTIVE_SEAL_KEY_ID`
- `GREEN_API_BASE_URL`
- `CHANNEL_TEST_ACK`

## 3. Architecture and files

The pure rule remains: **nothing in `src/core/` performs I/O**. The architecture boundary test must enforce this.

- `src/core/contracts/`: closed schemas for `inbound-event.js`, `outbound-message.js`, and `delivery-evidence.js`. They reject unknown fields.
- `src/core/channel/`: pure normalization, deduplication policy, outbox state machine, and ingress orchestration. All effects go through injected ports.
- `ChannelPort`: the three methods specified above.
- `src/infrastructure/channel/green-api.js`: Green API adapter.
- `src/infrastructure/d1/`: new channel repositories.
- `src/worker.js`: composition root. `fetch` routes `GET /health` and `POST /webhook/whatsapp`; `scheduled` runs the sweeper.
- No Queues and no new infrastructure in this batch.
- Drain the outbox immediately after durable ingress using `ctx.waitUntil`, and also through a scheduled sweeper. A crash after persistence must not lose the queued message.
- Preserve Batch A architecture and migration conventions. Migration `0001` is immutable.

## 4. Migration `0002_channel_ingress.sql`

Add a forward-only migration. It creates:

- `conversations`
- `channel_routes`: identity link, sealed delivery address reference, and HMAC lookup hash; never plaintext phone numbers.
- `inbound_events`: provider, provider event identity/type, owning identity and conversation, payload reference, timestamps and processing state. Enforce message uniqueness on `(channel, provider_message_id)`; status-event deduplication must also be enforced on `(channel, provider_message_id, status)`.
- `outbound_messages`: outbox state, lease expiry, fencing token, attempt count, idempotency key, conversation and protected-payload references.
- `outbound_attempts`: append-only record for each send attempt and its outcome.
- `delivery_evidence`: append-only evidence, matched to the exact outbound message and owning conversation.

Every content field is a reference into `protected_payloads`. No channel table stores plaintext message text, phone numbers, delivery addresses, or message bodies. Keep foreign keys and indexes. Use guarded writes and verify affected-row counts.

## 5. Green API webhook security and replay defence

Green API webhooks do not carry an HMAC signature. They carry the configured `webhookUrlToken` in the HTTP `Authorization` header as the full value `Bearer <token>`.

- `verifyRequest` compares the complete Authorization header to the expected complete Bearer value in constant time.
- Missing, malformed, weak/unconfigured, or incorrect credentials fail closed: return HTTP 401 and write nothing.
- The token is a runtime secret; only its name appears in the repository. `GREEN_API_BASE_URL` must use HTTPS and contain no credentials, IP literal, or localhost hostname.
- Enforce a 256 KiB request-body cap with a streaming read before JSON parsing; the `Content-Length` header is only an early rejection hint, never the sole enforcement.
- Reject malformed JSON and invalid event shapes without writes.
- Green API's shared token is weaker than a request signature. Mandatory replay protections:
  - Deduplicate incoming messages by `idMessage`.
  - Deduplicate outgoing status events by (`idMessage`, status).
  - Reject events whose provider `timestamp` is more than approximately 25 hours old.
- An IP allowlist for Green API's published source IPs may be an additional defence only. It must not replace token authentication and replay protection.
- Never log request bodies, message text, phone numbers, Authorization headers, tokens, instance IDs, API tokens, or credential-bearing URLs. Log reason codes and opaque internal IDs only.

## 6. Event handling and durable ingress

Use `typeWebhook` to distinguish event types.

- Process `incomingMessageReceived` and `outgoingMessageStatus`.
- Any other Green API event type receives HTTP 200 and is ignored without processing.
- For an allowlisted sender, ingress order is: authenticate; cap/read/parse body; validate event type and timestamp; normalize; verify allowlist; insert the deduplicated durable event; resolve the identity using an HMAC lookup; ensure the conversation; seal content; persist the protected payload reference and event state.
- HTTP 200 is returned only after the durable inbound event and required references have committed. If persistence fails, return HTTP 500 so Green API retries. Dedupe makes retries safe.
- A bad Bearer token returns 401. Malformed JSON, malformed/unrecognised event bodies, and unsupported webhook event types return 200 with no writes. Oversized bodies return 413 with no writes.
- Sending a reply is never performed inline in the webhook request. Trigger outbox draining only after durable persistence, using `ctx.waitUntil`.
- Unknown senders receive HTTP 200 with no processing and no reply; do not reveal whether an identity exists.
- Duplicate messages create no second event and no second outbox row.
- A status callback that arrives before its corresponding outbound row/evidence can be matched is retained as unmatched evidence and reconciled later. Never guess a match by chat ID or timestamp.
- Identity lookup uses HMAC; delivery addresses are sealed. An operator provisions an allowlisted number using `scripts/provision-test-route.js`. Set `MRAI_TEST_CHAT_ID`, optionally `MRAI_TEST_USER_ID`, and the local cryptographic environment variables, then redirect the script output to a local SQL file. The script inserts the active identity, the sealed `whatsapp-route-address` payload, and the active `channel_routes` row only. It must not create an `assurance_grants` row: baseline channel access is represented by the active identity and active route. Persist only the HMAC lookup and sealed address, never the plaintext number.

## 7. Outbox and delivery reliability

States: `PENDING` → `SENDING` (claimed by lease and fencing token using guarded updates) → `SENT_ACCEPTED`, `FAILED_FINAL`, or `UNKNOWN`.

- Persist the outbox row before attempting provider send.
- Use a unique idempotency key internally. Do not assume Green API provides idempotent sends.
- Claim leases last 60 seconds. The scheduled sweeper runs every two minutes (`*/2 * * * *`), marks expired `SENDING` rows `UNKNOWN`, drains at most 10 pending messages, and recovers at most 10 unacknowledged inbound events per run.
- Record every attempt in `outbound_attempts`.
- Green API `send` maps a clear provider acceptance to `accepted`, a definitive rejection to `rejected`, and ambiguous outcomes/timeouts to `unknown`.
- A timeout or ambiguous network failure becomes `UNKNOWN`. **UNKNOWN is never automatically resent.**
- Because a timed-out send may not return Green API's `idMessage`, a later callback cannot be safely correlated. Leave it for human review; do not guess using chat ID or timestamp.
- The sweeper reconciles only through an authoritative provider status lookup where one exists. Otherwise it flags the row for human review.
- Two workers attempting to claim the same message must produce exactly one provider send. Lease expiry alone must not permit a second send after an ambiguous send; fencing and state checks must preserve the UNKNOWN rule.
- Delivery receipts update evidence for exactly the matching outbound message and only within its owning conversation.
- Add `delivery_class` to `OutboundMessage`, with only `session` and `template`. The Green API adapter rejects `template`. This keeps the contract ready for Meta's later 24-hour session/template distinction without implementing Meta here.

## 8. Allowlist and payload privacy

- Only allowlisted WhatsApp numbers are processed.
- Compare numbers using keyed HMAC lookup values; do not persist plaintext numbers.
- All message text, location content, and other sensitive content are sealed using the existing protected-payload mechanism before persistence.
- Do not log plaintext or include it in error messages.
.
- Active IDs are selected by `MRAI_ACTIVE_HMAC_KEY_ID` and `MRAI_ACTIVE_SEAL_KEY_ID`. Both active IDs must exist in their respective maps. Old keys remain available for decrypt and lookup during rotation. Ingress computes sender hashes for every configured HMAC key ID, with a maximum of three.
- `scripts/provision-test-route.js` seals `{"v":1,"chatId":"<digits>@c.us"}` with purpose `whatsapp-route-address`. Outbound delivery loads the active route for the message owner, checks the payload owner and purpose, opens it, and validates `^\\d{8,15}@c\\.us# Batch B — WhatsApp Channel: Reliable Message In and Out

**Status:** Active implementation specification, superseding the frozen `stage-b-whatsapp-channel` draft.  
**Base:** `main` at merge commit `780715f003dd71f4aa9ae88252521ff339e87765`.  
**Implementation branch:** `batch-b-green-api-channel`.  
**Test provider:** Green API only.  
**Launch provider:** Official Meta WhatsApp Cloud API, in a later adapter batch.  
**Review/merge/deploy:** No merge or deployment without separate explicit approval.

The old `stage-b-whatsapp-channel` branch is unreviewed and frozen. Do not cherry-pick it wholesale. The original `Zweepee-` repository is reference material only; do not copy its legacy processing flow or architecture.

## 1. Outcome and boundary

An inbound message from an allowlisted WhatsApp number reaches the Worker, is authenticated, replay-protected and de-duplicated, linked to an identity and conversation, sealed, and durably recorded. An outbound reply is durably queued, sent through Green API, and its delivery evidence recorded.

There is **no AI, task creation, task interpretation, rule-book resolution, capability execution, approval action, media download, or file processing** in Batch B. The Worker only routes health and WhatsApp webhook requests and runs the outbox sweeper.

## 2. Provider decision and port

- Build only the Green API adapter in this batch.
- Keep `ChannelPort` provider-neutral with exactly these methods:
  - `verifyRequest(request)`
  - `parseInbound(body)` — returns supported inbound-message and delivery-status events.
  - `send(outboundMessage)` — returns exactly one of `accepted`, `rejected`, or `unknown`.
- The adapter lives under `src/infrastructure/channel/green-api.js`.
- Meta Cloud API is a later, separate adapter batch. Do not implement Meta here.
- Green API is unofficial. Use only B's own test number and low message volume during a separately approved live test.
- Configuration is injected. Secret names may appear in code/docs; secret values must never appear in the repository, logs, test fixtures, or error messages:
  - `GREEN_API_WEBHOOK_TOKEN`
  - `MRAI_HMAC_KEYS`
  - `MRAI_SEAL_KEYS`
  - `GREEN_API_INSTANCE_ID`
  - `GREEN_API_API_TOKEN`

Plain variables:
- `MRAI_ACTIVE_HMAC_KEY_ID`
- `MRAI_ACTIVE_SEAL_KEY_ID`
- `GREEN_API_BASE_URL`
- `CHANNEL_TEST_ACK`

## 3. Architecture and files

The pure rule remains: **nothing in `src/core/` performs I/O**. The architecture boundary test must enforce this.

- `src/core/contracts/`: closed schemas for `inbound-event.js`, `outbound-message.js`, and `delivery-evidence.js`. They reject unknown fields.
- `src/core/channel/`: pure normalization, deduplication policy, outbox state machine, and ingress orchestration. All effects go through injected ports.
- `ChannelPort`: the three methods specified above.
- `src/infrastructure/channel/green-api.js`: Green API adapter.
- `src/infrastructure/d1/`: new channel repositories.
- `src/worker.js`: composition root. `fetch` routes `GET /health` and `POST /webhook/whatsapp`; `scheduled` runs the sweeper.
- No Queues and no new infrastructure in this batch.
- Drain the outbox immediately after durable ingress using `ctx.waitUntil`, and also through a scheduled sweeper. A crash after persistence must not lose the queued message.
- Preserve Batch A architecture and migration conventions. Migration `0001` is immutable.

## 4. Migration `0002_channel_ingress.sql`

Add a forward-only migration. It creates:

- `conversations`
- `channel_routes`: identity link, sealed delivery address reference, and HMAC lookup hash; never plaintext phone numbers.
- `inbound_events`: provider, provider event identity/type, owning identity and conversation, payload reference, timestamps and processing state. Enforce message uniqueness on `(channel, provider_message_id)`; status-event deduplication must also be enforced on `(channel, provider_message_id, status)`.
- `outbound_messages`: outbox state, lease expiry, fencing token, attempt count, idempotency key, conversation and protected-payload references.
- `outbound_attempts`: append-only record for each send attempt and its outcome.
- `delivery_evidence`: append-only evidence, matched to the exact outbound message and owning conversation.

Every content field is a reference into `protected_payloads`. No channel table stores plaintext message text, phone numbers, delivery addresses, or message bodies. Keep foreign keys and indexes. Use guarded writes and verify affected-row counts.

## 5. Green API webhook security and replay defence

Green API webhooks do not carry an HMAC signature. They carry the configured `webhookUrlToken` in the HTTP `Authorization` header as the full value `Bearer <token>`.

- `verifyRequest` compares the complete Authorization header to the expected complete Bearer value in constant time.
- Missing, malformed, weak/unconfigured, or incorrect credentials fail closed: return HTTP 401 and write nothing.
- The token is a runtime secret; only its name appears in the repository. `GREEN_API_BASE_URL` must use HTTPS and contain no credentials, IP literal, or localhost hostname.
- Enforce a 256 KiB request-body cap with a streaming read before JSON parsing; the `Content-Length` header is only an early rejection hint, never the sole enforcement.
- Reject malformed JSON and invalid event shapes without writes.
- Green API's shared token is weaker than a request signature. Mandatory replay protections:
  - Deduplicate incoming messages by `idMessage`.
  - Deduplicate outgoing status events by (`idMessage`, status).
  - Reject events whose provider `timestamp` is more than approximately 25 hours old.
- An IP allowlist for Green API's published source IPs may be an additional defence only. It must not replace token authentication and replay protection.
- Never log request bodies, message text, phone numbers, Authorization headers, tokens, instance IDs, API tokens, or credential-bearing URLs. Log reason codes and opaque internal IDs only.

## 6. Event handling and durable ingress

Use `typeWebhook` to distinguish event types.

- Process `incomingMessageReceived` and `outgoingMessageStatus`.
- Any other Green API event type receives HTTP 200 and is ignored without processing.
- For an allowlisted sender, ingress order is: authenticate; cap/read/parse body; validate event type and timestamp; normalize; verify allowlist; insert the deduplicated durable event; resolve the identity using an HMAC lookup; ensure the conversation; seal content; persist the protected payload reference and event state.
- HTTP 200 is returned only after the durable inbound event and required references have committed. If persistence fails, return HTTP 500 so Green API retries. Dedupe makes retries safe.
- A bad Bearer token returns 401. Malformed JSON, malformed/unrecognised event bodies, and unsupported webhook event types return 200 with no writes. Oversized bodies return 413 with no writes.
- Sending a reply is never performed inline in the webhook request. Trigger outbox draining only after durable persistence, using `ctx.waitUntil`.
- Unknown senders receive HTTP 200 with no processing and no reply; do not reveal whether an identity exists.
- Duplicate messages create no second event and no second outbox row.
- A status callback that arrives before its corresponding outbound row/evidence can be matched is retained as unmatched evidence and reconciled later. Never guess a match by chat ID or timestamp.
- Identity lookup uses HMAC; delivery addresses are sealed. An operator provisions an allowlisted number using `scripts/provision-test-route.js`. Set `MRAI_TEST_CHAT_ID`, optionally `MRAI_TEST_USER_ID`, and the local cryptographic environment variables, then redirect the script output to a local SQL file. The script inserts the active identity, the sealed `whatsapp-route-address` payload, and the active `channel_routes` row only. It must not create an `assurance_grants` row: baseline channel access is represented by the active identity and active route. Persist only the HMAC lookup and sealed address, never the plaintext number.

## 7. Outbox and delivery reliability

States: `PENDING` → `SENDING` (claimed by lease and fencing token using guarded updates) → `SENT_ACCEPTED`, `FAILED_FINAL`, or `UNKNOWN`.

- Persist the outbox row before attempting provider send.
- Use a unique idempotency key internally. Do not assume Green API provides idempotent sends.
- Claim leases last 60 seconds. The scheduled sweeper runs every two minutes (`*/2 * * * *`), marks expired `SENDING` rows `UNKNOWN`, drains at most 10 pending messages, and recovers at most 10 unacknowledged inbound events per run.
- Record every attempt in `outbound_attempts`.
- Green API `send` maps a clear provider acceptance to `accepted`, a definitive rejection to `rejected`, and ambiguous outcomes/timeouts to `unknown`.
- A timeout or ambiguous network failure becomes `UNKNOWN`. **UNKNOWN is never automatically resent.**
- Because a timed-out send may not return Green API's `idMessage`, a later callback cannot be safely correlated. Leave it for human review; do not guess using chat ID or timestamp.
- The sweeper reconciles only through an authoritative provider status lookup where one exists. Otherwise it flags the row for human review.
- Two workers attempting to claim the same message must produce exactly one provider send. Lease expiry alone must not permit a second send after an ambiguous send; fencing and state checks must preserve the UNKNOWN rule.
- Delivery receipts update evidence for exactly the matching outbound message and only within its owning conversation.
- Add `delivery_class` to `OutboundMessage`, with only `session` and `template`. The Green API adapter rejects `template`. This keeps the contract ready for Meta's later 24-hour session/template distinction without implementing Meta here.

## 8. Allowlist and payload privacy

- Only allowlisted WhatsApp numbers are processed.
- Compare numbers using keyed HMAC lookup values; do not persist plaintext numbers.
- All message text, location content, and other sensitive content are sealed using the existing protected-payload mechanism before persistence.
- Do not log plaintext or include it in error messages.
. The address is used only inside the provider send call and is never logged or persisted in plaintext.

## 9. Sender rate cap

Apply a soft flood guard after resolving the active route and conversation, before sealing or inserting the inbound message. Use the injected clock and one indexed D1 read:

```sql
SELECT COUNT(*) FROM inbound_events
WHERE conversation_id = ? AND provider_event_type = 'incomingMessageReceived'
  AND received_at > ?
```

The lower bound is the current injected-clock time minus 60 seconds. At 30 or more persisted inbound messages, return `rate_limited` (HTTP 200), write nothing, enqueue no reply, and log only `RATE_LIMITED`. The limit is approximately 30 per minute; concurrent requests may overshoot slightly. The persisted-row count is globally consistent through D1 and requires no write for dropped messages.

## 10. Temporary acknowledgement and unsupported content

- `CHANNEL_TEST_ACK` is exactly `on` or `off`; default is `off`, and any other value behaves as `off`. When off, the Worker sends no replies.
- When on, text and location messages enqueue: “✅ mrAI test mode: I received your message. Nothing has been started or changed.” Unsupported media enqueues: “That kind of message isn't supported yet. Nothing has been started or changed.”
- Acknowledgement enqueue stores the protected payload and outbox row in one D1 `batch()`, using idempotency key `ack:<inbound_event_id>`. After ingress the Worker calls `ctx.waitUntil(drain(5))`.
- The sweeper finds `RECEIVED_PENDING_INTERPRETATION` inbound events without an acknowledgement row and enqueues them using the same idempotency key, recovering a crash after persistence but before enqueue.
- The acknowledgement flag is a test harness, not routing or interpretation. It must be removed or disabled when the AI gate arrives.
- Text and location events are sealed and recorded.
- Media, voice and links: store metadata only; do not download, fetch, store, scan, transcribe, OCR, analyze, or forward content because the malware scanner is not yet available. Reply with a fixed “not supported yet” message. Do not retain provider download URLs as content.
- No media fetcher or file processing path is added.

## 11. Acceptance tests

### A. Ingress security
- Correct Bearer header accepted; missing, wrong scheme, wrong token, and missing configured secret rejected with 401 and zero writes.
- Oversized bodies return 413 with no writes; malformed/unrecognised bodies return 200 with no writes.
- Non-allowlisted sender receives 200 with no processing or reply.
- The 31st inbound message within 60 seconds is dropped with HTTP 200, no inbound row and no outbox row; a message after the 60-second window is accepted.
- Duplicate message event creates no second inbound event or outbox row.
- Duplicate status event is deduplicated.
- Stale events older than the approximately 25-hour replay window are rejected.
- Out-of-order status evidence is held and later matched only to its exact outbound message.

### B. Outbox reliability
- Crash after durable persistence and before acknowledgement enqueue is recovered by the scheduled sweeper; outbox rows remain durable before provider send.
- Timeout becomes `UNKNOWN` and is never resent.
- Two concurrent workers claiming one message produce exactly one send.
- Definitive rejection becomes `FAILED_FINAL`.
- Receipts can update only their exact outbound message and owning conversation.
- No guessed correlation for timed-out sends without provider message IDs.

### C. Privacy and architecture
- A database scan after test execution finds no plaintext message text, phone number, or delivery address in channel tables.
- Payloads are stored only as protected-payload references.
- No secrets or credential-bearing URLs are logged.
- The legacy-database guard and Core I/O boundary test still pass.
- Migration `0001` is unchanged; migration `0002` is forward-only.

### D. Integration
- One real `worker.fetch` webhook-path test using a fake Green API adapter and local D1 binding covers authenticated ingress, durable persistence, outbox creation, simulated send, and delivery receipt.
- CI runs on pull requests as well as the existing push/manual trigger.
- All tests use local D1/fakes. No live provider, secret, remote database, or production resource is touched by CI.

## 12. Explicit exclusions

No AI gate, task creation, task interpretation, approvals through WhatsApp buttons, rule-book resolution, capability execution, media/file handling, malware scanner, Queues, admin pages, multiple providers, Meta adapter, remote database creation, secret configuration, webhook registration, live test, merge, or deployment.

## 13. Separate live-test gate

The Batch B pull request delivers tested code only. These are separate actions requiring B's explicit approval each time:

1. Create a brand-new remote database; show its name and ID to B before any access or migration.
2. Configure secrets.
3. Point the Green API webhook at the Worker.
4. Send the first live message from B's own test number.

The legacy databases are permanently off limits. No remote database command or deployment is permitted as part of Batch B implementation.

## 14. Validation and delivery

Provide actual command output for:

- `npm test`
- `npm run validate:migrations`
- `npm run test:d1`

Deliver one reviewable pull request from `batch-b-green-api-channel` to `main`. Do not merge or deploy without separate explicit approval. The frozen `stage-b-whatsapp-channel` branch remains untouched.
