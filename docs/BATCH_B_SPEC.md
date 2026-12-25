# Batch B — WhatsApp Communication, Conversations, and Deduplication

**Status:** Frozen specification; implementation in progress. Validation and acceptance checks are not yet complete.  
**Base branch:** `batch-a-claude-exact`  
**Batch branch:** `stage-b-whatsapp-channel`  
**Merge gate:** Batch B must not be merged until Batch A has been formally accepted and merged. Batch A and Batch B must merge in that order. No merge or deployment without separate explicit approval.

## 1. Purpose and boundary

Connect WhatsApp communication to the Batch A foundation. Batch B covers inbound communication, canonical message normalization, deduplication, channel identity, conversations, protected-payload references, outbound messaging, and a Core stub.

There is **no AI interpretation, rule-book resolution, capability execution, destination logic, or external business adapter** in this batch. The Core stub only returns whether an inbound event attaches to an existing task or creates a new task. The AI gate replaces this stub in Batch C.

## 2. Contracts

Create:
- `src/core/contracts/inbound-event.js`
- `src/core/contracts/outbound-message.js`
- `src/core/contracts/channel-identity.js`

Channel identity links a user to a WhatsApp number in E.164 format. A WhatsApp number establishes channel control (Assurance Level 1), not legal identity.

Inbound events record provider, provider message ID, channel identity, conversation, canonical message type, protected payload reference where applicable, received/normalized timestamps, and deduplication status.

Outbound messages record conversation, optional task, message type, protected payload reference, client-generated idempotency key, provider message ID, status, send time, and reconciliation metadata.

## 3. Inbound webhook and durable acknowledgement

- Validate the provider webhook token/signature before processing.
- Reject invalid signatures, malformed payloads, and missing required fields; do not process them.
- Normalize supported provider events into canonical inbound events.
- Persist the inbound event in D1 with status `received` and its protected payload reference (text payloads must not be stored in plaintext D1 fields).
- Return HTTP 200 only after the durable D1 write succeeds.
- Process durable `received` events after persistence. Acknowledgement must never precede the durable write.
- Queue-based processing is a future upgrade; Batch B uses durable D1 write before acknowledgement.

## 4. Deduplication

- Enforce a database-level unique constraint on `(provider, provider_message_id)`.
- A duplicate must not invoke Core, send another reply, or create another audit event.
- Retain compact deduplication tombstones. Do not delete them on a fixed timer that can reopen a replay window.
- Any configurable retention must enforce a minimum safe window exceeding the provider's documented retry window with margin. Prefer retaining compact tombstones indefinitely unless a safe deletion policy is established.
- Test duplicate delivery after a process/server restart.

## 5. Conversations and channel identity

- One open conversation per user per channel, until closed by the user or expiry.
- On first inbound from a new channel identity, create/link the user and channel identity and create a conversation, then attach the inbound event.
- Subsequent inbound messages attach to the user's open conversation.
- Conversation status: `open`, `paused`, or `closed`; track `current_task_id` when applicable.
- The Core stub decides whether the inbound event attaches to an existing task or creates a new task. Batch B does not implement the decision logic.

## 6. Message normalization

Support canonical types: text, voice, photo, document, link, button reply, and list reply.

- Text: normalize whitespace, strip provider mentions as appropriate, and enforce a configurable length cap.
- Link: extract and normalize the URL; never fetch it.
- Button/list replies: map provider IDs to canonical choices.
- Unknown types: fail closed, record `unsupported_message_type`, and return a generic response.
- No AI interpretation or media transcription/OCR/analysis.

## 7. Media policy — no fetch, no storage

**The malware scanner is not available until Batch F. Therefore Batch B must not download, fetch, quarantine, or store inbound media files.**

For voice, photo, and document messages:
- Accept the inbound notification and metadata only.
- Record provider media reference, MIME type, size, and filename when present.
- Set `media_status = 'refused_pending_scanner'`.
- Do not download or fetch the media URL.
- Do not store the file, create a quarantine bucket, expose a media read path, transcribe, OCR, analyze, or forward it.
- Reply: “I see you sent a file. File handling is not enabled yet. Please describe what you need in text for now.”
- The provider media reference is subject to the provider's own retention window.
- Move the media fetcher and trusted media ingestion to Batch F, alongside the shared malware scanner. Scanning must occur before storage or processing, and failure to scan must fail closed.

