# Jobs: Phase-One Decisions and Build Position

**Status:** Documentation only. Records decisions stated by B in conversation on 30-31 December 2026. Approval evidence (exact wording or reference) is still to be linked for each entry, in line with the Decision Log rules. Nothing here authorises code, migrations, deployment, live collection, messaging or spending.

## 1. Decisions stated by B

| ID | Decision |
|---|---|
| JOB-004 | **Candidate statements are accepted as stated.** mrAI is not a verification agency. It does not ask for proof of, doubt or dispute what a candidate says about themselves (for example a qualification). It never adds a claim the candidate did not make or accept. This applies to the candidate's own claims. The evidence tiers in the roadmap still apply to submissions and official outcomes. |
| JOB-005 | **Old repository: knowledge only.** Domain knowledge from the earlier repository (interview questions, CV rules, source rules, form limits) may be rewritten behind the new contracts. Its code and plumbing (routing, sessions, interpreters, AI calls, queues, approval code, state machines, database setup, message sending) are forbidden and are not to be copied, adapted or re-plugged. |
| JOB-006 | **Help people express their skills through suggestions.** mrAI asks helpful questions and offers options and suggested wording. A free-text answer in the person's own words is always available. Nobody is forced down a fixed path. Suggestions are not added to a profile or CV until the candidate accepts or confirms them. |
| JOB-007 | **No employers in phase one.** No employer registration, portal, fees, placement fees or employer integrations. |
| JOB-008 | **Candidate control.** The candidate approves each specific application and the exact CV used, and is told before anything is sent. The candidate can pause or withdraw at any time, including applications that are queued. |
| JOB-009 | **Real, open vacancies only.** mrAI searches widely across public sources and shows only posts that are genuine and currently open. Stale or closed posts are filtered out, and a post is rechecked before an application is prepared and again before it is sent. |

Related entries already recorded: JOB-001 (free to candidates, no fees or paid priority), JOB-002 (one WhatsApp number is one user, no helper accounts), JOB-003 (skills description help), UX-001 (plain language).

## 2. Proposals (not approved)

| ID | Proposal | Status |
|---|---|---|
| JOB-010 | **Plain language enforced in one place.** One message catalogue owned by the Core, one wording rules file, one check at the outbox, and one automated test. The AI never writes free text to users; it returns a meaning and the Core selects the sentence. AI-drafted documents such as a tailored CV are private drafts that need the candidate's approval. | PROPOSED |
| JOB-011 | **Position of Jobs in the build order.** Jobs and CV is a destination in the shared Core (Phase C in the Revision 9 sequence), not a separate engine. Proposed prerequisites: the plain-language message layer (JOB-010); an approved method for the candidate to approve an application on WhatsApp (typed YES is never approval, and the current channel supports only text and location); and the retention and privacy foundation for any live personal-data collection. | PROPOSED |

## 3. Open items for Jobs

- Approval method for applications on WhatsApp (see JOB-011).
- Whether AI matching or ranking of candidates counts as profiling under POPIA section 58, which counsel must confirm before live use.
- Retention period for stored CVs and profiles, and deletion on request.
- Which public vacancy sources may be used, and under what permissions. A source needs permission where its terms require it.
- Parts of the earlier repository's job knowledge that were not fully read (the end of `jobOnboarding.js`, `vacancyFeeds.js` and `cvBuilder.js`) must be recovered before the knowledge note is called complete.
