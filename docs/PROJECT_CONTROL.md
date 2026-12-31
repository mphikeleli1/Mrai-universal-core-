# mrAI Project Control — Permanent Source of Truth

This repository is the durable project record. It must contain enough current, dated information for a new developer, reviewer or AI assistant to continue without relying on B's chat history or any one assistant.

## Read these first

1. `README.md` — plain-language product summary and project entry point.
2. `docs/WHAT_IS_MRAI.md` — fuller plain-language explanation of the product and phase-one jobs service.
3. `docs/GLOSSARY.md` — abbreviations and project terminology.
4. `docs/PROJECT_CONTROL.md` — this document; explains authority, records and continuation.
5. `docs/MRAI_REVISION_9_CONTINUITY_RECORD.md` — detailed Revision 9 continuity record, with its source limitation clearly stated.
6. `docs/MRAI_MASTER_ROADMAP_REFERENCE.md` — earlier consolidated reference; not a verbatim Revision 9.
7. `docs/ARCHITECTURE.md` and `docs/BUILD_SEQUENCE.md` — implementation architecture and build sequence.
8. `docs/DECISION_LOG.md` — decisions and their actual approval status.
9. `docs/DELIVERY_LOG.md` — work packages, reviews, test evidence and delivery state.

## Authority and approval rules

- B is the final decision-maker and owns product direction and approvals.
- Claude is the lead architect / independent senior reviewer when available.
- GPT/other assistants may execute explicitly approved work and provide independent review within the assigned role. No assistant can approve on B's behalf.
- A proposal, roadmap entry, review recommendation or passing test is not itself B's approval.
- Every work package needs a written scope and B's explicit start approval.
- Merge, migration, deployment, live flag/binding/trigger changes, production connections, live personal-data collection, WhatsApp messaging and spending each require their own separate, explicit approval where applicable.
- No merge without required independent review and exact-head test evidence. If a required reviewer is unavailable, record that fact; do not claim PASS or silently substitute another reviewer unless B explicitly waives the requirement.
- Bootstrap/testing stays on free tiers. If a free limit is reached, stop and wait. No paid upgrade or spend without B's separate approval.

## What must be recorded

Record all material project decisions and implementation events in GitHub, not only in chat:

1. Product vision, constitution and architecture changes.
2. Every decision, with options, rationale, owner, date, status and approval evidence.
3. Each work package: scope, dependencies, acceptance criteria, assigned executor and explicit start approval.
4. Independent review outcome and exact commit/PR reviewed.
5. Test/build evidence tied to exact commit SHA, including failures and unresolved checks.
6. Migration plans, approvals, execution evidence and resulting database state.
7. Merge and deployment approvals, exact commit/version, environment and outcome.
8. Live feature flag/binding/trigger changes, data collection or messaging approvals and evidence.
9. Risks, incidents, rollbacks, recovery actions and follow-up work.
10. Current status and the next dependency-ready step.

## Recordkeeping rules

- Use `docs/DECISION_LOG.md` for decisions and `docs/DELIVERY_LOG.md` for work/evidence.
- Logs are append-only in meaning. Do not rewrite history to make an earlier proposal look approved. Correct mistakes with a dated correction entry that points to the original.
- Every status must be explicit: PROPOSED, UNDER_REVIEW, APPROVED_BY_B, IN_PROGRESS, BLOCKED, PASSED, FAILED, MERGED, DEPLOYED or CLOSED, as appropriate.
- "Approved" must identify B's explicit approval and what exact action/scope it covers.
- "Passed" must identify the exact commit SHA, command/test suite and result. A screenshot or report should be linked or stored where possible.
- "Merged" and "deployed" must never be inferred from a PR being ready or a commit existing.
- Distinguish verified facts, reported facts, assumptions, proposals and unresolved questions.
- Date every status snapshot. Repository state changes; old snapshots are historical.
- Never put credentials, secrets, OTPs, personal records or sensitive user payloads in these records.

## How a new assistant or developer must continue

1. Read the documents listed above.
2. Inspect the actual repository head, open PRs, changed files, test status and deployment state. Do not assume the last recorded snapshot is current.
3. Identify the next dependency-ready item and prepare a bounded work package.
4. Record its design, dependencies, tests, acceptance criteria, risks and containment/rollback plan.
5. Wait for B's explicit start approval before changing implementation.
6. Preserve the one-AI-gate / one-deterministic-Core architecture and all privacy, consent, evidence and fail-closed rules.
7. Record review and exact-head test results before asking for merge approval.
8. Obtain separate B approvals for merge, migrations, deployment and any live action.
9. Update the logs and current status after each material event.
10. If information is missing, mark it unresolved and ask B. Never invent a decision, source text, test result or approval.

## Current document hierarchy

The Revision 9 continuity record captures the detailed proposal content received in the conversation. Its final portion was truncated at section 20, decision 12; the missing ending and sections 21–22 are explicitly unresolved. The earlier master roadmap reference is a separate consolidated working reference. Neither document by itself authorises implementation.

When B approves a later amendment, record it as a dated decision and update the relevant specification. Preserve the prior record for traceability.
