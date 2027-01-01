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
| JOB-004 | Candidate statements are accepted as stated; mrAI does not verify, request proof of or dispute them, and never adds claims the candidate did not make or accept. Applies to the candidate's own claims, not to official outcomes. | GOVERNING_CONSTRAINT — APPROVAL EVIDENCE TO BE LINKED | B's instruction in conversation, 30-31 December 2026. See docs/JOBS_PHASE_ONE_DECISIONS.md. |
| JOB-005 | Earlier repository is a source of knowledge only; its code and plumbing are forbidden and not to be copied, adapted or re-plugged. | GOVERNING_CONSTRAINT — APPROVAL EVIDENCE TO BE LINKED | B's instruction in conversation, 30-31 December 2026. See docs/JOBS_PHASE_ONE_DECISIONS.md. |
| JOB-006 | Skills help works through suggested options and wording, with free text always available, no forced path, and nothing added until the candidate accepts it. | GOVERNING_CONSTRAINT — APPROVAL EVIDENCE TO BE LINKED | B's instruction in conversation, 30-31 December 2026. See docs/JOBS_PHASE_ONE_DECISIONS.md. |
| JOB-007 | No employer features in phase one. | GOVERNING_CONSTRAINT — APPROVAL EVIDENCE TO BE LINKED | B's instruction in conversation, 30-31 December 2026. |
| JOB-008 | Candidate approves each specific application and the exact CV, is informed before sending, and can pause or withdraw at any time, including queued applications. | GOVERNING_CONSTRAINT — APPROVAL EVIDENCE TO BE LINKED | B's instruction in conversation, 30-31 December 2026. |
| JOB-009 | Only genuine, currently open vacancies are shown; stale posts are filtered out and rechecked before preparing and before sending an application. Criteria for genuine and open are not yet specified. | GOVERNING_CONSTRAINT — APPROVAL EVIDENCE TO BE LINKED | B's instruction in conversation, 30-31 December 2026. See docs/JOBS_PHASE_ONE_DECISIONS.md. |
| JOB-010 | Plain language enforced through one Core-owned message catalogue, one rules file, one outbox check and one automated test. The AI gate may identify what needs clarification and propose the meaning or information required; the Core controls and renders the final user-facing message using approved wording. The AI cannot independently send messages, bypass the Core or perform actions. | APPROVED_BY_B | Approved by B on 1 January 2027 (SAST), replying "Yes" to "Do you approve JOB-010 and JOB-011 exactly as written?". Approves the decision only; no implementation, migration, deployment or live action is authorised. See docs/JOBS_PHASE_ONE_DECISIONS.md. |
| JOB-011 | Jobs is a destination on the shared Core (Phase C). It follows the roadmap's dependency order (Phase A0, A and B first) and has additional Jobs-specific prerequisites: plain-language message layer, an approved WhatsApp approval method, and the privacy and retention foundation for live data. | APPROVED_BY_B — AMENDED BY JOB-012 | Original approval on 1 January 2027 (SAST); amended by JOB-012 to allow synthetic-only pure implementation ahead of A0/A/B. Live activation prerequisites remain unchanged. |
| JOB-012 | Bounded early Jobs/CV implementation using synthetic data only: pure in-memory draft builder, deterministic validation, automated tests and documentation. No runtime activation, persistence, real candidate data, migrations, deployment, messaging, spending or merge approval. | APPROVED_BY_B | B replied “Yes” on 1 January 2027 (SAST) to the exact question authorising an amendment to JOB-011 and a bounded synthetic-data-only implementation. This is start approval for this bounded work package only. |
| R9-001 | IRR Option A versus Option B. Option B is proposed in the received Revision 9 material. | UNRESOLVED — NOT APPROVED | Revision 9 section 20 decision 1; counsel review required. |
| R9-002 | Option B encrypted payload schema and migration approach. | PROPOSED — NOT APPROVED | Revision 9 sections 4 and 20. |
| R9-003 | Key-management approach, secret naming, registry, rewrap and optional escrow. | PROPOSED — NOT APPROVED | Revision 9 sections 4 and 20. |
| R9-004 | Migrations M1–M6, each requiring separate approval. | NOT AUTHORISED | Revision 9 sections 4 and 20. |
| R9-005 | Counsel review C0–C4, special information, children's data, retention, POPIA and handoff_only. | REQUIRED / NOT EVIDENCED COMPLETE | Revision 9 sections 5–6 and 20. |
| R9-006 | G3 synthetic package, sender interaction control, planner guard/I1 and target binding. | PROPOSED — REQUIRES REVIEW AND B APPROVAL | Revision 9 sections 9 and 20. |
| R9-007 | Remaining decision 12 and decisions after it in section 20. | UNRESOLVED — SOURCE TRUNCATED | Supplied Part 2 ends at "Approve the sender_slot, interactions, choice_ca...". |
| R9-008 | Sections 21–22 of Revision 9. | UNRESOLVED — NOT RECEIVED | Source message was truncated. Do not reconstruct. |

### Note on JOB-004 to JOB-009

On 1 January 2027 (SAST) B confirmed in conversation that B agrees with JOB-004 to JOB-009 as recorded. Their status is unchanged; this note is the confirmation reference to link as approval evidence.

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


### JOB-012 implementation boundary acknowledgement

- **Date:** 1 January 2027 (SAST)
- **Status:** APPROVED_BY_B — implementation constraint acknowledged
- **Decision owner:** B
- **Decision:** For the bounded synthetic-only CV draft helper, the documented trusted-input boundary is accepted: the deterministic Core must pass fresh, trusted, validated/decoded in-process data objects. The helper does not claim to detect hostile JavaScript Proxy objects; caller-controlled objects and objects with executable traps must not be passed to it.
- **Evidence:** B replied “Go” on 1 January 2027 (SAST), in response to the explicit request to accept the Proxy boundary and proceed with the remaining text-validation hardening.
- **Scope:** This acknowledgement does not approve live inputs, runtime integration, persistence, uploads, migrations, deployment, messaging, spending or merge.
