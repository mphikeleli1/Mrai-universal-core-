# mrAI Project Continuity and Handover — Revision 9 Record

**Recorded:** 31 December 2026  
**Repository:** `mphikeleli1/Mrai-universal-core-`  
**Known baseline when Revision 9 was supplied:** `0bdcbec3d87f977403ad6b454c163e56f2c73ed9`  
**Purpose:** Ensure mrAI's vision, governing rules, build sequence, decisions, current status and approval boundaries remain understandable even if B changes AI assistants or loses access to a particular conversation.

> **Source limitation:** This is a structured continuity record of the Revision 9 material received in the conversation and its recoverable detail. The second supplied message was truncated during section 20, decision 12, at: `Approve the sender_slot, interactions, choice_ca...`. The rest of decision 12 and the remainder of section 20 plus sections 21–22 were not received. This file does not invent that missing text and is not represented as a verbatim copy of Claude's complete output. The earlier `MRAI_MASTER_ROADMAP_REFERENCE.md` remains a separate consolidated reference.

## 1. Product vision — what mrAI is

mrAI is a WhatsApp-native personal administrative agent. **The person is the client.** It helps ordinary people administer real-life processes across government, employment, education, commerce, travel, accommodation, professional services and future sectors.

mrAI is an administrative secretary, not an adviser. It can understand requests, gather and organise information, prepare documents and forms, coordinate with authorities or qualified professionals, request user approvals, support authorised handoffs, capture evidence, track progress and follow up. It must not provide legal, medical, financial or other professional advice or impersonate a professional or user.

The system must be extensible across destinations, industries and countries without creating a separate engine for every service.

## 2. Constitutional architecture — non-negotiable

**ONE AI GATE. ONE DETERMINISTIC CORE. MANY AND ANY DESTINATIONS.**

- Every free-form WhatsApp message enters one AI interpretation gate.
- AI is limited to intent discovery, natural-language interpretation, proposed extraction of facts and clarification questions.
- AI never writes trusted state, grants consent, approves actions, selects or cancels tasks, chooses execution targets, bypasses the gate or executes work.
- The deterministic Core owns identity, consent, validation, exact approvals, task state, plan hashes, UsageGate, reservations, commit/release, idempotency, audit, outbox, execution, verification and recovery.
- Destinations are versioned rule-book data plus reviewed pure evaluators. They do not own their own lifecycle, routing, AI or execution authority.
- No second AI interpretation path, model-based continuity resolver, phrase/keyword routing, legacy command/menu/CV route or parallel destination engine.
- Only authenticated and validated structured protocol events may bypass free-form interpretation.
- A typed generic YES is never sufficient approval. Approval is bound to the exact user, action, plan/version and context.
- Ambiguity, missing configuration, failed validation, unavailable safeguards or uncertain state fail closed with safe clarification and zero side effects.

## 3. Safety, privacy and user-control rules

- No money held by mrAI; no impersonation; no consent bypass.
- Never request, intercept, see or store passwords, OTPs or banking credentials. Users sign in directly to official services.
- Regulated work and professional judgement go to appropriately qualified professionals or authorities.
- Separate private user memory, shared verified platform knowledge and confidential work records. Private data is not silently repurposed as shared knowledge or training material.
- Shared knowledge requires provenance, freshness, version, jurisdiction/context, confidence and review status.
- Privacy and retention must account for primary storage, replicas, backups, keys and downstream copies. Never promise deletion or non-storage beyond what is technically demonstrated and legally reviewed.
- Children's data is refused until a counsel-reviewed guardian/consent model exists.
- Special information requires a counsel-approved policy. The recorded proposal explicitly recognises that the current ingress path stores the inbound message before later classification; it must not falsely claim such information was never stored.
- Applicable privacy law, including POPIA where relevant, is a design and release constraint.

## 4. Bootstrap, spending and authority

- Development and testing use free tiers only.
- When a free-tier limit is reached, stop and wait. Do not bypass limits or create workarounds.
- No paid upgrade or spending without B's separate explicit approval.
- Commercial launch and paid operating tiers are a later separate decision.
- No production resource connection, live migration, deployment, feature-flag/binding/trigger change, live personal-data collection or WhatsApp message without B's separate explicit approval for that exact action.
- No merge without independent review, exact-head test/CI evidence and B's separate merge approval.
- Each work package requires written scope, acceptance criteria and B's written start approval. Merge, migration and deployment are separate approval decisions.
- Claude is the lead architect / independent senior reviewer; GPT is executor and independent reviewer of specifications; B is final authority. Neither assistant can approve on B's behalf. If a required independent review is unavailable, do not claim it passed unless B explicitly waives that requirement.

