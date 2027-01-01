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
| JOB-011 | Jobs is a destination on the shared Core (Phase C). It follows the roadmap's dependency order (Phase A0, A and B first) and has additional Jobs-specific prerequisites: plain-language message layer, an approved WhatsApp approval method, and the privacy and retention foundation for live data. | APPROVED_BY_B | Approved by B on 1 January 2027 (SAST), replying "Yes" to "Do you approve JOB-010 and JOB-011 exactly as written?". Approves the placement and prerequisites only; the Jobs build has not started and no implementation is authorised. See docs/JOBS_PHASE_ONE_DECISIONS.md. |
| JOB-012 | Bounded early Jobs/CV implementation using synthetic data only: pure in-memory draft builder, deterministic validation, automated tests and documentation. No runtime activation, persistence, real candidate data, migrations, deployment, messaging, spending or merge approval. | APPROVED_BY_B | B replied “Yes” on 1 January 2027 (SAST) to the exact question: “Do you explicitly want to amend JOB-011 and move the Jobs/CV build ahead of those phases, authorising me to start a bounded, synthetic-data-only implementation?” This is start approval for this bounded work package only. |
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

### Approval procedure for B's decisions

- **Date:** 1 January 2027 (SAST)
- **Status:** APPROVED_BY_B
- **Decision owner:** B
- **Decision:** For each decision needing B's approval, the assistant posts a numbered request naming the exact DECISION_LOG entry and commit. B approves by replying "approved" to that numbered request. The word counts only when it answers that request. It does not cover any other item, commit or future request.
- **B's explicit approval evidence:** On 1 January 2027 (SAST), B replied "Approved" to numbered Approval request #1, which named this exact entry and commit `95bb3f2419fd92abcf4786c36dd9ca4a5eaca690`. This approval covers this procedure only.


### JOB-011 amendment record — 1 January 2027 (SAST)

The original JOB-011 row above is retained unchanged. On 1 January 2027 (SAST), B approved the narrow JOB-012 exception by replying exactly: “Yes”, to the explicit question: “Do you explicitly want to amend JOB-011 and move the Jobs/CV build ahead of those phases, authorising me to start a bounded, synthetic-data-only implementation?” This permits only the synthetic-only pure implementation described in JOB-012. It does not change JOB-011's live Jobs placement, dependency order or live-use prerequisites.

### JOB-012 implementation boundary acknowledgement — evidence correction — 1 January 2027 (SAST)

B's exact reply was: “Go”, on 1 January 2027 (SAST), in response to the request to accept the documented Proxy trust boundary and proceed with the remaining text-validation hardening. This records acceptance of that documented boundary only; it does not approve live inputs, runtime integration, persistence, uploads, migrations, deployment, messaging, spending or merge.


### JOB-013 — synthetic-only interview preparation journey start approval — 1 January 2027 (SAST)

- **Assistant's stated scope proposal:** “Next: one substantial **Interview Preparation** milestone, jobseeker side only.”
- **B's exact start approval:** “Go”.
- **Scope:** A substantial, pure in-memory interview preparation journey for jobseekers: candidate-selected target role and interview format; a fixed general interview question set; candidate-written answers; preserved prior answer attempts; practice status; pause/resume; explicit skip/reopen controls; progress; completion; and a private practice guide.
- **Boundaries:** Synthetic test data only. No AI-generated assessment or answer writing, runtime registration, WhatsApp, real candidate data, persistence, logging, uploads, vacancy search, matching, applications, employer-side features, migrations, deployment, paid services or spending.
- **Approval meaning:** Start/scope approval only. It is not merge approval, deployment approval, migration approval or approval for live actions.


### JOB-014 — synthetic vacancy discovery and evidence evaluation — 1 January 2027 (SAST)

