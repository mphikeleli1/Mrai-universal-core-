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


## JOB-012 — synthetic-only CV draft foundation

- **Date opened:** 1 January 2027 (SAST)
- **Status:** IN_PROGRESS — first bounded implementation slice committed; full Jobs journey not complete.
- **Scope:** Pure in-memory CV draft construction, deterministic input bounds, candidate-claim preservation, and tests using invented synthetic data only.
- **B's explicit start approval:** B replied “Yes” on 1 January 2027 (SAST) to the exact question authorising amendment of JOB-011 and a bounded synthetic-data-only implementation. See JOB-012 in `docs/DECISION_LOG.md`.
- **Repository / branch:** `mphikeleli1/Mrai-universal-core-` / `feat/jobs-cv-synthetic-foundation`.
- **Starting commit:** `486430eabd8ce8729976f0cee2decb5c7715efc0`.
- **Commits so far:** `53ce067d2e3f69f0a2761e15f229f6a7a63d7a8a` (pure draft builder); `bebf214d190c540f542b5a089a1efb611c5d4a34` (tests); `9225770fed0b5e1719b48d7fcb4a45bfdb797f24`, `bb575209cd7fd9571693823322e879112e4c9130`, `3977755996b1eb9846dd0ceb318fed2510d24703` (approval and scope records).
- **Implementation:** Added `src/core/jobs/cv-draft.js`. It builds an immutable private draft from candidate-provided name, work-history statements, education and skills, and renders that draft as plain text for candidate review. Candidate statements are preserved. Suggested skills are included only when explicitly accepted. It has no persistence, logging, messaging, vacancy, employer, approval or submission capability.
- **Tests:** Added `tests/jobs-cv-draft.test.js`. Executed `node --test tests/jobs-cv-draft.test.js` with Node v22.16.0 in an isolated local test directory using the exact source and test contents committed above: 8 passed, 0 failed.
- **Not run:** Full repository test suite, migration validation and exact-head CI. No claim of full-suite PASS.
- **Independent review:** Not yet performed. No Claude PASS claimed.
- **Merge approval:** Not requested or granted.
- **Migration / deployment / live actions:** None. No real candidate data, uploads, WhatsApp messages or runtime activation.
- **Next dependency:** Run exact-head repository CI, perform adversarial review of the pure helper and obtain independent review before any merge approval is considered.


## Dated correction — JOB-012 test-count record — 1 January 2027 (SAST)

This correction supplements, and does not erase, the earlier JOB-012 entry above. The earlier “8 passed” figure is not accepted as the correct count for the current test file. The current `tests/jobs-cv-draft.test.js` contains 14 test cases. The focused command is `node --test tests/jobs-cv-draft.test.js` (Node.js v22.16.0). The corrected exact-head run and its commit SHA will be recorded in a further dated evidence entry after the updated branch CI completes; no PASS is claimed here.


## JOB-012 follow-on — pure CV intake sequencer

- **Date:** 1 January 2027 (SAST)
- **Status:** IN_PROGRESS — implementation prepared; CI and independent review pending.
- **Scope:** Add one pure helper that selects the next approved CV-intake stage from explicit Core-owned completion flags, with synthetic-only unit tests and a dated documentation note.
- **Approval basis:** Existing JOB-012 synthetic-only approval and B's “Go” to proceed with the bounded next slice in this conversation.
- **Branch:** `feat/jobs-cv-intake-sequencer`.
- **Implementation:** `src/core/jobs/cv-intake.js`; stable outputs are `name`, `work_history`, `education`, `skills`, and `review`. It does not author message text or perform side effects.
- **Tests:** `tests/jobs-cv-intake.test.js` uses invented synthetic progress flags only. Exact-head CI result to be added after verification.
- **Non-goals:** No runtime registration, WhatsApp, real candidate data, persistence, uploads, vacancy search, matching, applications, migrations, deployment, paid services or spending.
- **Review / merge:** Not yet independently reviewed; no merge approval requested or granted.


## Dated correction — JOB-012 CV intake sequencer approval evidence — 1 January 2027 (SAST)

This correction supplements, and does not erase, the earlier JOB-012 follow-on entry.

