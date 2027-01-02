# Security Baseline

## Repository and secrets
- Never commit credentials, access tokens, private keys, session cookies, or production data.
- Local environment files, runtime variable files, generated databases, logs, and build output are excluded by `.gitignore`.
- `.env.example` contains names and safe placeholders only. Real secrets must be injected by the runtime secret manager.
- Rotate any credential that is accidentally exposed; removing it from a later commit is not sufficient.

## Runtime defaults
- Production must explicitly declare `APP_ENV=production`.
- A production `NODE_ENV` cannot be paired with a non-production `APP_ENV`.
- Validate all untrusted input at system boundaries and enforce bounded input sizes.
- Task-event payloads are metadata-only. The current write contract accepts only an optional bounded opaque `interpretationId` or the fixed reason code `CLARIFICATION_EXPIRED`; free text and all other fields are rejected. Future fields require an explicit reviewed allowlist and tests.
- Missing configuration, failed validation, or unavailable safeguards must stop the operation without side effects.

## Data and files
- Do not log credentials, authentication material, private user content, or sensitive file contents.
- File upload processing must not begin until malware scanning succeeds. Reject infected files and fail closed when scanning is unavailable.
- Malware scanning is not document authenticity verification.
- Vault access controls apply at private data access boundaries; routine everyday actions must not be burdened with Vault PIN prompts.

## Database safety
- Applied migrations are immutable and checksum-verified.
- Migration application is transactional and checks foreign-key integrity.
- Local migration tooling refuses production environments. Production D1 is deliberately not configured in this stage.