- **Assistant's stated next milestone:** “Broad job-vacancy discovery and verification — jobseeker side only. Cast a wide net, but distinguish verified vacancies from unverified leads.”
- **B's exact start approval:** “Go”.
- **Scope:** Build a substantial, pure deterministic Jobs vacancy-evidence evaluator using invented synthetic vacancy records. Classify source-backed listings as verified-open, recheck-required, unverified lead, closed, expired or suspicious; validate evidence fields and HTTPS URLs; group possible duplicates without deleting or merging; produce transparent counts and mark coverage incomplete.
- **Boundary:** Evidence is accepted only from a future reviewed source adapter. This helper does not itself fetch pages or prove source authority. The initial freshness window is 24 hours. Only a confirmed official employer/government source with a fresh check and explicit open status can be classified verified-open. Job boards, recruiters and social posts remain unverified alone.
- **Source research:** Government Jobs, DPSA vacancy circular, Department of Employment and Labour/ESSA, employer career pages, and job boards named in official government guidance are documented as sources to investigate. No source scraping/API access is enabled; permissions and terms must be checked first.
- **Explicit exclusions:** No live vacancy search, scraping, source API, external connector, runtime registration, real candidate data, persistence, logging of candidate information, uploads, candidate matching/ranking, application preparation/submission, employer features, migrations, deployment, paid services or spending.
- **Approval meaning:** Start/scope approval only. It is not merge approval or permission for live search, external access, deployment or candidate-facing actions.


### JOB-015 — vacancy evidence freshness and recheck windows — 1 January 2027 (SAST)

- **Status:** APPROVED_BY_B
- **Decision:** A vacancy checked less than 24 hours ago may qualify as fresh evidence for verified-open status, provided all other official-source and open-status criteria are met. A vacancy checked from 24 hours through exactly 72 hours ago is RECHECK_REQUIRED and must not be presented as currently open until rechecked. A vacancy checked more than 72 hours ago is downgraded to UNVERIFIED_LEAD until rechecked. A passed closing date always makes the vacancy EXPIRED.
- **B's exact approval:** “Ok...approved.” in response to the proposed 24–72 hour recheck window and over-72-hour unverified-lead rule on 1 January 2027 (SAST).
- **Rationale:** Avoid hiding potentially valid vacancies solely because a check is older than 24 hours, while preventing stale listings from being presented as currently open.
- **Implementation scope:** Apply this policy to the synthetic vacancy evidence evaluator, tests and documentation in PR #104. This approval does not authorise live searching, external fetching, scraping, source APIs, candidate-facing activation, merge, deployment, spending or any other live action.
- **Related:** JOB-009 and JOB-014. This decision supersedes JOB-014's initial proposed 24-hour-only freshness window.


### JOB-016 — closing-date expiry precedence — 1 January 2027 (SAST)

- **Status:** Approved implementation correction under JOB-015.
- **Rule:** A passed closing date determines the primary status as `EXPIRED`, regardless of simultaneous source-closed, fee-requested or sensitive-credential-requested evidence. Fee and credential warnings remain separately represented in the evaluation's `warnings` array.
- **Basis:** Independent review of PR #104 identified that the prior evaluator checked suspicious/closed flags before expiry, violating JOB-015's “always expired” rule.
- **Scope:** Synthetic evaluator, regression tests and documentation only. No live integration, merge or deployment authorised.



### JOB-017 — candidate-to-vacancy matching and isolated synthetic persistence — 1 January 2027 (SAST)

