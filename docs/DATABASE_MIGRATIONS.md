# Database and Migrations

- SQL migrations are numbered NNNN_description.sql and immutable after application.
- The new Core has no existing Cloudflare D1 database. Its first migration is therefore a clean foundation schema; no legacy database rebuild or old Zweepee database is involved.
- Migration 0001 creates identities, tasks, immutable task events, the exact allowed-transition table, protected payloads, approvals, idempotency records, assurance grants, and reconciliation records.
- npm run validate:migrations checks naming, duplicate sequence numbers, empty files, and destructive statements.
- npm run apply:migrations:local applies migrations to a local SQLite database only.
- The local runner records checksums and refuses changed applied migrations; it refuses production environments and checks foreign-key integrity.
- npm run test:d1 uses Wrangler's local D1 runtime only, applies repository migrations to an isolated local database, and exercises concurrent transitions, replay, illegal edges, rollback, approval proofs, and valid approval/execution.
- Wrangler configuration is local-test-only and uses a placeholder database ID. No remote D1 binding or deploy target is configured.
- The two existing Cloudflare databases belong to the abandoned project and remain untouched. Do not connect this Core to either one.
- Do not claim real Cloudflare D1 verification until the local Wrangler D1 tests have passed and a separate, explicitly authorized new Core D1 environment has been configured and verified.

## Batch B migration

- `0003_whatsapp_channel.sql` adds WhatsApp channel identities, conversations, inbound and outbound message records, media metadata only, and an append-only per-conversation audit chain.
- It does not modify migration 0001. The media table stores provider references and metadata only; it has no blob storage.
- Inbound deduplication tombstones are retained in the unique provider/message record; no timed deletion job is created.
- Outbound client message IDs are unique. Queue records and protected payload rows are inserted atomically before provider sends.
