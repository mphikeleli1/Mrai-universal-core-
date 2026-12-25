# Batch A — Universal Core foundation

Batch A implements Core contracts, ports, identity, task lifecycle, approvals, idempotency, protected payloads, audit verification, and D1 persistence.

## Atomic lifecycle writes
- The caller supplies a deterministic transition ID.
- One D1 batch performs the guarded task update and inserts its immutable event only when that exact update is visible at the expected version, transition ID, and new head hash.
- D1 batch errors roll back the complete group. A unique event or transition collision cannot leave a task update behind.
- Both task-update and event-insert change counts must be one for success. Both zero means replay or stale/illegal transition; the repository checks the transition ID to distinguish replay. Mixed counts are an invariant failure.
- Approval decisions update the approval row only when task, owner identity, plan hash, nonce, pending status, expiry, expected version, and state match. The task transition and event are in the same D1 batch.
- APPROVED to EXECUTING additionally requires the same live approval, owner, nonce, and current plan hash.
- OUTCOME_UNKNOWN to FAILED_RETRYABLE requires a reconciliation record proving NOT_OCCURRED.
- Pausing an approval-waiting or approved task supersedes its approval. Resuming from PAUSED returns to READY_FOR_REVIEW and requires fresh approval.

## Security
- AI interpretation is not authorization and does not execute actions.
- Protected payload keys are injected and never stored in D1. AES-256-GCM associated data binds owner, payload ID, and purpose.
- Identity lookup stores an HMAC digest and key ID, not the external subject.
- UTC timestamps use the exact YYYY-MM-DDTHH:mm:ss.sssZ format.
- Migration transition edges are seeded from the same state table and tested for exact equality.

## Excluded from this batch
WhatsApp, AI providers, destination journeys, external adapters, uploads, malware scanning, proactive messaging, knowledge pipelines, dashboards, and production configuration.

No production binding, remote migration, merge, or deployment is included.
