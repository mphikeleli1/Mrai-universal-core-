# Jobs: Phase-One Decisions and Build Position

**Status:** Documentation only. Records decisions stated by B in conversation on 30-31 December 2026. JOB-010 and JOB-011 were approved by B on 1 January 2027 (see docs/DECISION_LOG.md). Approval evidence (exact wording or reference) is still to be linked for JOB-004 to JOB-009, in line with the Decision Log rules. Nothing here authorises code, migrations, deployment, live collection, messaging or spending.

## 1. Decisions stated by B

| ID | Decision |
|---|---|
| JOB-004 | **Candidate statements are accepted as stated.** mrAI is not a verification agency. It does not ask for proof of, doubt or dispute what a candidate says about themselves (for example a qualification). It never adds a claim the candidate did not make or accept. This applies to the candidate's own claims. The evidence tiers in the roadmap still apply to submissions and official outcomes. |
| JOB-005 | **Old repository: knowledge only.** Domain knowledge from the earlier repository (interview questions, CV rules, source rules, form limits) may be rewritten behind the new contracts. Its code and plumbing (routing, sessions, interpreters, AI calls, queues, approval code, state machines, database setup, message sending) are forbidden and are not to be copied, adapted or re-plugged. |
| JOB-006 | **Help people express their skills through suggestions.** mrAI asks helpful questions and offers options and suggested wording. A free-text answer in the person's own words is always available. Nobody is forced down a fixed path. Suggestions are not added to a profile or CV until the candidate accepts or confirms them. |
| JOB-007 | **No employers in phase one.** No employer registration, portal, fees, placement fees or employer integrations. |
| JOB-008 | **Candidate control.** The candidate approves each specific application and the exact CV used, and is told before anything is sent. The candidate can pause or withdraw at any time, including applications that are queued. |
| JOB-009 | **Real, open vacancies only.** mrAI searches widely across public sources and shows only posts that are genuine and currently open. Stale or closed posts are filtered out, and a post is rechecked before an application is prepared and again before it is sent. The criteria for judging a post genuine and open are not yet specified (see open items). |

Related entries already recorded: JOB-001 (free to candidates, no fees or paid priority), JOB-002 (one WhatsApp number is one user, no helper accounts), JOB-003 (skills description help), UX-001 (plain language).

## 2. Approved by B on 1 January 2027 (decisions only, no build authorised)

| ID | Decision | Status |
|---|---|---|
| JOB-010 | **Plain language enforced in one place.** One message catalogue owned by the Core, one wording rules file, one check at the outbox, and one automated test. The AI gate may identify what needs clarification and propose the meaning or information required. The Core controls the final user-facing message and renders it using approved wording. The AI cannot independently send messages, bypass the Core or perform actions. AI-drafted documents remain private drafts requiring candidate approval. | APPROVED_BY_B |
| JOB-011 | **Position of Jobs in the build order.** Jobs and CV is a destination in the shared Core (Phase C in the Revision 9 sequence), not a separate engine. Jobs follows the roadmap's dependency order: Phase A0, Phase A and Phase B must first meet their approved completion criteria. The following are additional Jobs-specific prerequisites, not replacements for those earlier phases: the plain-language message layer (JOB-010); an approved method for the candidate to approve an application on WhatsApp (typed YES is never approval, and the current channel supports only text and location); and the retention and privacy foundation for any live personal-data collection. | APPROVED_BY_B |

The approved CV intake plan is in docs/JOBS_CV_INTAKE_PLAN.md.

## 3. Open items for Jobs

- Approval method for applications on WhatsApp (see JOB-011).
- How a vacancy is judged genuine and currently open (JOB-009): source provenance, freshness window, duplicate posts across sources, expiry, and the checks required before preparation and before sending. These criteria are not yet specified.
- Whether AI matching or ranking of candidates counts as profiling under POPIA section 58, which counsel must confirm before live use.
- Retention period for stored CVs and profiles, and deletion on request.
- Which public vacancy sources may be used, and under what permissions. A source needs permission where its terms require it.
- The earlier repository is `mphikeleli1/Zweepee-`. Its files `jobOnboarding.js`, `vacancyFeeds.js` and `cvBuilder.js` contain job-domain knowledge that has not yet been fully reviewed. A new developer must obtain authorised read-only access to that repository, or receive reviewed knowledge extracts in this repository. Only domain knowledge may be rewritten. No source code or old plumbing may be reused. The Jobs knowledge record must remain marked incomplete until this review is finished.


## 2A. Early synthetic build exception — JOB-012

**Status:** APPROVED_BY_B on 1 January 2027 (SAST).

B approved the following exact scope in conversation: “Do you explicitly want to amend JOB-011 and move the Jobs/CV build ahead of those phases, authorising me to start a bounded, synthetic-data-only implementation?” B replied: “Yes”.

This amends JOB-011 only to permit the following before A0/A/B:
- Pure Jobs/CV domain helpers and deterministic validation.
- Automated tests using invented synthetic candidate data only.
- Private draft construction in memory, with no persistence or external side effects.
- Documentation and test fixtures needed for this bounded implementation.

It does **not** authorise:
- Registering Jobs in the active interpretation/runtime capability registry.
- Live WhatsApp intake, real candidate data, real CV uploads or storage.
- Database schema or migrations, encryption/key changes, or production connections.
- Vacancy search, employer features, candidate matching/ranking, application sending or portal automation.
- Deployment, live flag changes, external messages, paid services or spending.
- Merge. Independent review, exact-head CI evidence and B's separate merge approval remain required.

JOB-011 remains in force for live destination activation: A0, A and B completion criteria and all Jobs-specific live prerequisites still apply. JOB-012 is an early implementation exception, not a privacy or release waiver.



## 2B. JOB-017 amendment — isolated synthetic persistence only

On 1 January 2027 (SAST), B approved PR #105's consolidated scope for deterministic candidate-to-vacancy matching and synthetic SQLite persistence. This is a narrow amendment to JOB-012 only.

- All seven candidate-matching requirements are retained.
- The matching engine remains pure and separate from storage; match results are never stored and are recomputed on demand.
- Persistence is limited to invented records in an isolated in-memory SQLite test database. The test helper is under tests/ and is not a production repository.
- The supplied retention schedule is recorded in JOB-017 and docs/JOBS_CANDIDATE_MATCHING_AND_RETENTION.md.
- The test store covers owner-scoped access, individual-record deletion and expiry. Candidate deletion behavior beyond that, backup purge timing and legal holds remain open.
- Counsel review is not a project gate for this synthetic-only milestone, as expressly directed by B. This does not waive applicable privacy obligations or approve live personal-data processing.
- No production schema, migration, encryption/key change, production connection, live candidate data, live vacancy fetching, runtime activation, application, employer feature, WhatsApp, deployment, paid service or spending is authorised.

All other JOB-011 and JOB-012 live-use prerequisites and restrictions remain in force.
