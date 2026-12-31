# mrAI Delivery, Review and Evidence Log

This log records actual work and proof. It is not a plan or an approval. Add a new dated entry for every material work package, review, test, migration, merge, deployment or live action. Preserve failed and superseded entries.

## Current recorded snapshot

**Snapshot date:** 31 December 2026  
**Current documentation head before this update:** `425b7bd60d15d0d248aab835d5276f512dc1a034`  
**Implementation baseline:** `0bdcbec3d87f977403ad6b454c163e56f2c73ed9`  
**Important:** This is a recorded snapshot. Check GitHub for current truth before acting.

### Merged implementation work recorded in Git

- PR #61 usage settlement/recovery/outbox safety: merged; merge commit `d843d781324df409e64e5c6728a445b014bce3d2`.
- PR #64 G1 descriptor/rule-book contracts: merged; commit `3f7b2a7e948bd6701807d1262c69bf218776e523`.
- PR #65 G2 rule-book runtime/freshness gate: merged; commit `18a712f5b55b287aef9b9ea27a3ad3ac94bc8e05`; evaluator registry reported empty.
- PR #67 start interpretation immediately after an inbound message is stored: merged; commit `d71d77b421` (short SHA from history).
- PR #68 repeating typing indicator while a reply is prepared: merged; included in implementation baseline `0bdcbec3d87f977403ad6b454c163e56f2c73ed9`.
- PR #59 read-only WhatsApp pipeline timing diagnostics: merged; commit `7a24a49776` (short SHA from history).
- PR #60 read-only scheduled-sweep telemetry: merged; commit `5b8356af2d`; deployment to an isolated test Worker was reported but not independently verified.
- The user reports that messaging, speed and typing work is deployed and working. The repository history confirms the relevant changes are merged; the exact live Worker version and independent production verification are not recorded here. Do not infer deployment from merge status alone.
- G1/G2 foundations are merged. The recorded G2 state had an empty production evaluator registry and no active destination rule book.
- G3 guided intake remains specified, not complete; G4/G5 are outlined; G6–G10 remain future work. NSFAS N1–N4 are not recorded as implemented.
- CI results for merged PRs were reported but not independently verified in the recorded environment.

## Documentation continuity update — 31 December 2026

This documentation-only update addresses the new-developer handover gaps:
- Added a plain-language product explanation to the top of the README and a standalone `docs/WHAT_IS_MRAI.md`.
- Added `docs/GLOSSARY.md` for abbreviations and project terminology. Uncertain formal expansions are explicitly not guessed.
- Replaced the stale status claim that no deployment is configured with a dated, evidence-qualified status distinguishing merged implementation work from user-reported live deployment.
- Recorded phase-one candidate-first/free jobs constraints and plain-language/skills-description requirements in the decision log, without representing missing source wording as independently recovered.
- No application code, database schema, migrations, production settings, deployment or live service was changed by this documentation update.

## Delivery entry template

### WORK-[YYYY]-[NNN] — [work package title]

- **Date opened / updated:**
- **Status:** PROPOSED / APPROVED_BY_B / IN_PROGRESS / BLOCKED / PASSED / FAILED / MERGED / DEPLOYED / CLOSED
- **Scope and non-goals:**
- **Related roadmap / decision IDs:**
- **Repository and branch:**
- **Starting commit SHA:**
- **B's explicit start approval:** date, exact scope and evidence/reference
- **Dependencies / prerequisites:**
- **Implementation summary and changed files:**
- **Tests run:** exact commands and environment
- **Test result:** pass/fail counts and full evidence link/reference
- **Exact reviewed commit SHA:**
- **Independent reviewer and outcome:**
- **B's separate merge approval:** date and evidence/reference
- **Merge commit SHA / PR:**
- **Migration approval and execution evidence (if applicable):**
- **Deployment approval, environment and deployed version (if applicable):**
- **Live-action approval/evidence (if applicable):**
- **Risks, failures, rollback/containment and recovery:**
- **Final status and next dependency:**

Do not write PASS without exact commit and test evidence. Do not write MERGED or DEPLOYED without the corresponding verified commit/deployment evidence. Do not claim an approval without B's explicit approval record.

## Append-only event template

### EVENT-[YYYY-MM-DD]-[NN]

- **Event type:** decision / scope approval / review / test / failure / migration / merge / deployment / incident / rollback / live action
- **Exact date/time and timezone:**
- **Related work / decision ID:**
- **Exact commit SHA / PR / environment:**
- **What happened:**
- **Evidence link or artifact:**
- **Outcome / remaining issue:**
- **Next action and owner:**
