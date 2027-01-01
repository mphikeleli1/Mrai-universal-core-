# Jobs — Real-Candidate Release Readiness

**Status:** Engineering readiness record, 1 January 2027. This document records observed repository facts and the work required to reach a controlled real-candidate pilot. It does not authorise production migrations, real candidate data, live Jobs activation, external submissions, deployment or spending.

## Release target

A real South African jobseeker can use the existing WhatsApp channel to create and control a private CV, receive current and legitimate vacancy leads, review deterministic matches, prepare an exact application package, approve that package from their bound WhatsApp number, and receive accurate progress updates.

The general WhatsApp channel already operates. That does not mean the Jobs destination is registered or safe for real candidate use.

## Current repository facts

1. `src/infrastructure/channel/runtime.js` constructs the shared ingress, interpretation, usage, intake and privacy services. It does not import or register the Jobs CV, matching, vacancy, application-preparation or application-lifecycle modules.
2. The capability catalogue still marks `cv_and_applications` as `intake_only`. Its user-facing text says document creation and submission are not available.
3. `src/core/channel/ingress-orchestrator.js` derives the sender number from the provider event, HMAC-looks it up against an active channel route, requires an active identity through the D1 route repository, and assigns the route's `ownerUserId` to the inbound event. This branch additionally returns a process-local opaque identity context after successful persistence; Jobs owner checks require that context. Raw message text is held outside the context in a private WeakMap, is never returned by an exported accessor, and is checked only through a narrow consent-phrase predicate. It does not provide a self-service candidate enrolment or number-change verification flow.
4. Inbound message content is sealed and persisted by the existing ingress path. The repository's Revision 9 record documents the mismatch between immutable `protected_payloads` rows and deletion expectations. The existing privacy command path is flag-gated and depends on migrations 0010 and 0011; it is not proof that every Jobs data class has a complete live retention/deletion lifecycle.
5. The JOB-019 application approval helper is explicitly synthetic: it labels its channel `SIMULATED_WHATSAPP_ONLY`, never sends a live approval request and always returns `liveSubmissionAllowed: false`.
6. Vacancy source registry and manual lead-intake work do not constitute a live vacancy fetcher or proof that a vacancy is currently open. A source's presence in a registry does not establish permission to automate access.
7. JOB-018/019 and the current end-to-end journey work were developed under synthetic-only scope. Their tests do not authorise live candidate records or execution.

## Corrections recorded in PR #114

- Payload erasure always blanks content and wrapped-key fields, even when an erasure timestamp was already written by a partial operation.
- Inbound message text is not an enumerable or serialisable identity-context property; the trusted ingress keeps it in a private WeakMap for consent evaluation only.
- Consent evidence is consumed after persistence is confirmed. Failed writes remain retryable; concurrent replay for the same persisted consent request is idempotent.
- Consent phrase matching ignores letter case only; wording remains exact.
- Expired process-local pending requests are pruned during request creation and acceptance. This is housekeeping, not durable storage.
- Already-consumed consent evidence is rejected when no matching persisted candidate exists; an existing matching candidate remains an idempotent replay.
- Enrolment status is based on the repository's creation result, not which concurrent caller first consumes the in-memory evidence.
- Consent phrase matching folds ASCII a–z only; Unicode lookalike characters are not normalised into accepted letters.
- Consent request creation, expiry calculation, cleanup and acceptance evaluation use the injected trusted Core clock; callers cannot supply request or evaluation timestamps.

## Release blockers — must be demonstrated, not assumed

### A. Candidate identity and account control

- Define a Core-owned candidate enrolment process for a first-time sender. The sender must not be able to claim an existing `ownerUserId` or another candidate's profile.
- Bind the verified WhatsApp sender identity to exactly one candidate account and enforce uniqueness, ownership and active status at every read/write boundary.
- Define secure number-change, lost-number, account recovery, duplicate enrolment, route revocation and support escalation behaviour.
- Treat provider webhook authentication, sender-number normalisation, route ownership and candidate consent as separate controls. A route lookup alone is not consent to process a CV.
- Test spoofed sender, unregistered sender, inactive identity, revoked route, concurrent enrolment, number collision and cross-candidate access.

