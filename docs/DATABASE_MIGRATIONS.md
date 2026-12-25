# Database and Migrations

- SQL migrations are numbered NNNN_description.sql and immutable after application.
- Migration 0002 rebuilds the legacy task and event tables in one transaction, copying all rows before dropping the old constrained tables. It removes the legacy eight-value status check while retaining prior task and event records.
- npm run validate:migrations checks naming, duplicate sequence numbers, empty files, and destructive statements.
- npm run apply:migrations:local applies migrations to a local SQLite database only.
- The local runner records checksums and refuses changed applied migrations; it refuses production environments and checks foreign-key integrity.
- npm run test:d1 uses Wrangler's local D1 runtime only, applies repository migrations to an isolated local database, and exercises concurrent transitions, replay, illegal edges, rollback, approval proofs, and valid approval/execution.
- Wrangler configuration is local-test-only and uses a placeholder database ID. No remote D1 binding or deploy target is configured.
- Cloudflare production D1 remains untouched. Do not claim real Cloudflare D1 verification until the Cloudflare build runs npm ci && npm run check && npm run test:d1 and reports green.
