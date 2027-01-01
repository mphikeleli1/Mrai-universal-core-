# JOB-019 — synthetic candidate-authorised application lifecycle

## Purpose

Connect the private application package from JOB-018 to a candidate-controlled application lifecycle. This milestone defines and tests the candidate-specific WhatsApp approval phrase, expiry and number binding, plus pause, resume, withdrawal, queue cancellation and outcome evidence. It is synthetic-only and cannot send or submit anything.

## Candidate approval protocol (B decision, 1 January 2027)

For one specific application, the Core presents the vacancy and the exact current application package (CV, answers and cover letter). A candidate reply counts in the synthetic evaluator only when all of the following are true:

1. The simulated inbound reply comes from the exact candidate E.164 number bound to the request.
2. The reply text, after trimming surrounding whitespace, is exactly `approved`. `YES`, extra wording, ambiguous replies and replies from another number are rejected.
3. The reply is received after the request and strictly before its explicit expiry. At the exact expiry instant it is expired.
4. The request is still pending and the displayed package is byte-for-byte the current Core-rendered package.
5. The package belongs to the same candidate and application identity.

The request binds a fingerprint of the exact displayed package, application ID and candidate ID. A changed package requires a new request. A different application requires a separate request. The request expiry is explicit input; this helper does not select a live expiry duration. The simulated approval result carries the expiry forward and cannot be used after it.

This protocol is a product decision for the synthetic milestone. It does not prove that a real WhatsApp webhook is authenticated, that a number remains controlled by the candidate, or that a message was delivered or read. The runtime must not treat this test helper as a live authentication mechanism.

## Lifecycle

The pure in-memory lifecycle supports:

- Prepared → awaiting approval → approved for simulation only → queued for simulation only.
- Candidate pause and resume, restoring the prior state.
- Candidate withdrawal at any active stage, including after approval; withdrawal invalidates approval and cancels simulated queued work.
- Cancellation of queued simulated work.
- Outcome records for submitted, acknowledged, interview, rejected and other outcomes, each labelled `VERIFIED`, `CANDIDATE_REPORTED` or `SIMULATED`.
- Candidate ownership checks, immutable event history and action-ID idempotency. Reusing an action ID for different action content is rejected.

Outcome labels describe the evidence category supplied to the synthetic helper; they do not independently verify an employer or application portal.

## Final pre-submission evaluator

The evaluator rechecks vacancy evidence at the supplied operation time, requires a currently verified-open vacancy, checks candidate/application ownership, binds the approval to the exact current package, and checks the approval expiry. It can return only `READY_FOR_SIMULATED_HANDOFF_ONLY`. It always reports `liveSubmissionAllowed: false` and `executionPerformed: false`.

## Implementation and tests

- `src/core/jobs/application-lifecycle.js`: synthetic approval request, simulated reply evaluation, final pre-submission evaluator and immutable lifecycle reducer.
- `tests/jobs-application-lifecycle.test.js`: invented candidate, phone, vacancy and package fixtures only.
- No production persistence, database schema, migration, runtime registration, sender, portal executor or external navigation is added.

## Hard boundaries

No live WhatsApp messages, real candidate data, live vacancy fetching, portal interaction, uploads, application submission, employer features, production persistence, migrations, deployment, live flags, paid services or spending. The JOB-011 A0/A/B, plain-language message-layer and privacy/retention prerequisites remain mandatory before live Jobs use. A separate B approval is required before any live activation or submission mechanism is designed or enabled.