## 5. Execution tiers and evidence

Each destination must declare its real capability level:

- **T0 Guidance:** explain and point to official source; no claim of action.
- **T1 Preparation:** collect and organise information; prepare material for user review.
- **T2 Guided handoff:** user completes official action and reports back; mrAI can track the return.
- **T3 Authorised automated submission:** only if lawful, permitted, specifically authorised and protected by deterministic approval and evidence.
- **T4 Official integration:** verified official integration.

Distinguish evidence:
- user-reported;
- document-attached (authenticity not independently verified);
- officially confirmed (accepted official confirmation method, reference and audit).

Distinguish statuses such as PREPARATION_COMPLETED, HANDOFF_ACCEPTED, HANDOFF_FAILED, USER_REPORTED_SUBMISSION, SUBMISSION_CONFIRMED and OUTCOME_CONFIRMED. A task marked COMPLETED may mean mrAI's administrative task closed normally; it must not imply the authority accepted, approved or completed the user's application unless official evidence supports that claim.

## 6. IRR — inbound retention and erasure workstream

The Revision 9 record identifies a material mismatch between intended privacy promises and current storage behaviour:

- At the recorded baseline, inbound message bodies, interpretation results, intake payloads and outbound bodies were stored in `protected_payloads`.
- Migration 0001 has immutable no-update/no-delete triggers.
- Therefore the system cannot honestly promise deletion of intake answers while those answers remain in the immutable protected-payload store.
- Recorded schema observations include nullable `inbound_events.payload_id`, NOT NULL UNIQUE `interpretations.result_payload_id` requiring a rebuild to change, and NOT NULL `channel_routes.address_payload_id`. Outbox schema details and some runtime/backup behaviours remained unverified.
- Until the storage design is remediated, do not make false no-storage, deletion or backup-erasure claims. G3 deletion claims are limited to `intake_pending`; live G3-L is blocked pending IRR and counsel.

Two alternatives were recorded:
- **Option A:** immutable store with per-payload encryption keys and crypto-erasure; legacy rows are not automatically rekeyed and backup implications remain.
- **Option B (proposed):** a new mutable encrypted payload store with actual live-row deletion, new references and erasure markers; this is not equivalent to per-row crypto-erasure under a shared KEK model. Requires migrations and coordinated writer/reader changes. Legacy data remains untouched unless separately decided.

The recorded Option B design includes an `encrypted_payloads` table with payload/owner/purpose/key/algorithm/nonce/ciphertext/auth-tag/timestamps/retention/special-information fields; nullable new encrypted references and erased markers; triggers enforcing valid Legacy/Live/Erased states; and one guarded D1 batch to clear references, set erasure markers, delete payload and write identifier/hash-only audit. Rebuilding `interpretations` requires row-count/checksum verification and dual-read handling. M1–M6 are separate migrations; rollback is by disabling the writer flag, with forward-only migrations.

Purpose-specific handling was identified for WhatsApp inbound, interpretation result, outbound reply, intake answer, preparation record, evidence, interaction/choice/return expectations. Closing a task must never erase retained evidence. Address payloads and long-lived identity data remain immutable pending counsel.

Key-management requirements recorded: Worker secret per KEK version; active key ID configuration; no key in D1, source or logs; key registry; idempotent rewrap; optional offline escrow only by B decision; retirement only after zero live rows and backup implications are addressed; compromise procedure; verify Worker secret binding and key-provider mapping before relying on them.

Keep these concepts distinct: live-row deletion, crypto-erasure, backup expiry and legally required retention. In-flight recovery after content expiry must reach terminal CONTENT_EXPIRED and ask the user to resend.

## 7. Inbound channel and legal gate

Recorded channel stages:
- C0: message receipt (Green API and Cloudflare; storage occurs before notice in the current recorded design).
- C1: reply handling.
- C2: Workers AI interpretation gate sees message content.
- C3: G3 guided collection.
- C4: destination use.

Counsel must assess C0–C2 before live traffic: lawful basis, controller/processor roles and agreements, timing and wording of transparency notice, special information, children's information, cross-border processing, retention, information-officer responsibilities and applicable POPIA obligations.

