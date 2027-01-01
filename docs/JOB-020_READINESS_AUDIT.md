# JOB-020 — readiness audit (initial)

**Status:** IN PROGRESS — read-only repository audit; no runtime, migration, deployment or live-data action.
**Audit base:** `main` at `aed359ea74d896052068df310bde8fca2b118941` (1 January 2027).
**Purpose:** Establish the actual dependency position before connecting Jobs to the live WhatsApp/Core path. This document records evidence, not a release approval.

## 1. Executive result

Jobs' synthetic domain foundations are substantial and JOB-019 is now merged. The live-use prerequisites in JOB-011 are **not yet demonstrated complete**. The next work cannot safely jump directly to live Jobs activation.

The controlling dependency remains the shared roadmap sequence: Phase A0, Phase A and Phase B, plus the Jobs-specific message, approval and privacy requirements. The early synthetic Jobs approvals (JOB-012, JOB-017 and JOB-019) do not waive those live-use gates.

## 2. Evidence observed on the audit base

| Area | Repository evidence | Initial status |
|---|---|---|
| Candidate CV intake/revision | `src/core/jobs/cv-*`, `cv-journey.js`, corresponding tests | Synthetic domain foundation present |
| Interview preparation | `src/core/jobs/interview-journey.js`, tests | Synthetic domain foundation present |
| Vacancy evidence/freshness | `src/core/jobs/vacancy-discovery.js`, `docs/JOBS_VACANCY_DISCOVERY.md` | Deterministic helper present; no live source adapter evidenced |
| Candidate matching | `src/core/jobs/vacancy-matching.js`, tests and synthetic store | Synthetic matching/persistence tests present |
| Application preparation | `src/core/jobs/application-preparation.js`, JOB-018 | Merged; private package only |
| Candidate approval/lifecycle | `src/core/jobs/application-lifecycle.js`, JOB-019 | Merged; synthetic evaluator only; no sender/executor |
| Plain-language layer | `src/core/messages/message-catalogue.js`, wording rules, guard and tests | Core-owned message layer present; Jobs runtime integration still to verify |
| Privacy inventory/erasure | `docs/PRIVACY_DATA_MAP.md`, P2/P4 implementation docs and code | Inventory and erasure/user-control implementation present; runtime activation remains separately controlled |
| Privacy retention (P3) | `docs/PRIVACY_P3_RETENTION.md` | PROPOSED; periods not approved and scheduled retention clock not built |
| Incident readiness (P5) | `docs/PRIVACY_P5_INCIDENT_PROCEDURE.md` | PROPOSED; owner/contact and counsel review incomplete |
| Phase A0 / IRR | `docs/MRAI_REVISION_9_CONTINUITY_RECORD.md`, Decision Log R9 items | Not demonstrated complete; counsel, storage/key design and M1–M6 decisions remain unresolved |
| Phase A government foundation | Revision 9 sequence | G3/G4/G5 and required counsel decisions not evidenced complete |
| Phase B NSFAS | Revision 9 sequence | N1–N4 not evidenced complete |
| Live Jobs activation | JOB-011 / JOB-019 constraints | Not authorised or implemented |

## 3. Blocking findings

1. **Phase A0 is a hard dependency.** The continuity record requires the IRR decision after counsel review, storage/key design, counsel advice, separate M1–M6 specifications/approvals, migration/legacy/backup testing and a separate deployment decision. The Decision Log still marks R9-001 through R9-005 unresolved/proposed/required.
2. **P3 is not complete.** Retention durations are proposals only; a scheduled audited retention mechanism is not evidenced. The P3 document itself says B and counsel have not approved the periods.
3. **P5 is not complete.** The incident procedure is proposed, requires counsel confirmation, and has blank responsible-person/contact fields.
4. **Jobs live runtime is not complete.** The synthetic CV, matching, preparation and lifecycle helpers exist, but the repository evidence does not show a complete Jobs journey registered and safely connected to the live channel/Core.
5. **Vacancy discovery is not live.** The source list is research direction only. Source permission, lawful access, adapters, source provenance and strict SSRF controls must be settled before any automated fetching.
6. **Application execution is not live.** JOB-019 explicitly has no sender or portal executor and always keeps `liveSubmissionAllowed: false`.

## 4. Verification still required

