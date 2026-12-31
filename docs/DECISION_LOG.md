# mrAI Decision Log

This log records decision status. A proposal is not an approval. Only B can approve project decisions and action-specific work.

## Status meanings

- **PROPOSED** — suggested, not approved.
- **UNDER_REVIEW** — being evaluated.
- **APPROVED_BY_B** — B explicitly approved the exact decision/scope; cite date and evidence.
- **REJECTED_BY_B** — B explicitly rejected it.
- **DEFERRED_BY_B** — B explicitly deferred it.
- **SUPERSEDED** — replaced by a later recorded decision; retain the history.
- **UNRESOLVED** — insufficient information or approval evidence.
- **GOVERNING_CONSTRAINT** — an established product or safety rule already given by B; it is not an implementation approval.

## Recorded governing decisions and constraints

| ID | Decision / constraint | Status | Record |
|---|---|---|---|
| GOV-001 | One AI interpretation gate, one deterministic Core, destinations as versioned rule-book data plus reviewed pure evaluators. | GOVERNING_CONSTRAINT | Product constitution and Revision 9 continuity record. |
| GOV-002 | AI interprets and clarifies only; deterministic Core owns trusted state, consent, approvals, lifecycle and execution. | GOVERNING_CONSTRAINT | Product constitution and Revision 9 continuity record. |
| GOV-003 | Fail closed on ambiguity or missing safeguards; no side effects on safe clarification. | GOVERNING_CONSTRAINT | Product constitution and Revision 9 continuity record. |
| GOV-004 | No impersonation, money held, consent bypass, credential interception/storage or unlicensed professional acts. | GOVERNING_CONSTRAINT | Product constitution and Revision 9 continuity record. |
| GOV-005 | Bootstrap and testing remain free-tier only; stop at limits; no paid upgrade/spend without B's separate approval. | GOVERNING_CONSTRAINT | B's recorded project instruction. |
| GOV-006 | No live/production action, migration, deployment, live data collection or WhatsApp message without separate explicit approval for that exact action. | GOVERNING_CONSTRAINT | B's recorded project instruction. |
| GOV-007 | No merge without independent review, exact-head test evidence and B's separate merge approval. | GOVERNING_CONSTRAINT | B's recorded project instruction. |
| JOB-001 | Phase-one jobs service is candidate-first and free to candidates. No candidate access fees, intermediary charges, paid priority, guaranteed placement or preferential access. | GOVERNING_CONSTRAINT | B's prior explicit product constraints, 14 December 2026. |
| JOB-002 | One WhatsApp number represents one user in phase one. No helper accounts, shared journeys or third-party CV/application approval. Candidate owns their profile/CV; CVs are not sold or resold; applications are made in candidate identity with that candidate's specific approval. | GOVERNING_CONSTRAINT | B's prior explicit product constraints, 14 December 2026. |
| JOB-003 | mrAI should help candidates identify and clearly describe their skills and experience for CVs and job discovery, with the candidate confirming accuracy. | PRODUCT_REQUIREMENT — APPROVAL EVIDENCE TO BE LINKED | Recorded as a product requirement from B's current instruction; exact earlier wording/source reference not recovered in this log. |
| UX-001 | User-facing communication must use plain everyday language, explain unavoidable official terminology, and not assume the person knows technical, government, legal or recruitment jargon. | PRODUCT_REQUIREMENT — APPROVAL EVIDENCE TO BE LINKED | Recorded from B's current instruction; preserve as product requirement. |
| R9-001 | IRR Option A versus Option B. Option B is proposed in the received Revision 9 material. | UNRESOLVED — NOT APPROVED | Revision 9 section 20 decision 1; counsel review required. |
| R9-002 | Option B encrypted payload schema and migration approach. | PROPOSED — NOT APPROVED | Revision 9 sections 4 and 20. |
| R9-003 | Key-management approach, secret naming, registry, rewrap and optional escrow. | PROPOSED — NOT APPROVED | Revision 9 sections 4 and 20. |
| R9-004 | Migrations M1–M6, each requiring separate approval. | NOT AUTHORISED | Revision 9 sections 4 and 20. |
| R9-005 | Counsel review C0–C4, special information, children's data, retention, POPIA and handoff_only. | REQUIRED / NOT EVIDENCED COMPLETE | Revision 9 sections 5–6 and 20. |
| R9-006 | G3 synthetic package, sender interaction control, planner guard/I1 and target binding. | PROPOSED — REQUIRES REVIEW AND B APPROVAL | Revision 9 sections 9 and 20. |
| R9-007 | Remaining decision 12 and decisions after it in section 20. | UNRESOLVED — SOURCE TRUNCATED | Supplied Part 2 ends at "Approve the sender_slot, interactions, choice_ca...". |
| R9-008 | Sections 21–22 of Revision 9. | UNRESOLVED — NOT RECEIVED | Source message was truncated. Do not reconstruct. |

## New decision entry template

Copy this section for each new material decision.

### DEC-[YYYY]-[NNN] — [short title]

- **Date:**
- **Status:** PROPOSED / UNDER_REVIEW / APPROVED_BY_B / REJECTED_BY_B / DEFERRED_BY_B / SUPERSEDED / UNRESOLVED
- **Decision owner:** B
- **Problem / decision required:**
- **Options considered:**
- **Recommendation and rationale:**
- **Risks / privacy / security / legal implications:**
- **Dependencies:**
- **Exact scope approved (if any):**
- **B's explicit approval evidence (date and exact wording/reference):**
- **Implementation / verification evidence:**
- **Supersedes / related entries:**

Never change a proposal's status to APPROVED_BY_B based on assistant interpretation or silence.