- **Exact proposal from the assistant:** “The next safe step is a synthetic CV-intake flow: a pure helper that determines the next question in the approved sequence—name, work history, education and skills—while preserving free-text answers and requiring acceptance of suggestions. That fits JOB-012's existing synthetic-only boundary. It will not connect to WhatsApp, store real CVs or activate Jobs in mrAI. I’ll keep the work to that boundary and bring you the PR for review and merge approval.”
- **Proposal timestamp:** 1 January 2027, 13:19:10 SAST.
- **B's exact reply:** “Go”
- **Reply timestamp:** 1 January 2027, 13:19:34 SAST.
- **Scope determination:** The proposal explicitly authorised the pure synthetic CV-intake sequencer described in PR #96. B's “Go” accepted that bounded proposal. This is start/scope approval only, not merge approval or deployment approval.
- **Implementation clarification:** The approved intake plan groups “Education and skills” in one plan step. This sequencer represents that content as two deterministic sub-stages, `education` then `skills`, so each section requires its own explicit completion flag. It does not add new CV content or change the approved information categories.
- **Remaining boundaries:** The plan's Start step and the candidate's ability to pause, change or delete answers are not implemented by this slice and remain future requirements.
- **Exact implementation commit reviewed initially:** `9ee3e6266e0da60006b59556a47816040453fca3`. Its Batch A validation workflow run #557 (run ID `53131286472`) completed successfully on 1 January 2027; core checks and isolated local D1 tests passed. This result applies to that exact commit only. A subsequent documentation correction creates a new head and requires fresh exact-head CI and independent review.


## JOB-012 follow-on — candidate-controlled CV intake

- **Date:** 1 January 2027 (SAST)
- **Status:** IN_PROGRESS — implementation prepared; tests and independent review pending.
- **Scope:** Synthetic-only pure in-memory CV journey controls: start stage, pause/resume, change/delete individual answers, explicit section completion and review-readiness guard.
- **Approval basis:** B's explicit “Yes” to the bounded candidate-controls implementation proposal in this conversation.
- **Non-goals:** No message rendering/catalogue changes, runtime registration, WhatsApp, real candidate data, persistence, uploads, vacancy search, matching, applications, migrations, deployment, paid services or spending.
- **Implementation:** `src/core/jobs/cv-intake-controls.js`; tests in `tests/jobs-cv-intake-controls.test.js`.
- **Review / merge:** Not yet independently reviewed; no merge approval requested or granted.

## Dated correction — JOB-012 candidate-controlled CV intake approval evidence — 1 January 2027 (SAST)

This append-only correction supplements, and does not erase, the earlier JOB-012 candidate-controlled CV intake entry.

- **B's exact recovered reply:** “Go”.
- **Reply timestamp:** 1 January 2027, 14:06:35 SAST (12:06:35 UTC).
- **Assistant proposal:** The exact proposal immediately preceding this reply could not be recovered verbatim from the accessible conversation history. No reconstructed wording is presented as an exact quote.
- **Evidence limitation:** The reply is evidence that B authorised proceeding with the bounded candidate-controlled CV intake work discussed immediately beforehand, but the missing verbatim proposal means the precise approved wording cannot be independently reproduced from this record. This limitation remains open for reviewer assessment.
- **Approval boundary:** This records start/scope approval only. It is not merge approval, deployment approval, migration approval or approval for live actions.
- **No implementation or runtime changes:** This correction changes documentation only; it does not authorise or perform any merge, deployment, migration, production setting change or live action.


## Dated correction — JOB-012 private CV review-preparation scope confirmation — 1 January 2027 (SAST)

This append-only correction records B's explicit confirmation that PR #98's bounded private CV review-preparation slice is covered by JOB-012. It does not alter earlier entries or invent an earlier approval.

