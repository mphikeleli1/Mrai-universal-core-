# Jobs identity and protected-data design

**Status:** Technical proposal only — 1 January 2027. No migration or production data path is authorised by this document.

## 1. Trusted WhatsApp identity boundary

The shared ingress already:
1. Parses the provider event.
2. Derives the sender from the provider's `senderChatId` field and normalises the WhatsApp suffix.
3. Computes lookup digests using each configured HMAC key ID.
4. Requires a matching active `channel_routes` row joined to an active `identities` row.
5. Creates/loads the active conversation for that route owner.
6. seals and persists the inbound content and event.
7. returns the route's `ownerUserId` only after persistence succeeds.

The identity-context change in this branch adds an opaque, in-process context to step 7. It is issued only after a successful new inbound insert. A duplicate, unallowlisted, status-only or rate-limited event does not receive it. The Jobs owner guard accepts only that branded context, not a caller-supplied owner ID, phone number or AI proposal. The raw text needed for exact consent-phrase evaluation is held in a private ingress-owned WeakMap keyed by the context; it is not an enumerable context property and is not included by JSON serialisation. Only the consent evaluator can retrieve it through the trusted-context accessor. It must never be logged, persisted or copied into telemetry, errors or AI prompts.

**Important limitation:** the opaque context is a process-local trust marker, not durable authentication, not a candidate account, and not a substitute for provider webhook authentication. It is not persisted and cannot be recovered after a restart. Any future queue or background job must re-resolve the owner from a trusted persisted event/route under Core control; it must not serialise and trust an arbitrary context object.

## 2. Candidate account model — proposal

- Existing Core `ownerUserId` is the authenticated principal. Do not create a second identity namespace based on a phone number.
- A Jobs candidate profile receives a Core-generated opaque `candidateId` and has a unique, immutable binding to one active `ownerUserId`.
- A candidate may have at most one active Jobs profile per approved product policy. Any future multiple-profile support must be explicit and must not weaken owner checks.
- Candidate records carry `ownerUserId`, lifecycle status, created/updated timestamps and a version for optimistic concurrency.
- Every read, write, deletion, approval request, approval decision and lifecycle transition checks the trusted owner against the stored owner in the same Core-controlled operation.
- The AI interpreter may propose that a message relates to CV or job search. It cannot supply `candidateId`, `ownerUserId`, sender identity, consent, record key, application ID, approval target or execution decision.
- A new sender cannot claim an existing account by naming a phone number or ID. Enrolment requires a Core-owned explicit consent step and a verified channel route. Existing allowlist provisioning is not self-service enrolment.
- Number changes, lost-number recovery, duplicate accounts and route revocation need a separate verified recovery procedure. Until that exists, they require controlled operator handling and must fail closed.

## 3. Candidate enrolment and consent implementation boundary

This branch now contains a synthetic-testable Core enrolment flow and a D1 repository adapter. It requires an ingress-issued identity context plus a one-time consent-evidence object produced only after the exact injected notice text and exact consent phrase are checked. The repository enforces one candidate row per Core owner and stores the consent request reference, purpose, notice version, acceptance time and revocation state. Revocation changes the candidate to PAUSED and prevents the service from returning an active candidate.

The test suite creates the candidate table only in an isolated in-memory SQLite database. There is no production migration, no active runtime registration, no public self-enrolment path for unallowlisted senders and no approved production consent notice text. The injected notice text used in tests is synthetic and is not suitable for real candidates. Consent request state is process-local; expired pending entries are pruned during request creation and acceptance, but this does not make the state durable. A production implementation must persist request/nonce/expiry and consume it atomically before enabling enrolment. Consent evidence is consumed only after the candidate row is confirmed persisted; a failed write leaves evidence retryable, and a concurrent replay resolving to the same consent request returns idempotently. The exact consent phrase is matched case-insensitively to tolerate handset auto-capitalisation, while all other wording remains an exact match.

## 4. Proposed purpose-separated records

The following is a logical model, not an approved schema:

| Record | Owner binding | Content / controls |
|---|---|---|
| Candidate profile | unique Core owner | minimal profile status and timestamps |
| CV intake | owner + candidate | encrypted answers, section state, expiry |
| Confirmed CV | owner + candidate + revision | encrypted rendered CV and source-answer references |
| Application package | owner + candidate + application | encrypted exact package, immutable fingerprint |
| Approval request | owner + candidate + application | package fingerprint, expiry, nonce hash, status |
| Vacancy evidence | source + vacancy identity | source metadata and timestamps; no candidate personal data |
| Audit event | owner + event ID | metadata only; no CV or message body |

Candidate-owned records must not be keyed solely by phone number. Unique constraints and owner checks must be enforced at the database boundary as well as in Core code.

## 5. Mutable encrypted payload store — proposed Option B

The current `protected_payloads` store is immutable under migration triggers. The Revision 9 record identifies that as incompatible with reliable content erasure. Do not modify or bypass those triggers.

Proposed separate `encrypted_payloads` design:
- New payload IDs; no reinterpretation of old IDs.
- Owner ID, purpose, algorithm, key version, nonce, ciphertext, authentication tag, created/expiry timestamps, erased timestamp and version.
- A purpose allowlist and strict maximum plaintext size per record class.
- AES-256-GCM authenticated encryption with associated data binding at least owner ID, payload ID, purpose and schema version.
- Envelope encryption: generate a cryptographically random per-payload data-encryption key (DEK); encrypt content with the DEK; wrap the DEK using a versioned Worker-held key-encryption key (KEK). Store wrapped-DEK nonce/ciphertext/tag and KEK version separately from content ciphertext metadata.
- Never store plaintext DEKs or KEKs in D1, source, logs, telemetry, errors or AI prompts.
- Erasure must make the live payload undecryptable and blank all content and wrapped-DEK cryptographic fields in the mutable row, including when an earlier partial operation already set erasedAt. Repeated erasure must repair residual ciphertext rather than treating the timestamp alone as proof of completion. This is not a claim that historical backups are already erased.
- Key rotation must support multiple KEK versions, rewrapping, inventory of every live wrapped DEK, rollback/compromise procedure and retirement only after live rows and backups are accounted for.
- Backups need a defined expiry/purge process. A live-row erasure, key destruction and backup expiry are separate evidence events.