## 8. Outbound messaging and reliability

Support text, buttons (maximum 3), lists (maximum 10 total rows), files only when trusted media handling is enabled in a later batch, and approved templates when required by the WhatsApp service window.

- Validate and format messages before sending; convert supported Markdown to WhatsApp formatting and enforce provider limits.
- Write the outbound row to D1 as `queued` before calling the provider.
- Use a client-generated `client_message_id` as a unique idempotency key.
- Record provider message ID and change status to `sent` only after provider confirmation is durably recorded.
- On ambiguous timeout/error, set `outcome_unknown`; do not blindly retry.
- Reconcile uncertain outcomes before any retry. Never send twice for the same `client_message_id`.
- Track `reconciliation_attempts` and `reconciled_at`; update delivery/read/failure status when provider callbacks support it.

## 9. Database

Add `migrations/0003_whatsapp_channel.sql`. Do not modify migrations 0001 or 0002.

Create:
- `channel_identities`
- `channel_conversations`
- `channel_inbound_events`
- `channel_outbound_messages`
- `channel_media` (metadata and provider reference only; no media bytes)

Required uniqueness:
- `channel_inbound_events(provider, provider_message_id)`
- `channel_identities(channel, external_id)`
- `channel_outbound_messages(client_message_id)`

Add conversation/time indexes for inbound and outbound history. Use guarded writes, verify affected-row counts, and preserve foreign-key integrity.

## 10. Files

New files:
- Contracts: `src/core/contracts/inbound-event.js`, `src/core/contracts/outbound-message.js`, `src/core/contracts/channel-identity.js`
- Channel: `src/core/channel/channel-service.js`, `message-normalizer.js`, `inbound-dedup.js`, `outbound-service.js`, `format-adapter.js`
- WhatsApp infrastructure: `src/infrastructure/whatsapp/green-api-client.js`, `webhook-handler.js`, `message-repository.js`
- Database: `migrations/0003_whatsapp_channel.sql`
- Tests: `tests/channel-inbound.test.js`, `tests/channel-outbound.test.js`, `tests/inbound-dedup.test.js`, `tests/channel-identity.test.js`, `tests/d1/whatsapp-channel.test.js`

Do **not** create a media fetcher in Batch B.

Update:
- `docs/ARCHITECTURE.md`
- `docs/BUILD_SEQUENCE.md`
- `docs/DATABASE_MIGRATIONS.md`

Keep ES-module JavaScript. No framework change and no TypeScript migration.

## 11. Explicit exclusions

No AI interpretation (Batch C), rule-book loading (Batch E), capability execution, external adapters, trusted media ingestion or malware scanner (Batch F), Vault UI, proactive messaging, knowledge/memory pipelines, dashboard, or microservices.

## 12. Acceptance checks

1. **Durable real WhatsApp round trip:** a real text message is signature-validated, persisted in D1 as `received` before HTTP 200, processed once, and receives a placeholder reply. The outbound record is `queued` before provider send and durably updated to `sent` after confirmation.
2. **Deduplication across restart:** deliver the same provider message ID twice with a server restart between deliveries. The second delivery causes no second Core call, reply, or audit event; the tombstone remains.
3. **Media refusal:** send voice, photo, and PDF messages. Only metadata/provider references are recorded; no media fetch or storage occurs. The honest placeholder reply is returned. No transcription, OCR, analysis, quarantine, or Core media access.
4. **Outbound idempotency and reconciliation:** simulate provider timeout; row becomes `outcome_unknown`. Reconciliation determines the outcome. Reusing the same client idempotency key cannot send a duplicate.
5. **Real local D1 validation:** use Wrangler `getPlatformProxy` against local D1. Verify migration, dedup uniqueness, outbound idempotency uniqueness, foreign keys, guarded updates/version checks, and that media bytes are never stored or exposed to Core.

## 13. Validation and completion

Run and provide actual output for:
- `npm test`
- `npm run validate:migrations`
- `npm run test:d1`

Deliver one reviewable Batch B pull request. Do not merge Batch B before Batch A is formally accepted and merged. Do not merge or deploy either batch without separate explicit approval.