- **Assistant's exact scope question:** “Do you confirm PR #98's private CV review-preparation work was covered by JOB-012?”
- **Question timestamp:** 1 January 2027, immediately before B's reply at 14:29:20 SAST.
- **B's exact reply:** “Confirmed.”
- **Reply timestamp:** 1 January 2027, 14:29:20 SAST (12:29:20 UTC).
- **Scope confirmation:** B confirms that the private CV review-preparation work in PR #98 is within the existing JOB-012 synthetic-only work package. This is scope confirmation for this bounded slice; it is not merge approval, deployment approval, migration approval or approval for live actions.
- **Assistant's previously stated slice:** “turn the candidate's completed CV answers into a private draft they can review.”
- **Exact PR head before this correction:** `fb9df013763397220df8caddf1446b328bd1492a`.
- **Existing exact-head CI evidence:** Workflow run #53137530562 completed successfully on that earlier head. That result does not apply to the new head created by this correction and the additional test.
- **Synthetic-only boundary:** Invented test data only. No persistence, logging, uploads, runtime/WhatsApp integration, vacancy search, matching, applications, submission, employer features, migrations, deployment, live data or spending.
- **Additional safety test:** Added a case where the session's name-completion flag is true but the name answer is missing; preparation must fail safely.
- **Next dependency:** Run CI on the updated exact PR head and obtain independent review of that exact head before requesting merge approval.


## JOB-012 follow-on — private CV review response

- **Date:** 1 January 2027 (SAST)
- **Status:** IN_PROGRESS — implementation prepared; exact-head CI and independent review pending.
- **Scope:** A pure in-memory helper that interprets only the explicit candidate responses `confirm_correct` or `request_changes` against a draft awaiting private review.
- **Approval basis:** Existing JOB-012 synthetic-only approval; this is a bounded pure helper and test using invented data only.
- **Implementation:** `src/core/jobs/cv-review-decision.js`. It validates the draft through the existing private renderer and returns the exact rendered text with a review outcome. Confirmation means only that the candidate confirmed the private draft text; it does not approve an application, sending, storage or any external action.
- **Tests:** `tests/jobs-cv-review-decision.test.js` covers confirmation, changes requested, invalid/ambiguous responses, invalid draft state and the no-submission boundary.
- **Non-goals:** No runtime registration, WhatsApp, real candidate data, persistence, uploads, vacancy search, matching, applications, employer features, migrations, deployment, paid services or spending.
- **Review / merge:** Not yet independently reviewed; no merge approval requested or granted.



## JOB-012 follow-on — bind CV review response to supplied displayed text

- **Date:** 1 January 2027 (SAST)
- **Status:** IN_PROGRESS — implementation prepared; exact-head CI and independent review pending.
- **Scope:** Require the Core caller to supply the exact text it presented for private CV review; reject a response if that text differs from the current rendered draft.
- **Approval basis:** Existing JOB-012 synthetic-only approval and B's “Go” to continue with the next bounded CV review safety step.
- **Branch:** `feat/jobs-bind-cv-review-to-displayed-text`.
- **Implementation:** `src/core/jobs/cv-review-decision.js` now requires `displayedText` and checks byte-for-byte equality with the current private draft rendering before recording either explicit response.
- **Tests:** `tests/jobs-cv-review-decision.test.js` covers matching text, missing/altered text, explicit response validation, invalid draft state and no-submission boundary, using invented data only.
- **Important boundary:** This pure helper cannot prove that a message was actually delivered or seen. The future Core integration must source `displayedText` from the exact successfully presented, Core-owned review message. This slice does not implement that integration.
- **Non-goals:** No runtime registration, WhatsApp, real candidate data, persistence, uploads, vacancy search, matching, applications, employer features, migrations, deployment, paid services or spending.
- **Review / merge:** Not yet independently reviewed; no merge approval requested or granted.

## JOB-012 follow-on — candidate-requested private CV revision

- **Date:** 1 January 2027 (SAST)
- **Status:** IN_PROGRESS — implementation prepared; exact-head CI and independent review pending.
- **Scope:** Prepare a replacement private CV draft from candidate-supplied revised answers, only after the explicit `request_changes` response.
- **Approval basis:** B's “Go” to continue with the next small Jobs-only step, after the assistant stated the bounded scope: a new private draft from candidate-requested corrections, without changing the original answers or authorising submission.
- **Branch:** `feat/jobs-private-cv-revision`.
- **Implementation:** `src/core/jobs/cv-revision.js` validates the current private draft, requires the exact `request_changes` response, builds a new draft from supplied revised candidate data and renders it for another private review.
- **Tests:** `tests/jobs-cv-revision.test.js` uses invented data only; exact-head CI pending.
- **Non-goals:** No runtime registration, WhatsApp, real candidate data, persistence, uploads, vacancy search, matching, applications, employer features, migrations, deployment, paid services or spending.
- **Review / merge:** Independent review and exact-head CI pending; no merge approval requested or granted.


