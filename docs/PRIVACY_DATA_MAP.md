# Privacy data map (phase P1, updated for P2 and P4)

Status: checked against migrations 0001 to 0014, all read in full. Migrations 0012–0014 add Jobs-specific records; this branch's schema is still proposal-only and is not applied to production. `tests/privacy-data-map.test.js` fails if a migration creates a table that is missing from this file.

Classes:
- **Sealed content**: encrypted message text, replies or model output.
- **Linked**: no message text, but tied to a person by an internal user id or a provider message id.
- **System**: configuration or counters, no person.

"Erasable" was worked out by reading the triggers and foreign keys in the migrations. "No (trigger)" means a database trigger blocks the delete. "No (linked to locked rows)" means the row has no trigger of its own but other rows that are locked point to it, so the database refuses the delete. Erasure of a person (migration 0010) keeps these rows and removes the content, as described under Findings.

## Tables

| Table | Class | Holds | Erasable |
|---|---|---|---|
| `identities` | Linked | User id and a lookup hash of the phone number (with key id). No number or name. | No (linked to locked rows) |
| `core_tasks` | Linked | Task state, owner id, plan hash. No message text. | No (linked to locked rows) |
| `core_task_events` | Linked | One event per state change, type `TASK_<state>`. Payload is set by the caller; the intake handler stores only an interpretation id. | No (trigger) |
| `allowed_transitions` | System | Legal state changes. | n/a |
| `protected_payloads` | Sealed content | Encrypted payloads: message text, replies, model output, phone addresses. Has an `expires_at` column that nothing can act on. Migration 0010 adds `erased_at`. | Content only, by blanking through a recorded erasure request (migration 0010). The row is never deleted |
| `approvals` | Linked | Approval requests and decisions bound to a plan hash. Holds a hash of the summary, not the text. | Yes (no trigger found) |
| `idempotency_records` | Linked | Replay-protection keys and a link to a sealed response. | Yes (no trigger found) |
| `assurance_grants` | Linked | Assurance level grants with times. | Yes (no trigger found) |
| `reconciliation_records` | Linked | Outcome checks for uncertain actions, with a link to sealed evidence. | No (trigger) |
| `conversations` | Linked | One active conversation per user and channel. | No (linked to locked rows) |
| `channel_routes` | Linked | Links a user to a WhatsApp address. The address is sealed; a lookup hash is stored beside it. | Row yes. Erasure revokes it and its sealed address is blanked |
| `inbound_events` | Linked | Received events: provider message id, times, status, link to the sealed message. | No (linked to locked rows) |
| `outbound_messages` | Linked | Queued and sent replies: status, provider message id, link to the sealed reply. | No (linked to locked rows) |
| `outbound_attempts` | Linked | Send attempts and fixed-list results. | No (trigger) |
| `delivery_evidence` | Linked | Delivery status from the provider, with provider message id. | No (trigger) |
| `interpretation_jobs` | Linked | Job state and counters. | No (linked to locked rows) |
| `interpretation_attempts` | Linked | Model id, prompt hash, fixed-list outcome, reason code, timing. No text. | No (trigger) |
| `interpretations` | Sealed content | Kind and confidence in the clear; the result is a link to a sealed payload. | No (trigger) |
| `interpretation_handling` | Linked | Which reply kind was used (fixed list). | No (trigger) |
| `intake_abort` | System | Migration guard table. | n/a |
| `usage_policies` | System | Fair-use policy names. | No (trigger) |
| `usage_policy_versions` | System | Policy limits by date. | No (trigger) |
| `usage_policy_warnings` | System | Warning thresholds. | No (trigger) |
| `operation_weights` | System | Weight per operation type. | No (trigger) |
| `operation_cost_bounds` | System | Cost bounds per model role. | No (trigger) |
| `platform_limits` | System | Daily and monthly platform limits. | No (trigger) |
| `config_audit` | System | Hashes of configuration changes. | No (trigger) |
| `usage_periods` | Linked | Monthly usage per user. Counts only. | No (linked to locked rows) |
| `usage_reservations` | Linked | Usage holds per job. Counts and cost only. | No (linked to locked rows) |
| `usage_reservation_allocations` | Linked | Split of a hold across periods. | No (linked to locked rows) |
| `platform_cost_windows` | System | Platform cost totals per day and month. | Yes (no trigger found) |
| `usage_cost_reconciliations` | Linked | Cost corrections with an evidence note and actor. | No (trigger) |
| `usage_ledger` | Linked | Usage entries per user. Counts and cost only. Migration 0005 blocks deletion before 13 months and allows it after. | Only after 13 months |
| `usage_warnings_sent` | Linked | Which usage warnings were sent. | Yes (no trigger found) |
| `usage_abort` | System | Migration guard table. | n/a |
| `interpretation_runner_daily` | System | Daily counters with no user, job, phone or message identifiers (migration 0006). | n/a |
| `erasure_requests` | System | One row per erasure request: who, scope, when asked, when completed. No content. | No (trigger) |
| `erasure_grants` | System | One row per sealed payload cleared for erasure by a request. Must belong to the person who asked. No content. | No (trigger) |
| `erasure_log` | System | Content-free record that an erasure happened: person id, how many payloads, method, time. | No (trigger) |
| `erasure_confirmations` | Linked | One row per "delete my data" request made in WhatsApp: person id, status, wrong-try count, times, and a keyed hash of the one-time code (cleared once erasure is done). Never the code itself and no message text. | No (trigger) |
| `user_profile` | Linked | The saved display name, stored as plain text (not sealed), plus two flags. Up to 40 characters. | Yes (no trigger found) |\n| `jobs_consent_requests` | Linked | Candidate consent request state, purpose, approved notice version/hash, trusted inbound event references, timestamps and attempt count. No notice text or reply text. | No (trigger); retained as consent evidence |\n| `jobs_candidates` | Linked | Core owner-to-candidate binding, candidate state, consent status/version and timestamps. No CV or phone number. | No (trigger); retained as ownership/audit evidence |\n| `jobs_consent_attempts` | Linked | One row per distinct failed consent reply event, with request/owner/event references and timestamp. No reply text. | No (trigger); retained as non-content anti-replay evidence |\n| `jobs_protected_payloads` | Sealed content | Candidate-owned CV/interview/application payload ciphertext and wrapped per-payload DEK, with purpose and expiry metadata. | Content and wrapped DEK blanked through the shared Core erasure request |
| `jobs_cv_intakes` | Linked | Candidate/owner-bound intake status and activity timestamps only; no CV text. | No (trigger); erasure closes an active intake as `ABANDONED` and sets `ended_at`; deletes nothing |
| `jobs_payload_expiry_events` | Linked | Append-only expiry audit containing payload/candidate/owner identifiers, purpose and timestamps only; no CV text. | No (trigger); retained audit record for 12 months; erasure does not delete it |\n| `jobs_payload_erasure_grants` | System | Links a Jobs payload to an owner-matched Core erasure request. No content. | No (trigger) |