The written build sequence requires actual evidence for `npm ci`, `npm run check` and `npm run test:d1`, with local D1 only. This audit has not run those commands, so it makes no claim that the full current repository checks pass.

The following must be inspected and recorded before declaring A0/A/B complete:
- Exact merged PR/commit evidence and exact-head CI for the Batch A and Batch B foundations.
- Current implementation and test coverage for the AI gate, deterministic Core, rule-book freshness, usage/approval gates and recovery.
- Every migration and personal-data-bearing event payload, including the outstanding event-payload allow-list.
- Actual runtime composition/registration of Jobs and its message catalogue/outbox integration.
- Live provider authentication boundaries and whether the current channel can reliably bind the JOB-019 approval response to the exact candidate/application request.
- Source-by-source access permissions and safe retrieval design.

## 5. Safe next sequence

1. Finish the read-only A0/A/B evidence audit and produce an exact gap list.
2. Resolve the decisions that require B and qualified South African privacy counsel; do not invent legal conclusions or retention periods.
3. Complete approved P3/P5 work and any required A0 storage/key/migration specifications, each with its own tests and approvals.
4. Complete the remaining shared Phase A/Phase B gates in dependency order.
5. Only then integrate Jobs into the runtime, starting with a controlled non-submitting journey and synthetic end-to-end tests.
6. Add approved vacancy sources and controlled application submission/tracking as separately reviewed work packages.
7. Request separate B approvals for production migrations, real candidate data, live Jobs flags/messages, deployment and actual external submissions.

## 6. Explicit non-actions

This audit does not authorise or perform production migrations, deployment, live flag changes, live Jobs registration, real CV collection, vacancy fetching, WhatsApp Jobs messaging, portal navigation, application submission, paid services or spending. The existing WhatsApp channel is not changed.


## 7. Detailed dependency evidence — 1 January 2027

### Shared Core and channel foundations

- **Batch A:** PR #2 is merged at `780715f003dd71f4aa9ae88252521ff339e87765`. Its recorded validation includes `npm ci`, 45/45 Node tests, migration validation and 8/8 isolated local D1 tests. This is historical PR evidence, not a fresh full-suite run on today's main.
- **Batch B:** PR #3 is merged at `1f8391bc01fc81831160e449c6972b47fe72f355`. Its exact PR-head Actions run #51962889172 completed successfully. This establishes the general Green API ingress/outbox foundation; it does not establish Jobs-specific authentication or application approval binding.
- **AI gate / capability catalogue:** the current Worker runtime creates the shared channel runtime and uses the versioned capability catalogue. The catalogue still marks `cv_and_applications` as `intake_only`; its description says document creation and submission are not yet available.
- **Jobs runtime integration:** `src/infrastructure/channel/runtime.js` imports the shared catalogue and generic intake handler, but does not import or register the Jobs CV, vacancy, matching, preparation or lifecycle modules. Those modules remain standalone domain helpers, not an active WhatsApp Jobs journey.
- **UsageGate settlement:** PR #62, “Fix atomic UsageGate cost settlement”, remains open and unmerged at exact head `0f20c060e7b6a81994a2a7a3b1da4fbc44915ebb`. Exact-head Actions run #52736712924 succeeded, but no independent review is recorded. This is an unresolved shared-Core correctness item; it must be reviewed and resolved before declaring the UsageGate foundation fully closed.

### Revision 9 phase status

- **Phase A0 / IRR:** Decision Log entries R9-001 through R9-005 remain unresolved, proposed, not authorised or not evidenced complete. These cover the IRR approach, encrypted payload schema, key management, M1–M6 migrations and counsel decisions C0–C4 plus special information, children's data, retention and handoff-only. The continuity record requires these before later live-data phases.
- **Phase A:** G1 and G2 have merged foundations. G2 is PR #65 at merge commit `18a712f5b55b287aef9b9ea27a3ad3ac94bc8e05`. G3, G4 and G5 are not evidenced complete; the live G3-L gate remains separate.
- **Phase B:** NSFAS N1–N4 are not evidenced complete. No claim is made that Phase B is ready.
- The Revision 9 continuity record is a historical handover and explicitly says repository state must be checked; the Decision Log is the current authority for unresolved decisions.

### Privacy foundation status