## JOB-012 milestone — complete synthetic private CV candidate journey

- **Date:** 1 January 2027 (SAST)
- **Status:** IMPLEMENTATION PREPARED — exact-head CI and independent review pending.
- **Scope:** Orchestrate the complete candidate-controlled CV journey using the existing bounded intake, private draft, exact-text review and revision helpers.
- **Implementation:** `src/core/jobs/cv-journey.js` provides immutable journey transitions for start, answer, explicit section completion, pause/resume, answer deletion, private draft preparation, exact displayed-text review, repeated candidate-requested revisions and final candidate confirmation.
- **Tests:** `tests/jobs-cv-journey.test.js` covers the complete path from start to confirmation, repeated revisions, pause/resume, correction/deletion, empty-section completion, exact-text binding, invalid transitions, immutable prior states and private-only boundaries. Synthetic examples only.
- **Meaning of confirmation:** `CANDIDATE_CONFIRMED_PRIVATE` means only that the candidate confirmed the current private CV text supplied as displayed. It does not authorise sending, storage, vacancy matching, applications or submission.
- **Integration boundary:** The future Core caller must pass the exact Core-owned review text successfully presented to the candidate and candidate-supplied revised answers. These pure helpers cannot prove message delivery or identity/authentication.
- **Non-goals:** No runtime registration, WhatsApp, real candidate data, persistence, logging, uploads, vacancy search, matching, applications, employer features, migrations, deployment, paid services or spending.
- **Review / merge:** No independent review or merge approval requested or granted.


## JOB-013 milestone — private interview preparation journey

- **Date opened:** 1 January 2027 (SAST)
- **Status:** IN_PROGRESS — implementation opened; exact-head CI and independent review pending.
- **B's explicit start approval:** The assistant proposed “one substantial Interview Preparation milestone, jobseeker side only”; B replied “Go” to start that proposed scope. See JOB-013 in `docs/DECISION_LOG.md`.
- **Scope:** Pure in-memory jobseeker interview preparation: target role and interview format, fixed general question set, candidate-written answers, retained prior attempts, practice tracking, pause/resume, explicit skip/reopen, progress, completion and a private practice guide.
- **Implementation:** `src/core/jobs/interview-journey.js`.
- **Tests:** `tests/jobs-interview-journey.test.js`, using invented examples only.
- **Honesty boundary:** Questions and guidance are fixed and general. This milestone does not claim role-specific vacancy research, AI coaching, interview outcome prediction or professional advice. Candidate answers are not rewritten or embellished.
- **Non-goals:** No runtime registration, WhatsApp, real candidate data, persistence, logging, uploads, vacancy search, matching, applications, employer features, migrations, deployment, paid services or spending.
- **Review / merge:** Exact-head CI and independent review pending; no merge approval requested or granted.


## JOB-014 milestone — synthetic vacancy discovery and evidence evaluation

- **Date opened:** 1 January 2027 (SAST)
- **Status:** IN_PROGRESS — implementation prepared; exact-head CI and independent review pending.
- **B's explicit start approval:** The assistant proposed “Broad job-vacancy discovery and verification — jobseeker side only”; B replied “Go”. See JOB-014 in `docs/DECISION_LOG.md`.
- **Scope:** Pure deterministic evaluator for synthetic vacancy evidence: strict input validation, official-source authority marker, 24-hour freshness, open/closed/expired/suspicious classification, possible duplicate grouping without merging/deleting, transparent report counts and incomplete-coverage marker.
- **Implementation:** `src/core/jobs/vacancy-discovery.js`.
- **Tests:** `tests/jobs-vacancy-discovery.test.js`, synthetic vacancy records only.
- **Source research and boundary:** `docs/JOBS_VACANCY_DISCOVERY.md` records South African public source categories and explicitly leaves automated access disabled pending terms/permission review. The helper cannot prove that a source adapter fetched a page or independently establish source ownership.
- **Non-goals:** No live search, scraping, external API/connector, runtime registration, real candidate data, persistence, candidate matching/ranking, applications, employer features, migrations, deployment, paid services or spending.
- **Review / merge:** Exact-head CI and independent review pending; no merge approval requested or granted.