## Findings

- The display name in `user_profile` is the only personal text stored unsealed. It can be deleted, and erasure deletes it.
- Message text, replies, model output and WhatsApp addresses sit in `protected_payloads`. Candidate CV/interview content sits separately in `jobs_protected_payloads` using envelope encryption. Triggers block ordinary changes and deletes. `jobs_cv_intakes` contains activity evidence only and is closed as `ABANDONED` on erasure; `jobs_payload_expiry_events` contains identifiers and timestamps only and remains append-only. The shared `eraseSubject` operation in `src/infrastructure/d1/erasure-repository.js` grants and blanks both stores in one batch, including the Jobs wrapped DEK. It is only called by the scheduled privacy step, which is off unless the flag `PRIVACY_COMMANDS` is "on" (P4). Nothing can expire content on a schedule (P3), even though the table has an `expires_at` column.
- Candidate consent and candidate ownership rows are retained as non-content audit evidence. Most other tables cannot be deleted because they link to locked rows. Erasure therefore keeps the rows and removes the content: general and Jobs payloads are blanked (including wrapped DEKs), the identity and route are closed with an unmatchable number hash, the saved name is deleted, pending replies are cancelled and waiting approvals are superseded.
- Migrations 0004, 0006 and 0008 store fixed lists and numbers only. No free text.
- `usage_ledger` already has a database retention rule (13 months). It is the model for other tables.
- Migration 0007 rebuilds `interpretation_handling` and drops the old copy. Nothing is left behind.

## Logging rule

Every log line must be a fixed code, optionally with a fixed reason. It must never include message text, names, phone numbers or chat ids. `tests/log-no-personal-data.test.js` scans every file under `src/` and fails on a log call that names such a value. `INGRESS_NOT_ALLOWLISTED` logs a sender shape, not the number.

## Not done yet

- Task-event payloads are now restricted at both the Core task-service and D1 repository write boundaries by `taskEventPayloadContract`. The current contract accepts only an optional bounded opaque `interpretationId` or the fixed reason code `CLARIFICATION_EXPIRED`; free text and all other fields are rejected. Any future event metadata requires a separately reviewed explicit allowlist and tests.
- Erasure leaves open tasks as they are. They have no owner who can act on them, and closing them belongs to the task path.
- No retention periods are set. Those are decisions PR-1 to PR-8 in `docs/PRIVACY_RETENTION_FOUNDATION_PLAN.md`.
