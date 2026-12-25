# Batch A — Universal Core foundation

Batch A introduces strict identity, task, intent-proposal, rulebook, capability and approval contracts; explicit Core ports; identity lookup using HMAC digests; a universal task lifecycle; approval checks bound to the current plan; canonical WebCrypto plan hashing; expiring assurance checks; AES-256-GCM protected-payload primitives; idempotency leases; audit-chain verification; and D1 repositories for tasks, identities, approvals, idempotency and protected payloads.

## Integrity and security
- AI interpretation is not authorization and does not execute actions.
- Tasks start in RECEIVED and move only through the declared state graph.
- APPROVED → EXECUTING requires an unexpired approval matching the current plan hash.
- OUTCOME_UNKNOWN → FAILED_RETRYABLE requires reconciliation proving NOT_OCCURRED.
- Protected payload keys are injected, never stored in D1. AES-GCM associated data binds owner, payload ID and purpose.
- Identity lookup stores an HMAC digest and key ID, not the external subject.
- SQL triggers insert each transition event as part of the same statement as the task version update. Missing event metadata or a non-unit version increment aborts the update.
- Migration 0001 remains unchanged; Batch A schema is additive in 0002.

## Excluded from this batch
WhatsApp, AI providers, destination journeys, external adapters, uploads, malware scanning, proactive messaging, knowledge pipelines, dashboards and production configuration.

D1 repositories accept a Cloudflare D1 binding. Clock, IDs, HMAC and encryption keys are injected. No production binding or deployment is configured.