## JOB-014 policy decision — vacancy freshness windows

- **Date:** 1 January 2027 (SAST)
- **Decision:** B approved JOB-015: checks less than 24 hours old can support verified-open status; checks 24 through 72 hours old require rechecking; checks older than 72 hours are unverified leads until rechecked; passed closing dates are expired.
- **B's exact approval:** “Ok...approved.”
- **Implementation:** Updating the synthetic evaluator, boundary tests and vacancy-discovery documentation on `feat/jobs-vacancy-discovery-verification`.
- **Approval boundary:** Product-policy approval only. No live source integration, candidate-facing activation, merge, deployment, external fetching or spending is authorised.


## JOB-016 — expiry precedence correction

- **Date:** 1 January 2027 (SAST)
- **Change:** Expiry now determines the primary status before closed/suspicious classifications. Fee and credential warnings are preserved separately.
- **Regression coverage:** Expired + closed, expired + fee request, and expired + sensitive credential request.
- **Status:** Implemented on PR #104; exact-head CI and independent re-review pending.



## JOB-017 — candidate-to-vacancy matching with isolated synthetic persistence

- **Date opened:** 1 January 2027 (SAST)
- **Status:** IN_PROGRESS — implementation prepared on a feature branch; exact-head CI and independent review not yet completed.
- **B's explicit start approval:** B replied “Approved” to the consolidated PR #105 scope retaining all seven matching requirements and adding synthetic SQLite test persistence and the supplied retention schedule. See JOB-017 in docs/DECISION_LOG.md.
- **Repository / branch:** mphikeleli1/Mrai-universal-core- / feat/jobs-candidate-vacancy-matching-persistence.
- **Starting commit:** b419bdaa304b6fc3696494a0f2fd67fb1379c16f (PR #104 merge commit on main).
- **Matching implementation:** src/core/jobs/vacancy-matching.js. Pure deterministic exact-normalised comparison; fixed published weights and thresholds; explicit matched/missing reasons; mandatory blockers for missing required qualifications and insufficient minimum experience; deterministic ordering; vacancy evidence kept separate from candidate fit; no AI, application preparation or stored match results.
- **Matching tests:** tests/jobs-vacancy-matching.test.js, synthetic fixtures only.
- **Synthetic persistence implementation:** tests/helpers/jobs-synthetic-store.js uses a caller-supplied isolated SQLite database. Tests use an in-memory SQLite database; owner-scoped read/update/delete operations and record-by-record expiry are covered. No production adapter, schema or migration is created.
- **Retention tests:** tests/jobs-synthetic-store.test.js covers 30-day CV intake, 12-calendar-month private CV drafts, at most three earlier CV versions, 90-day interview practice, 72-hour maximum vacancy-evidence retention, 12-calendar-month metadata-only audit logs and deletion/expiry records, no match-result persistence, owner isolation, individual deletion and expiry purge.
- **Documentation:** docs/JOBS_CANDIDATE_MATCHING_AND_RETENTION.md records scoring, evidence boundaries, retention and unresolved deletion/backup/legal-hold decisions.
- **Approval boundary:** JOB-017 narrowly amends JOB-012 to permit isolated synthetic SQLite test persistence only. No production persistence, migration, live data, runtime activation, vacancy fetching, application, WhatsApp, deployment, spending or paid service is authorised.
- **Tests / CI:** Not yet verified on the exact branch head. No PASS is claimed.
- **Independent review / merge:** Not yet performed or approved. B's separate merge approval remains required.


### JOB-017 follow-up — expiry and payload enforcement — 1 January 2027 (SAST)

- **Change:** Reads and activity updates now fail closed at `expires_at <= now`; an expired record cannot be read or renewed before purge.
- **Payload rules:** Exact schemas are enforced for all seven record types. Audit/deletion metadata is restricted to bounded identifiers, enumerated values and canonical timestamps. Unexpected fields, free text, CV content and match-result data are rejected.
- **Regression coverage:** Read and touch immediately before, exactly at and after expiry; expired-record non-renewal; invalid payloads for each record type; attempted match-result field injection; CV/free-text rejection in audit and deletion metadata.
- **Earlier CV versions:** Latest three only per owner; each expires 12 calendar months after its own last activity.
- **Scoring documentation:** Experience is all-or-nothing (15 or 0); skills and qualifications remain proportional.
- **Status:** Implementation and documentation corrections committed on PR #105. Exact-head CI for the corrected commit is pending; no PASS is claimed until GitHub reports success on that exact head.
- **Independent review / merge:** Independent review status remains subject to B's decision; no merge or deployment approval is granted.


## JOB-018 — synthetic private candidate application preparation

- **Date opened:** 1 January 2027 (SAST)
- **Status:** IMPLEMENTATION PREPARED — exact-head CI and independent review pending.
- **B's explicit start approval:** B replied “Yes...go” to the proposed substantial Candidate Application Preparation milestone. See JOB-018 in `docs/DECISION_LOG.md`.
- **Scope:** Pure deterministic preparation of a private application package from a selected vacancy, candidate-confirmed CV, candidate-written application answers and candidate-supplied cover-letter statements.
- **Implementation:** `src/core/jobs/application-preparation.js` re-evaluates supplied vacancy evidence at the operation time, requires fresh `VERIFIED_OPEN` status and an HTTPS application URL, requires exact-text candidate confirmation of the current CV, rejects unknown/duplicate question IDs, identifies missing required answers and composes a fixed cover-letter template without adding candidate claims. The package can be rendered and reviewed against exact displayed text.
- **Tests:** `tests/jobs-application-preparation.test.js`, synthetic fixtures only. Exact-head CI must be verified before any PASS is claimed.
- **Meaning of package confirmation:** Confirms only the private package. Submission remains `NOT_SUBMITTED` and requires a separate authenticated, candidate-specific approval method.
- **Non-goals:** No real candidate data/CVs, live vacancy fetching, external form navigation, browser automation, uploads, application submission, employer features, WhatsApp, runtime registration, production persistence, migrations, deployment, paid services or spending.
- **Review / merge:** Independent review and exact-head CI pending; no merge approval requested or granted.


## JOB-019 — candidate-authorised application lifecycle (synthetic-only)

- **Date opened:** 1 January 2027 (SAST).
- **Status:** IMPLEMENTATION IN PROGRESS — exact-head CI and independent review pending.
- **B's start approval:** “Yes”; scope and the candidate-specific WhatsApp approval decision are recorded in `docs/DECISION_LOG.md`.
- **Branch:** `feat/jobs-candidate-authorised-submission-tracking`.
- **Implementation:** `src/core/jobs/application-lifecycle.js` contains the synthetic approval request, simulated inbound-reply evaluator, final vacancy/approval recheck and immutable lifecycle reducer.
- **Approval rule:** Exact trimmed `approved` from the E.164 number bound to the request, after request creation and strictly before explicit expiry, for the exact current package and candidate/application. `YES`, extra wording, wrong number, expiry and package changes are rejected. No live WhatsApp message is sent.
- **Lifecycle:** Candidate-owned request/approval/pause/resume/queue/cancel/withdraw actions; withdrawal invalidates approval and queued work; duplicate action IDs are idempotent and conflicting reuse is rejected; outcomes carry `VERIFIED`, `CANDIDATE_REPORTED` or `SIMULATED` evidence labels.
- **Tests:** `tests/jobs-application-lifecycle.test.js`, invented synthetic data only.
- **Documentation:** `docs/JOBS_APPLICATION_LIFECYCLE.md`; JOB-011 wording/open items updated in `docs/JOBS_PHASE_ONE_DECISIONS.md`.
- **Safety boundary:** The final evaluator can return only simulated-handoff readiness and always reports live submission disabled. No sender, portal executor, runtime registration, production persistence/schema/migration, live vacancy access, real candidate data, WhatsApp, deployment, paid service or spending.
- **Review / merge:** Exact-head CI and independent review pending. No merge approval requested or granted.

- **CI correction:** Initial exact-head run exposed over-escaped E.164 and UTC timestamp regexes in the new helper; corrected in commit `388b4849771eb49a5dade33535d7e7234164a089`. Fresh exact-head CI is pending.
