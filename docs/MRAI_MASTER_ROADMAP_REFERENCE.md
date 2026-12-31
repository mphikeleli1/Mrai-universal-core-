# mrAI Master Roadmap — Project Reference

**Reference date:** 31 December 2026  
**Repository baseline:** `main` at `0bdcbec3d87f977403ad6b454c163e56f2c73ed9`  
**Source basis:** B's supplied Claude-authored “Master roadmap for the mrAI ecosystem: consolidated proposal (revision 2)”, including the section-22 continuation and closing disclaimer, together with the decisions and review outcomes recorded during the 31 December 2026 discussion.

> **Document status:** Working master reference, not a final technical sign-off. This file consolidates the recoverable agreed direction so work has one stable reference point. It is not represented as a verbatim transcript of Claude's full proposal. Any proposal detail whose exact wording or full specification could not be recovered is explicitly parked in the separate open-items register below rather than invented.

## 1. Purpose and product direction

mrAI is a WhatsApp-native personal agent and administrative secretary. **The person is the client.** It is designed for everyday people first, including people interacting with employers, service providers, public bodies and businesses. WhatsApp is the familiar front door; the user should not need to understand the underlying systems.

mrAI administers processes. It understands a request, gathers and organises information, prepares documents and forms, coordinates with the relevant authority or qualified professional, obtains the user's approval for material decisions, submits only where authorised, captures evidence, tracks progress and follows up.

mrAI is **not an adviser**. It must not provide legal, medical, financial or other professional advice or pretend to exercise professional judgement. Where judgement or regulated work is required, it routes the user to an appropriately qualified professional or authority while continuing to administer the process where appropriate.

The platform must evolve across sectors, destinations, channels and jurisdictions without creating a new engine for each sector. South Africa is the initial operating context; the architecture must support expansion beyond South Africa and future sectors such as mining, tourism and other industries.

## 2. Constitutional architecture

The governing architecture is:

**ONE AI GATE. ONE DETERMINISTIC CORE. MANY AND ANY DESTINATIONS.**

- Every free-form user message enters one AI interpretation gate.
- AI is limited to intent discovery, natural-language interpretation, entity/evidence extraction proposals and clarification questions.
- AI does not set trusted state, grant consent, approve actions, select/cancel tasks, choose execution targets, route around the gate or execute work.
- The deterministic Core owns identity, consent, validation, exact approvals, task state, plan hashes, UsageGate, reservations, commit/release, idempotency, audit, outbox, execution, verification and recovery.
- Destinations are versioned rule-book data plus reviewed pure evaluators. They do not own lifecycle, routing, AI or execution authority.
- No second AI interpretation path, model-based continuity resolver, phrase/keyword routing, legacy command/menu/CV path or parallel destination engine is permitted.
- Only authenticated, validated structured protocol events may use a dedicated path that bypasses free-form interpretation. Ordinary text, including text that looks like “yes”, is not a structured approval event.
- A generic YES is never sufficient approval. Approval must be bound to the exact pending action, user, plan/version and approval context.
- Ambiguity, missing configuration, failed validation, unavailable safeguards or uncertain state fail closed, with no side effects. The user receives a safe clarification and saved progress remains unchanged.

## 3. Task compilation and lifecycle

The universal task compiler uses the established shape:

**COMPLAINT / REQUEST → TRIGGER → MEMORY → TOOLS → UNTIL**

The shared lifecycle must cover intake, clarification, evidence collection, preparation, consent, planning, approval, reservation, execution, verification, completion, cancellation, expiry, failure and recovery. The same Core lifecycle and safety controls apply regardless of destination.

Every material action must be attributable to an exact user instruction and a validated plan. State transitions must be deterministic, auditable, idempotent and recoverable. No destination may invent its own approval or completion semantics.

## 4. User, consent, privacy and safety boundaries

- The user remains in control of their identity, data, decisions and external submissions.
- Consent is purpose-specific, informed, recorded, revocable and checked at the point it is needed.
- PIN/vault protection applies at private Vault access boundaries; routine everyday actions should not be burdened with unnecessary authentication prompts.
- No money is held by mrAI.
- No impersonation, consent bypass, credential interception or credential storage.
- mrAI must never ask for, see or store passwords, OTPs or banking credentials. The user signs in directly on official services.
- Regulated acts and professional judgement are handed to licensed professionals or the responsible authority.
- Separate private user memory, shared verified platform knowledge and confidential work records. Private information is not silently repurposed as shared knowledge or training material.
- Maintain provenance, timestamps, jurisdiction/context, version, freshness, confidence, conflicts and review status for shared knowledge.
- Deletion and retention rules must account for primary stores, replicas, backups, keys and downstream copies; deletion claims must not exceed what can be evidenced.
- Security controls, auditability, data minimisation and applicable privacy law (including POPIA where applicable) are foundational, not optional destination features.

## 5. Service and execution model

Each service/destination has its own honest operational status and readiness level. A service is not described as available merely because it appears in a catalogue.

Readiness levels:

- **T0 — Guidance:** explain the process and point to the official source; no representation that mrAI has acted.
- **T1 — Preparation:** gather information and prepare documents/forms; user reviews them.
- **T2 — Guided handoff:** user completes the official submission or action and reports back; mrAI tracks the return.
- **T3 — Authorised automated submission:** only where lawful, permitted, technically supported, specifically authorised and protected by deterministic approvals and evidence.
- **T4 — Official integration:** verified official integration with the relevant institution/provider.

For each destination record its actual tier, operational state, prerequisites, supported actions, limitations, handoff path, evidence requirements, responsible authority/provider and last verification. Use honest statuses such as PREPARATION_ONLY, NOT_CONFIGURED, RETIRED or unavailable where appropriate. Never invent vacancies, official outcomes, provider capability or submission success.

Use official public-facing portals, forms, email and appointment channels where appropriate. API integration is not a prerequisite for a useful service. Authenticated portals generally use guided handoff: the user signs in directly. Respect site terms, CAPTCHA, 2FA, rate limits and unexpected pages. Stop safely rather than improvising or using an AI page interpreter.

Evidence states must distinguish:
- user-reported completion;
- document attached, with authenticity not independently verified;
- officially confirmed completion, supported by an accepted official confirmation method, official reference and audit record.

## 6. Destination ecosystem

The ecosystem is open-ended. The following are destination families, not separate engines:

- **Government and civic services:** SASSA, UIF, NSFAS, Home Affairs/DHA, visas and immigration processes, municipal services, deeds/property-related processes and other public authorities.
- **Employment and work:** job discovery and applications, CV preparation, candidate evidence, employer interactions, workplace processes and CCMA/labour-related administration.
- **Legal and professional access:** non-labour legal intake and process administration, qualified-professional referral and evidence coordination; no legal advice.
- **Education and funding:** NSFAS and other education, funding, enrolment and student-administration journeys.
- **Commerce and daily needs:** merchant discovery, food, groceries, pharmacy and retail handoffs; no fabricated live stock, prices or orders.
- **Travel and accommodation:** bus tickets, flights, accommodation, bookings and travel administration, subject to actual provider capability and authorisation.
- **WorkLife and personal administration:** personal records, reminders, document preparation, follow-ups and coordinated life-admin processes.
- **Business and trade back-office:** quotes, invoices, trade administration and service coordination, using the same universal Core.
- **Future sectors and jurisdictions:** mining, tourism and further industries, plus expansion outside South Africa, through new rule books and verified destinations rather than new Core engines.

The inventory is expandable. A missing destination is not grounds to alter the universal Core or create a parallel interpreter.

## 7. Government-services foundation: G workstream

Government-services work is staged and gated. G1/G2 establish the rule-book and legal-basis foundations; the remaining work must preserve the shared Core.

- **G1 — Legal-basis and destination descriptor foundation:** versioned lawful-basis and destination descriptors, with regression tests and appropriate legal/counsel review.
- **G2 — Rule-book runtime and freshness gate:** load only valid, current, reviewed rule books; reject stale, missing, incompatible or unapproved data. The evaluator registry remains empty until a destination is explicitly reviewed and activated.
- **G3 — Guided intake:** use a separate mutable `intake_pending` record/table for in-progress answers, not the protected payload store. Define expiry, attempt limits, answer validation, sealing, deletion and recovery. Intake alone does not imply consent or authority to submit.
- **G4 — Consent and destination records:** capture purpose-specific consent and the exact destination/authority record needed for the next step. Consent must be explicit and recorded; it is not inferred from intake answers.
- **G5 — Door activation:** activate a destination only after its rule book, legal basis, consent path, readiness tier, evidence model, safety controls and tests pass.
- **G6–G10 — Subsequent government-service lifecycle and expansion gates:** continue the same shared lifecycle for planning, approval, authorised execution/handoff, evidence, tracking, recovery and additional destinations. Each gate must have explicit entry/exit criteria and must not create a destination-owned lifecycle.

The detailed G3/G4/G5 activation prerequisites and any later G6–G10 sub-gates must be maintained as versioned implementation specifications before work begins. No gate is deemed complete from a proposal alone.

## 8. NSFAS journey

NSFAS is a destination-specific rule book and workflow on the universal Core, not a separate engine. The journey must support the applicable user-facing process from request and eligibility/intake information through document preparation, official handoff/submission, return questions, status tracking, changes, cancellation, expiry and evidence capture.

- Clearly distinguish information gathering, document preparation, user approval, official submission and official outcome.
- The user signs in and performs authenticated actions directly on official NSFAS channels unless a future authorised and verified integration explicitly permits otherwise.
- Pending questions or requests for user return information must be represented as explicit durable task state, with the exact question, source, deadline/expiry and required user response.
- Preserve official references, submission dates and user-provided or official evidence with provenance.
- A handoff that fails or is abandoned must not be recorded as submitted or completed.
- Return choices, changed task details, cancellation, expiry and cleanup must be deterministic, auditable and tested end to end.
- Never imply approval, funding or a successful official outcome without the corresponding official evidence.

## 9. IRR and decision records