`handoff_only` cannot be represented as preventing initial ingress storage under the current design. It means refuse further collection/downstream use unless and until the design changes. `consent_collection` waits for G4. Five release gates before live personal-data functions: technical, security, legal, operational and B's explicit decision.

## 8. G workstream — government services foundation

- **G1:** lawful-basis and destination descriptor foundation; versioned descriptors, regression tests and counsel review where required.
- **G2:** rule-book runtime and freshness gate; only valid, current, reviewed rule books load. Missing, stale or incompatible rules are rejected. Evaluator registry remains empty until a destination is reviewed and activated.
- **G3:** guided intake using a separate mutable `intake_pending` store, not `protected_payloads`; recorded proposal includes 72-hour expiry, three invalid attempts, deterministic validation and human escalation. Intake is not consent or submission authority.
- **G4:** purpose-scoped consent and destination records, with revocation, audit and version control. Existing `assurance_grants` is not a data-consent store.
- **G5:** destination door activation only after rule book, lawful basis, consent, tier, evidence, safety and tests pass.
- **G6–G10:** later lifecycle, approval, execution/handoff, evidence, tracking, recovery and expansion capabilities; exact specifications and gates must be written before work starts.

G3 synthetic work can proceed only with its own approved scope. Live G3-L waits for IRR, counsel and all release gates.

## 9. Sender-level interaction and activation planner

The proposal records one active interaction per sender; additional interactions are queued or parked. Interaction kinds include `intake_question`, `return_question`, `return_choice` and `cancel_choice`.

Recorded tables/structures include `sender_slot`, `interactions`, `choice_candidates`, `activation_markers` and a guard, with inbound target fields. A partial unique index enforces one active interaction. The gate receives only a closed description of the active interaction; it must not receive queued/parked interactions, answers, task IDs or another sender's information.

The gate relation schema v2 distinguishes `new_request`, `answers_pending`, `cancel` and `other`. The Core validates all resulting actions.

A single activation planner handles activation, closure, parking, reactivation and cancellation pre-emption. Key invariant I1: every relevant write increments `sender_slot.version` in the same batch.

Recorded planner design:
1. Phase 1 takes a consistent snapshot and builds a pure plan. Priority: cancellation choice, next active question, then other interactions in sequence. Validate the interaction according to its kind.
2. Phase 2 performs a guarded D1 batch against all snapshot rows, checking version/status/owner/expiry, unique-active guard and planned writes; consumes markers and writes audit.
3. Any guard failure rolls back the whole batch. Rebuild from a fresh snapshot with bounded retries (three proposed); leave marker for sweeper if retry is exhausted.
4. Idempotency is keyed by sender and slot version; prompt has its own idempotency key.

Question types: choice, date, integer and free text. Matching is deterministic and exact; parsers are strict; free text is never an evaluator. Three invalid attempts lead to NEEDS_HUMAN. An answer is accepted only when bound to the exact active interaction/version and an actually sent prompt. Stale targets are treated as other, not applied to a newer interaction. Guarded batch stores sealed answer in mutable intake state, closes current interaction and creates/queues the next one.

Outbox ordering is per sender. Unknown delivery blocks later dependent messages; dependencies require handoff SENT_ACCEPTED. Terminal cleanup cancels unsent rows. Unknown is not blindly resent. Closing notice is at most once. Tests must cover concurrency, guard failure, duplicate/simultaneous answers, stale choices, cancellation pre-emption, no double activation, outbox dependency and recovery.

## 10. Task lifecycle, cleanup and escalation

The proposed `AWAITING_USER_RETURN` state is entered only after READY_FOR_REVIEW, T2 preparation summary delivery and committed handoff batch. Exits include:
- COMPLETED with PREPARATION_COMPLETED semantics, after evidence write and cleanup;
- CANCELLED;
- EXPIRED;
- NEEDS_HUMAN after invalid answers, conflict, unclear return or handoff failure;
- OUTCOME_UNKNOWN as a separate unresolved outcome.

Cleanup is exact per exit. Preserve evidence. Handoff failure closes the return expectation. Never transition into APPROVED or EXECUTING without the required approval and execution gates.

## 11. NSFAS T2 journey (N1–N4)

The NSFAS path is T1 preparation followed by user readback and READY_FOR_REVIEW. A single guarded handoff batch moves the task to AWAITING_USER_RETURN, creates a return expectation and official myNSFAS handoff outbox row, queues a return question dependent on accepted handoff, records marker/version/audit. No WhatsApp call occurs inside the D1 batch. After commit, drain outbox; SENT_ACCEPTED enables planner activation. Failure or unknown delivery is handled safely; no return question before accepted handoff.