- **Status:** APPROVED_BY_B — start/scope approval only.
- **Assistant's exact consolidated scope presented:** “PR #105 — Candidate-to-Vacancy Matching with Synthetic Persistence”, retaining all seven original matching requirements and adding isolated test-database persistence, the specified retention schedule, expiry, access controls and deletion coverage.
- **B's exact approval:** “Approved”.
- **Matching scope:** Deterministic comparison of candidate-provided skills, qualifications and experience against vacancy requirements; location, work arrangement and candidate preferences; strong/possible/poor match categories; explicit match and missing-requirement reasons; no invented or upgraded candidate claims; separate verified-open versus unverified/recheck evidence labels; transparent weighted reasons, not unexplained AI scores.
- **Persistence scope:** Synthetic records only in an isolated SQLite test database. Matching remains separate from storage. Persist synthetic approved inputs/supporting records under the supplied retention schedule; do not store match results. Recompute matches on demand. Test expiry, owner-scoped access, individual deletion and metadata-only audit/deletion records.
- **Retention schedule:** In-progress CV answers 30 days after last activity; confirmed private CV draft 12 months after last activity or earlier deletion; retain at most the latest three earlier CV versions; interview practice answers 90 days; vacancy evidence 24–72 hours according to freshness policy (test store maximum 72 hours); match results never stored; security/audit logs 12 months from creation with no CV content; deletion/expiry records 12 months with IDs and dates only.
- **Open design decisions:** Candidate deletion behavior beyond individual-record deletion, backup purge timing and legal holds remain unresolved; no defaults are invented. Counsel review is not a project gate for this synthetic-only milestone, as expressly included in the approved scope. This is not a legal conclusion or live-data approval.
- **Narrow JOB-012 amendment:** This approval adds isolated synthetic SQLite test persistence only. It does not authorise production persistence, production schema, migrations, encryption/key changes, production connections or live personal-data storage. All other JOB-012 and JOB-011 restrictions remain unchanged.
- **Boundaries:** No live candidate records, real CVs, live vacancy fetching, AI-controlled decisions, applications, employer features, WhatsApp, runtime registration, deployment, paid services or spending.
- **Approval meaning:** Authorises starting this synthetic-only work package. It is not merge, deployment, migration, live-action or spending approval.


### JOB-017 follow-up — retention and payload enforcement — 1 January 2027 (SAST)

- **Earlier CV versions:** Confirmed retention wording: keep at most the latest three earlier versions per owner; each version expires 12 calendar months after its own last-activity timestamp.
- **Expiry enforcement:** A record is unreadable and cannot be renewed when its expiry timestamp is less than or equal to the operation time, even if the purge has not run.
- **Payload enforcement:** Each synthetic record type has an exact allow-listed payload shape. Audit and deletion/expiry records contain only bounded identifiers, enumerated metadata and canonical timestamps; free-form text and CV content are rejected. Match results cannot be persisted under any record type.
- **Scoring clarification:** Experience receives all 15 points only when the minimum is met; otherwise it receives zero. Skill and qualification groups remain proportional.
- **Scope:** Test-only synthetic persistence and documentation. No production schema, migration, live data, runtime activation, merge or deployment is authorised by this follow-up.


### JOB-017 review-evidence clarification — 1 January 2027 (SAST)

- **B's exact recommendation acknowledgement:** “I agree with your recommendation”.
- **Timestamp:** 1 January 2027, 4:26 PM SAST.
- **Meaning:** Records B's acknowledgement of the recommendation referenced in the conversation. It is not a merge approval for PR #105 and does not authorise deployment, production persistence, migrations or live actions.


### JOB-018 — synthetic private candidate application preparation — 1 January 2027 (SAST)

- **Status:** APPROVED_BY_B — start/scope approval only.
- **Assistant's exact scope presented:** “Candidate Application Preparation — turning a selected, currently verified vacancy and the candidate's confirmed CV into a tailored private application package.” The described package includes vacancy/employer details, the selected candidate-confirmed CV, application-question answers based only on candidate-provided information, a private cover-letter draft using only accepted candidate claims, explicit missing-information flags, and candidate review/correction/confirmation.
- **B's exact start approval:** “Yes...go”.
- **Scope:** Build a substantial pure deterministic application-preparation helper and synthetic tests. Recheck the supplied vacancy evidence at preparation time; require fresh VERIFIED_OPEN evidence and a validated official application URL. Require the exact current CV to be candidate-confirmed. Accept answers only for known application-question identifiers, preserve candidate wording, identify missing required answers, and never invent an answer. Assemble a fixed cover-letter template only from candidate-supplied statements. Render the full package for private review and bind the review response to the exact displayed text.
- **Meaning of confirmation:** Candidate confirmation applies only to the private application package. It does not authorise sending or submission.
- **Boundaries:** Synthetic fixtures only. No real candidate data/CVs, live vacancy fetching, external form navigation, browser automation, uploads, application submission, employer features, WhatsApp, runtime registration, production persistence, migrations, deployment, paid services or spending. No change to the unresolved separate WhatsApp application-approval requirement.
- **Approval meaning:** Start/scope approval only; not merge approval, submission approval, deployment approval, migration approval or permission for live actions.