The existing AES-GCM sealer uses a configured 32-byte key directly for payload encryption. It binds owner/payload/purpose as AAD, which is useful, but it is not envelope encryption and does not by itself provide per-payload crypto-erasure. Do not describe it as doing so.

## 6. Migration and cutover gates

A later implementation plan must be split into individually approved migration steps and prove:
- New writer and reader paths are complete before cutover.
- Old and new payload references cannot be mixed or misinterpreted.
- All references, foreign keys, background jobs, retry paths, acknowledgements, interpretation readers, privacy commands and recovery tools are inventoried.
- Dual-read behavior is bounded, observable and removed after verified completion.
- Row counts, owner counts, purpose counts and deterministic checksums reconcile before and after copy.
- A rollback plan does not re-enable writes to an unsafe immutable or partially migrated store.
- Production migration, backup handling and deployment are separately approved by B.

No migration SQL is placed under the active migrations directory by this proposal. No live database is touched.

## 7. Consent, retention and deletion

- A valid WhatsApp route proves control of a channel identity under the provider and Core's verification model; it does not itself prove informed consent for CV processing.
- Consent must be explicit, purpose-specific, revocable and recorded without retaining unnecessary message content.
- Candidate can pause or withdraw a journey. Withdrawal blocks pending work and approvals immediately.
- Retention periods in the existing Jobs test-store document are test-only and must not be treated as production legal policy.
- The system must separately account for inbound message content, CV answers, confirmed CVs, application packages, approval evidence, vacancy evidence, audit metadata and backups.
- Do not claim deletion is complete until all applicable live references and backup obligations have been verified.
- B owns legal choices and counsel engagement. Technical design and synthetic testing can proceed, but legal release gates are not deemed satisfied.

## 8. Required adversarial tests before live use

- Unallowlisted sender cannot create a candidate or receive a trusted identity context.
- Duplicate provider event cannot create a second context or duplicate candidate action.
- Revoked route, closed identity and inactive route fail closed.
- Candidate A cannot read, update, delete, approve or withdraw Candidate B's records.
- Caller-supplied phone, owner ID, candidate ID, AI proposal and serialized identity context never establish authority.
- Background jobs re-resolve owner from persisted Core-owned event/task data.
- Concurrent enrolment cannot create duplicate active candidate profiles.
- Number-change and recovery cannot silently rebind an existing profile.
- Erasure prevents reads and pending work, while backup expiry is separately evidenced.
- KEK rotation, missing key, wrong owner, wrong purpose, altered ciphertext and erased payload all fail closed.

## 9. Synthetic protected-payload lifecycle implementation

The technical branch now adds `src/core/jobs/protected-payload-lifecycle.js`, a Core-owned service that composes the trusted ingress identity context, existing owner-access evaluator, candidate/consent repository, envelope sealer and an injected payload repository. It supports only the three explicit CV/interview purposes in its allowlist. The service derives owner identity exclusively from the opaque ingress context; caller-supplied owner or candidate IDs are rejected. Each lookup is scoped by payload ID, owner ID and purpose, and the stored candidate ID must match the current owner-bound candidate profile.

The service enforces per-purpose plaintext byte ceilings and fixed expiry deadlines measured from creation (30 days for in-progress CV answers, 365 days for a confirmed private CV draft, and 90 days for interview-practice answers). Expiry is checked before opening a payload; an expired read attempts to replace cryptographic fields with an erased tombstone. The service does not expose a retention-extension operation. These are conservative technical defaults for synthetic testing, not approved legal retention policy and not a substitute for the separate retention decisions in section 7.

Reads and key rewraps require an active candidate and active consent. A trusted owner may still erase their own payload after consent is paused or revoked; this is necessary so revocation does not prevent deletion. Erasure blanks the content nonce/ciphertext/tag and wrapped-DEK nonce/ciphertext/tag while retaining minimal tombstone metadata. Key rewrap requires the caller to provide the exact expected current key ID and only changes the wrapped DEK; the payload ciphertext remains unchanged. The service does not log payload plaintext or put it into audit metadata.

The new `tests/helpers/jobs-encrypted-payload-repository.js` is an isolated in-memory SQLite adapter used only by `tests/jobs-protected-payload-lifecycle.test.js`. It stores sealed records and expiry metadata, and all reads/updates are owner- and purpose-scoped. It is not a production D1 adapter. The test suite covers cross-owner access, spoofed owner fields, expiry, revocation, repeat erasure, key rewrap, authenticated metadata tampering and plaintext absence from the SQLite row.

## 10. Explicit non-deliverables and release boundary

This implementation does not add a production `encrypted_payloads` schema, migration, D1 repository, database transaction strategy, backup purge, durable consent request/nonce storage, key inventory/retirement process, live Jobs runtime registration, public sender enrolment route, vacancy fetching, live approval messaging or application handoff. It does not prove that historical backups are erased. The in-memory adapter is a test fixture only; the lifecycle service is not registered in the live runtime. No production data path is enabled. Production use still requires a separately designed and approved schema/transaction boundary, migration, backup and recovery evidence, operational key management, legal retention decisions, CI, independent Perplexity review and B's separate approvals for migration/deployment/live activation.