Return questions are maintained with at most one reminder per expiry window. Every free-form message still passes through the one AI gate. Gate relation only proposes answer/new/cancel; Core validates.

Cancellation is deterministic: eligible task states only; planner creates exact numbered choices; no AI task selection; only an exact listed number selects one task. Invalid/expired choices are discarded and planner reactivates safely. No external record is changed merely by choosing a cancellation target.

Return candidates are only the same sender's NSFAS tasks with an open, unexpired return expectation. Multiple candidates produce a planner-created return choice; stale lists close and rebuild. Invalid selection does not automatically cause NEEDS_HUMAN. Receipt/reference and submission date are captured through the same guarded answer transition, bound to exact target/task/expectation. If task changes, do not send a duplicate prompt.

Completion/evidence is one atomic guarded batch: insert encrypted user-reported reference/date evidence, verify owner/task, set task COMPLETED with PREPARATION_COMPLETED outcome and user-reported submission status, delete temporary intake/expectation/interactions/preparation, cancel unsent messages, queue completion reply, write marker and audit. Retain evidence under counsel-approved schedule. The completion reply must state that mrAI recorded the user's report; it must not imply NSFAS received, accepted or approved the application. No G8 official confirmation claim.

N1–N4 acceptance must cover every stage, failure, concurrency, handoff, cancellation, choices, evidence atomicity, erasure, special information, key rotation and completion. This milestone uses G3/G4/G5, IRR and the new planner/state; it does not require G6/G7/G8. No automatic status check, portal access or document retrieval is implied.

## 12. G6 continuation and approval boundary

Manual user return does not require G6. Automatic continuation, secure resume and T3 web approval do. T3 is blocked until an exact-plan approval channel is implemented and tested. WhatsApp text cannot approve a T3 action. User submission remains distinct from mrAI execution.

## 13. Readiness and catalogue

A destination's tier is earned by acceptance suite and evidence, not by being listed. Tier claims lapse when its rule book or channel changes. At the recorded baseline, no destination rule book was loaded and the evaluator registry was empty. The shared workflow was not yet operational end to end.

Recorded catalogue includes open system areas such as worklife_os, gov_services_os, professional_os, trades_os, tenders_os, marketplace_os and chief_of_staff; destination entries included CV/jobs, email, NSFAS, SASSA, Home Affairs, municipal services, SARS business administration, accommodation, food/groceries, travel bookings and CCMA/labour help. These entries must carry honest status, jurisdiction, tier and prerequisites. New destinations begin as coming_soon / catalogue-only until reviewed. The catalogue is open-ended, not a closed list.

Expansion classes:
- **A:** catalogue-only.
- **B:** rule book plus reviewed pure evaluator.
- **C:** shared workflow change.
- **D:** new Core capability.

A new country requires its own jurisdiction context, rule books and counsel review. New sectors should be classified by the same rule, not given a parallel engine.

## 14. Build sequence recorded in Revision 9

1. **Phase A0 — IRR first:** choose retention/erasure approach after counsel review; settle storage model and key design; obtain counsel advice; specify and approve M1–M6 separately; test migration/legacy/backup behaviour; deploy only with separate approval and flags off; make an explicit legacy-data decision.
2. **Phase A — Government foundation:** complete G3 synthetic intake and tests; then G4 consent and destination records; then G5 door activation; obtain counsel decisions for C0–C4; only then consider live G3-L after every release gate.
3. **Phase B — NSFAS:** N1 tests and authoritative source values; N2 preparation; N3 T2 guided handoff and return; N4 tracking/recovery. Do not claim official outcome without G8.
4. **Phase C — Expansion:** add destinations through the catalogue and A/B/C/D classification, reusing shared Core.
5. **Phase D — G6–G10:** continuation, exact approval, authorised execution, verification, tracking and further capabilities, each with written spec and tests.
6. **Phase E — Pilots:** only after counsel, technical/security/operational gates, explicit spend approval where relevant and B's separate go-ahead.

No phase is automatically authorised by appearing in this sequence.

## 15. Completion criteria and metrics

The proposal calls for explicit acceptance evidence for IRR, retention triggers, special-information handling, planner correctness, concurrency, guarded writes, handoff ordering, return choices, cancellation, question transitions, cleanup, atomic evidence completion, status vocabulary, G3/G4/G5/G3-L, NSFAS N1–N4, later G6–G10 and ecosystem expansion.