### B. Private candidate data lifecycle

- Resolve the Revision 9 inbound-retention mismatch before collecting real CV content. Do not promise deletion while immutable payload references or backups retain content.
- B must approve the storage/key design and migrations individually. Counsel-dependent legal choices remain for B to handle; technical inventory, threat modelling and synthetic tests can proceed without waiting for counsel.
- Specify purpose-separated storage for inbound messages, CV answers, confirmed CVs, application packages, vacancy evidence, approvals and audit metadata.
- Demonstrate encryption at rest, key versioning/rotation, secret binding, access boundaries, retention expiry, deletion, backup expiry and recovery behaviour.
- Ensure logs, telemetry, errors and AI prompts do not leak CV content or unnecessary personal data.
- Keep special-category information and children's data outside the pilot unless their separate approved handling gates are satisfied.

### C. Candidate control and application approval

- Connect JOB-019 to an authenticated Core-owned interaction. The sender number used for approval must come from the trusted ingress route, never from AI output or user-supplied text.
- Persist an immutable application-specific approval request bound to candidate, application, exact package fingerprint, expiry and one-time nonce/idempotency key.
- Recheck ownership, vacancy state and exact package immediately before any handoff.
- Separate approval to prepare, approval to submit, and any external portal authentication. No generic YES and no approval inferred from ordinary conversation.
- Initially prefer a guided handoff where the candidate personally completes authentication and submission. No portal credentials, OTPs or passwords may pass through mrAI.
- Record truthful states: prepared, handed off, candidate-reported submitted, officially acknowledged and officially confirmed. Never infer an official outcome.

### D. Vacancy integrity and sourcing

- Build source-specific permitted access adapters only where terms or written permission allow them.
- Keep manual-only sources manual. Unknown or blocked sources fail closed.
- Establish source provenance, canonical identity, duplicate handling, employer legitimacy checks, closing-date handling and the agreed freshness/recheck policy.
- Do not show an unverified lead as currently open. Recheck before preparation and again before any submission handoff.

### E. Runtime, reliability and release

- Register Jobs only through the existing capability catalogue, AI interpretation gate and deterministic Core. No parallel Jobs engine or AI execution path.
- Add Core-owned plain-language messages and outbox checks for every candidate journey transition.
- Enforce UsageGate, bounded retries, idempotency, cancellation, pause/withdrawal, expiry, audit and recovery.
- Run unit, integration, isolated D1, concurrency, security and end-to-end tests with synthetic fixtures.
- Verify production migration status and backup/recovery evidence before any live data use.
- Keep Jobs disabled until all release evidence is reviewed. Deployment, migration application, flags and real-candidate pilot activation each require B's separate approval.

## Build sequence from here

1. Complete a read-only data-flow and identity-boundary inventory, including every table, writer, reader, log path, outbox path, backup and deletion path used by inbound WhatsApp and Jobs.
2. Produce the technical threat model and explicit candidate-enrolment/identity contract; add synthetic adversarial tests for ownership and sender binding.
3. Prepare the encrypted mutable payload/key design and migration plan as a proposal only. Do not select an unapproved legal retention model or apply migrations.
4. Implement and test the approved storage/erasure design after B's explicit design and migration approvals.
5. Implement Core-owned candidate enrolment and consent, then private CV intake and candidate controls.
6. Integrate verified vacancy access, deterministic matching, exact-package preparation and the candidate-specific approval/handoff lifecycle.
7. Complete full isolated integration and release evidence. Only then request separate approval for production migrations, deployment and a limited real-candidate pilot.

## Non-negotiable boundaries

- No employer-side Jobs features in phase one.
- No real candidate data in synthetic/test stores.
- No production database writes, migrations, deployment, flag changes or live Jobs activation without B's separate explicit approval.
- No application is sent without candidate-specific approval of the exact package.
- No fees to candidates, paid priority or guaranteed placement.
- No copied code or plumbing from the previous repository.
- B remains responsible for legal decisions and counsel engagement. Technical work that does not require those decisions should continue.