- **P1:** PR #88 merged at `71331268ff7977f2e46be0d1dc94e09e83191968`; data map and privacy/log guard tests are present.
- **P2:** PR #90 merged at `2518055412c537dba9083922655c051109d23f12`; migration 0010 and the controlled erasure repository exist. The PR states no live entry point calls `eraseSubject`, and migration 0010 was not applied to the live database.
- **P4:** PR #91 merged at `9d9a07fe87dcc891e549cf65fb697599dcd9fc3d`; migration 0011 and the see/delete command path exist behind `PRIVACY_COMMANDS`, off by default. The PR records that migration 0011 was not applied, the setting was not enabled, and the handler path lacks a full database test. PR #92 adds reviewed SQL copies only; it does not apply either migration.
- **P3:** PR #93 adds a proposal only. Retention periods are not approved and the scheduled audited retention mechanism is not built.
- **P5:** PR #93 adds a proposal only. Information Officer, deputy, contacts and emergency operator are blank; counsel confirmation and a practice exercise remain outstanding.
- Consequently P1/P2/P4 code presence must not be mistaken for live privacy readiness. P3/P5 and the A0 legal/storage decisions remain release blockers for real candidate data.

### Verification boundary

This audit has inspected repository files and GitHub PR/Actions metadata. It has **not** run `npm ci`, `npm run check` or `npm run test:d1` against the current main head. No full-current-main test pass is claimed. No production database, provider, secret, live flag, Worker deployment or WhatsApp traffic was touched.

## 8. Current conclusion

The shared channel is live, but the Jobs destination is not. The CV catalogue entry is still intake-only; the Jobs modules are not registered in the Worker runtime; there is no live vacancy-source adapter or application executor. The hard prerequisites are still Phase A0, remaining Phase A/B gates, approved privacy/retention/incident readiness, real WhatsApp approval binding and resolution of the open UsageGate settlement issue.

The next safe work is not to activate Jobs. It is to close the documented decision and review gaps in dependency order, then build the Jobs runtime integration behind synthetic tests and dormant flags. Every production migration, real-data collection, live Jobs message/flag, deployment and external application submission still requires separate B approval.


## 9. Vacancy-source access findings

The first source-access review distinguishes a public webpage from permission to automate extraction:

| Source | Evidence / access position | Build treatment |
|---|---|---|
| South African Government jobs directory | Official government directory links to the weekly DPSA circular and national department vacancy pages. | Use as a trusted source directory; follow official department links and verify each vacancy at its originating department. |
| DPSA Public Service Vacancy Circular | Official weekly PDF circular. It directs applicants to apply to the advertising department and states DPSA is not responsible for advertisement content. | A candidate-facing source and evidence document. Do not treat the circular alone as proof a post remains open; verify with the advertising department and closing date. |
| Department of Employment & Labour vacancies | Official vacancy listing page exists and directs candidates to the DPSA circular and ESSA. The currently surfaced admin listing showed no items, so availability must be checked at retrieval time. | Source connector must fail closed on empty/unavailable pages; no assumed vacancies. |
| ESSA | Official government employment-services platform linked by gov.za. | Guided handoff unless a supported, authorised data interface is established. |
| Pnet | Current Pnet terms expressly prohibit automated bots, crawlers, scraping and extraction without prior written consent. | No automated access or scraping without written permission or a supported authorised feed. Candidate-facing manual link only meanwhile. |
| Careers24 | Jobseeker terms describe its candidate profile/CV database and transfer of candidate data to employers; no authorised vacancy API or automation permission was established in this review. | Manual link/handoff only until a permitted integration is established. |
| Indeed, LinkedIn, Job Mail and CareerJunction | No supported API/feed or automation permission established in this review. | No crawler. Keep as manual discovery/handoff sources until access is confirmed. |

### Source integration rule

A source being named in the Jobs roadmap is not evidence of an API, licence, permission to scrape, or permission to redistribute vacancy content. Every automated connector must have a documented supported access method, host allowlist, redirect and response-size limits, source attribution, freshness checks, and a path back to the employer's official application page. Job boards and recruiter listings remain unverified until independently confirmed at the employer or public authority.

This review does not yet implement a live connector and does not claim broad vacancy coverage. It prevents the build from violating source terms or representing unverified leads as verified vacancies.
