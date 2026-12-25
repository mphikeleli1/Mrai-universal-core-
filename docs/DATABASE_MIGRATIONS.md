# Database and Migrations

- SQL migrations are numbered `NNNN_description.sql` and are immutable after application.
- `npm run validate:migrations` checks naming, duplicate sequence numbers, empty files, and obvious destructive statements.
- `npm run apply:migrations:local` applies pending migrations to a local SQLite database at `.local/mrai.sqlite`.
- The local runner stores SHA-256 checksums and application timestamps in `mrai_schema_migrations`, refuses changed applied migrations, runs each migration transactionally, and checks foreign-key integrity.
- The local runner refuses to run when `APP_ENV=production` or `NODE_ENV=production`.
- `npm run test:d1` provisions an isolated Wrangler D1 database in local mode, applies the repository migrations, and tests database-enforced task/event atomicity and approval ownership/uniqueness through `getPlatformProxy`. Its temporary configuration and state are created under `.local` and removed after the test. It does not use remote bindings.
- Production D1 configuration and D1 migration application are intentionally not connected in Stage 1. They require a separate reviewed configuration and explicit authorization.