The supplied proposal identified **IRR Options A and B** as explicit alternatives. Preserve them as a decision record rather than silently collapsing them or inventing their exact definitions. The exact option wording and selection rationale must be restored from the source proposal before either option is treated as an approved implementation choice.

Any material alternative must record its problem statement, options, consequences, security/privacy implications, dependencies, decision owner, selected option and approval status.

## 10. Platform-wide requirements

- **Reliability:** deterministic state transitions, idempotency, transactional reservations, safe retries, explicit conflict handling and recovery.
- **Audit:** immutable or tamper-evident records for consent, approval, plan versions, external actions, evidence, failures and recovery.
- **Evidence:** provenance and source references; distinguish user assertion from attached document and official confirmation.
- **Freshness:** version and expiry controls for rule books, provider data, official instructions and external references.
- **Security:** least privilege, secret management, validation at boundaries, protected data separation, deletion/retention controls and no credential handling.
- **Cost:** bootstrap and testing remain on free tiers. When a free-tier limit is reached, stop and wait; do not bypass it. No paid upgrade or spending without B's separate explicit approval. Commercial launch economics and paid tiers are a later separate decision.
- **Performance:** response speed is launch-critical. Optimise latency without weakening the one-gate/one-Core architecture, validation, audit or safety.
- **Accessibility:** familiar WhatsApp interaction, plain language, minimal user effort, clear progress and clear next steps.
- **Internationalisation:** destination rule books carry jurisdiction, language, authority and local process differences; do not hardwire South Africa-specific assumptions into the universal Core.

## 11. Delivery and approval discipline

- Work proceeds in dependency order; foundations must pass their exit checks before dependent destinations are activated.
- The current repository is the clean implementation base. Older repository code is not copied blindly; only verified domain knowledge may be rewritten behind the new contracts.
- The architecture and safety constitution are stable. Sector-specific rule books, authorities, channels, workflows and verification methods are extensible.
- Every stage needs written scope, acceptance criteria, tests and evidence.
- No production resource connection, live migration, deployment, feature flag change, queue/DO binding change, scheduled trigger change, live data collection or WhatsApp message without B's separate explicit approval for that exact action.
- No merge without independent review, exact-head CI evidence and B's separate merge approval.
- No spending or paid service upgrade without B's separate explicit approval.
- A roadmap or technical proposal does not itself authorise implementation, migration, merge, deployment, live collection, messaging or spending.

## 12. Current implementation position at the reference baseline

Repository: `mphikeleli1/Mrai-universal-core-`  
Default branch: `main`  
Pinned baseline: `0bdcbec3d87f977403ad6b454c163e56f2c73ed9`

Recorded project position:
- PR #61 usage settlement/recovery/outbox safety was merged; merge commit `d843d781324df409e64e5c6728a445b014bce3d2`.
- PR #64 G1 descriptor/rule-book contracts were merged.
- PR #65 G2 rule-book runtime/freshness gate was merged; runtime was reported byte-identical to the reviewed head. The production evaluator registry was empty and no destination rule book was loaded.
- PR #68 repeating typing indicator was merged and is included in the pinned baseline.
- G3–G10 and N1–N4 were not started at the time of this reference. G3 had been specified; G4/G5 were outlined; N1–N4 remained unstarted.
- No production deployment is independently verified by this reference. Do not infer deployment from a merged PR.

These are historical status notes, not a substitute for checking the live repository and exact current branch before any implementation.

## 13. Open clarification register — separate from the roadmap

The roadmap is usable as the governing project reference while the following details are worked out and recorded in a separate amendment/specification. They must not be silently treated as closed:

1. **Cancellation activation:** cancellation must use the same two-phase common planner and deterministic approval/execution path as other material actions.
2. **Concurrency and stale state:** define exact version/state guards, conflict detection, retry rules and safe user messaging for concurrent updates.
3. **NSFAS lifecycle tests:** cover cancellation, return choices, handoff failure, receipt/reference capture, submission date, task changes, expiry and cleanup end to end.
4. **Completion semantics:** define precisely what a completed interaction means versus completion of the underlying task; only the latter may represent an accomplished external process when its evidence requirements are met.
5. **Backup and key erasure:** specify and prove how deletion/crypto-erasure applies to backups, replicas and key lifecycle, including realistic retention windows.
6. **`handoff_only` ingress/storage:** reconcile the promise of handoff-only processing with any ingress persistence; specify exactly what is stored, for how long, and why.
7. **NSFAS pending-question state:** define creation, maintenance, ownership, expiry and closure of pending user-return questions.
8. **Section-22/source fidelity and IRR wording:** preserve the full legal/technical assumptions and exact IRR Options A/B wording from the original proposal when the source text is available. Do not invent missing legal conclusions or option definitions.

Each item must be resolved with a written decision, tests/evidence where relevant, and review before the corresponding implementation is authorised.

## 14. Status and authority

This document is a project reference, not proof that every destination is implemented or operational. The proposal's closing boundary remains:

> This document remains a proposal for GPT's independent review and B's final approval. It authorises no implementation, migration, merge, deployment, live collection or spending.

B retains final authority. The roadmap does not override the repository's architecture constitution, security requirements or action-specific approval boundaries.