### JOB-019 — candidate-authorised application submission and tracking — 1 January 2027 (SAST)

- **Status:** APPROVED_BY_B — start/scope approval only.
- **Assistant's presented scope:** One substantial, synthetic-only milestone covering the application lifecycle, candidate approve/pause/withdraw/cancel controls, exact-package and vacancy rechecks, outcome tracking with evidence labels, and tests/documentation. The final scope explicitly included the WhatsApp approval method.
- **B's exact start approval:** “Yes”.
- **Candidate approval decision supplied by B:** For one application, the candidate sees the vacancy and exact package (CV, answers and cover letter), then replies exactly `approved` from the candidate's own number bound to that request. The approval is specific to that application and package, and expires after the explicit request expiry. A changed package, different job or later request requires a new approval request.
- **Protocol interpretation:** The synthetic evaluator requires the exact trimmed phrase `approved`; it rejects `YES`, extra wording, a wrong number, a reply before the request, a reply at/after expiry, a changed package or mismatched candidate/application ownership. The expiry is an explicit input; this helper does not invent a live expiry duration.
- **Implementation scope:** Pure synthetic approval-request and simulated-reply evaluators; exact package fingerprint binding; final vacancy/approval recheck that can return simulated-handoff readiness only; immutable in-memory lifecycle with candidate ownership, pause/resume, approval, simulated queue/cancellation, withdrawal after approval, idempotent action IDs and labelled outcomes (`VERIFIED`, `CANDIDATE_REPORTED`, `SIMULATED`).
- **Critical limitation:** This product rule and pure helper do not prove real WhatsApp webhook authenticity, candidate control of a number, delivery/read status or provide a live authentication token. No sender, portal executor or live submission path is implemented.
- **Boundaries:** Invented candidates, numbers, vacancies and packages only. No live WhatsApp sending, live submission, real candidate data, live vacancy fetching, portal navigation, employer features, production persistence/schema/migrations, runtime registration, deployment, paid services or spending. JOB-011 A0/A/B, JOB-010 message-layer and privacy/retention prerequisites remain mandatory before live Jobs use.
- **Approval meaning:** Authorises starting JOB-019 only. It is not merge, deployment, migration, live activation, live sending, live submission or spending approval.


### JOB-021 — PR #114 candidate consent and identity hardening — 1 January 2027 (SAST)

- **Original scope approval:** On 1 January 2027 (SAST), B replied “Do it” to the request to proceed with PR #114. The immediately stated scope was candidate identity, explicit consent, owner-scoped D1 persistence and protected-data encryption primitives. This is implementation-scope approval only; it does not authorise production migrations, real candidate data, runtime activation, deployment, live Jobs activation, external submissions, merge or spending.
- **Status:** B authorised implementation of the six review corrections by saying: “Fix all 6”. This is technical work-scope approval only.
- **Scope:** Repair partial payload erasure; keep inbound message text outside serialisable trusted identity contexts; consume consent evidence only after persistence is verified; accept case-only consent phrase variation while preserving exact wording; prune expired process-local pending requests; correct review documentation, test naming and work-item numbering.
- **Identifier correction:** PR #109 already used JOB-020. PR #114 is recorded as JOB-021 to avoid reusing that work-item identifier.
- **Boundaries:** Synthetic tests and documentation only. No production migration, production data, runtime activation, deployment, live Jobs activation, external submission, merge approval or spending is authorised by this entry.
- **Review follow-up:** B later authorised “Fix all 6” for the six initial review corrections. A subsequent review identified four additional technical corrections and documentation gaps; B authorised those follow-ups by replying “Yes” on 1 January 2027. The current follow-up hardens consumed-evidence replay, concurrent result status, ASCII-only phrase matching and trusted-clock expiry, and records the original scope approval above. This remains technical implementation approval only.