Measure and report at minimum: false completion (must be zero), destination tier and tier evidence, latency, stale/expired rule books, planner/guard/marker failures, handoff delivery state, erasure outcomes, special-information incidents, key retirement status and recovery outcomes. Do not mark a gate complete without its required tests and evidence.

## 16. Known repository status at Revision 9 baseline

The following status was recorded in the supplied roadmap and project context; it is historical and must be checked against GitHub before new work:
- PR #61 usage settlement/recovery/outbox safety merged; merge commit `d843d781324df409e64e5c6728a445b014bce3d2`.
- PR #64 G1 descriptor/rule-book contracts merged (`3f7b2a7`).
- PR #65 G2 runtime/freshness gate merged (`18a712f`); runtime reported byte-identical to reviewed head `b384c4a`; production evaluator registry empty.
- PR #68 repeating typing indicator merged; included in baseline `0bdcbec3d87f977403ad6b454c163e56f2c73ed9`.
- PR #60 read-only sweep telemetry merged; deployment was reported to an isolated test Worker but not independently verified.
- G3 was specified; G4/G5 outlined; G6–G10 proposals only; N1–N4 not started.
- CI results for merged PRs were reported but not independently verified in this environment. Do not claim a test/build/deployment passed without exact-head evidence.

## 17. Decisions recorded as requiring B's attention

The received part of section 20 identified these decision areas:
1. Choose IRR Option A or B after counsel's retention review.
2. Approve the Option B data model if selected (encrypted payload store, flags, nullable references/erasure markers, outbox version, triggers and interpretations rebuild).
3. Approve key-management approach, secret naming, registry, rewrap and any escrow.
4. Approve migrations M1–M6 individually.
5. Decide legacy protected-payload and address-payload handling.
6. Commission counsel review for C0–C4, including notice timing before the gate/first message.
7. Commission counsel review of special information, retention and `handoff_only`.
8. Obtain counsel's children's-data position.
9. Obtain counsel's position on legal retention and POPIA deletion.
10. Set evidence retention, human-disposition preparation retention, AWAITING_USER_RETURN idle expiry and planner retry limit after N1 establishes NSFAS source values.
11. Approve the G3 synthetic package, sender interaction control, planner guard/I1 and target binding after GPT review.
12. **Truncated in the supplied message.** Only the beginning was received: `Approve the sender_slot, interactions, choice_ca...`. Do not infer the rest or treat the missing decisions as closed.

## 18. Open items and risk register

The supplied roadmap identified legal/lawful-basis uncertainty, legacy payload retention, backup/key deletion, special information, key management, migration risk, planner complexity, concurrency, latency, retry exhaustion, outbox ordering, unofficial WhatsApp channel/free-tier limits, matching errors, changed state, misleading status language, external portal changes, stale rule books, CAPTCHA and overclaiming.

Additional unresolved clarifications recorded in the earlier project reference include:
- cancellation must use the common planner;
- concurrency guards and retries need exact tests;
- full NSFAS lifecycle tests;
- exact COMPLETED semantics;
- backup/key crypto-erasure proof;
- `handoff_only` ingress/storage contradiction;
- NSFAS pending-question ownership/expiry/closure;
- exact section-22 content and IRR option wording.

Resolve each through a written decision/specification and tests; do not silently assume it is resolved.

## 19. How a future assistant or developer must continue

1. Read this file and `docs/MRAI_MASTER_ROADMAP_REFERENCE.md` before proposing changes.
2. Check the actual repository, branch, latest commit, open PRs, tests and deployment state. Treat the status above as a dated record, not live truth.
3. Preserve the constitutional architecture and approval boundaries. Do not introduce parallel AI, routing or destination engines.
4. Identify the next dependency-ready work package; write its scope, design, tests, acceptance criteria, risks and rollback/containment plan.
5. Obtain B's explicit written approval before starting that work package.
6. Obtain independent review and exact-head test evidence before requesting merge approval.
7. Obtain separate approval for merge, migration, deployment, live flags, live data collection, WhatsApp messaging or spending.
8. If a source, decision or requirement is missing, mark it unresolved and ask B. Never invent missing roadmap text or claim an approval/review/test that did not happen.

**The project must survive the loss of any one assistant, conversation or individual contributor. The repository is the durable source of project continuity; decisions and evidence belong there, not only in chat history.**
