# Privacy data map (phase P1)

Status: checked against migrations 0001 to 0009, all read in full. Documentation only. `tests/privacy-data-map.test.js` fails if a migration creates a table that is missing from this file.

Classes:
- **Sealed content**: encrypted message text, replies or model output.
- **Linked**: no message text, but tied to a person by an internal user id or a provider message id.
- **System**: configuration or counters, no person.

"Erasable" was worked out by reading the triggers and foreign keys in the migrations. No delete was run. "No (trigger)" means a database trigger blocks the delete. "No (linked to locked rows)" means the row has no trigger of its own but other rows that are locked point to it, so the database refuses the delete.

## Tables

| Table | Class | Holds | Erasable |
|---|---|---|---|
| `identities` | Linked | User id and a lookup hash of the phone number (with key id). No number or name. | No (linked to locked rows) |
| `core_tasks` | Linked | Task state, owner id, plan hash. No message text. | No (linked to locked rows) |
| `core_task_events` | Linked | One event per state change, type `TASK_<state>`. Payload is set by the caller; the intake handler stores only an interpretation id. | No (trigger) |
| `allowed_transitions` | System | Legal state changes. | n/a |
| `protected_payloads` | Sealed content | Encrypted payloads: message text, replies, model output, phone addresses. Has an `expires_at` column that nothing can act on. | No (trigger) |
| `approvals` | Linked | Approval requests and decisions bound to a plan hash. Holds a hash of the summary, not the text. | Yes (no trigger found) |
| `idempotency_records` | Linked | Replay-protection keys and a link to a sealed response. | Yes (no trigger found) |
| `assurance_grants` | Linked | Assurance level grants with times. | Yes (no trigger found) |
| `reconciliation_records` | Linked | Outcome checks for uncertain actions, with a link to sealed evidence. | No (trigger) |
| `conversations` | Linked | One active conversation per user and channel. | No (linked to locked rows) |
| `channel_routes` | Linked | Links a user to a WhatsApp address. The address is sealed; a lookup hash is stored beside it. | Row yes; the sealed address stays |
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
| `user_profile` | Linked | The saved display name, stored as plain text (not sealed), plus two flags. Up to 40 characters. | Yes (no trigger found) |

## Findings

- The display name in `user_profile` is the only personal text stored unsealed. It can be deleted.
- All message text, replies, model output and WhatsApp addresses sit in `protected_payloads`, and a trigger blocks deleting or changing any of it. Nothing can expire it, even though the table has an `expires_at` column.
- Most other tables cannot be deleted because they link to locked rows. Erasing one person therefore needs a designed method (phase P2), not a delete statement.
- Migrations 0004, 0006 and 0008 store fixed lists and numbers only. No free text.
- `usage_ledger` already has a database retention rule (13 months). It is the model for other tables.
- Migration 0007 rebuilds `interpretation_handling` and drops the old copy. Nothing is left behind.

## Logging rule

Every log line must be a fixed code, optionally with a fixed reason. It must never include message text, names, phone numbers or chat ids. `tests/log-no-personal-data.test.js` scans every file under `src/` and fails on a log call that names such a value. The log lines read so far (worker, outbox, intake handler) are fixed codes. `INGRESS_NOT_ALLOWLISTED` logs a sender shape, not the number.

## Not done in P1

- Event payloads are not restricted by code yet. The rule that they hold only ids and fixed codes is enforced in P2.
- No retention periods are set. Those are decisions PR-1 to PR-8 in `docs/PRIVACY_RETENTION_FOUNDATION_PLAN.md`.
