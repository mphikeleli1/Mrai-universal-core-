# Privacy P3: How Long We Keep Things

**Status:** PROPOSED. Documentation only. B asked for this to be written on 1 January 2027 but has not yet approved the periods in the Decision Log. It authorises no code, migration, deployment, live data collection or scheduled job.

**Not legal advice.** Every item marked COUNSEL needs review by a qualified South African privacy lawyer before it is relied on.

## 1. What the law says

POPIA sets no fixed retention period. Records are kept only as long as needed for the purpose they were collected for, or longer where the person has agreed, for example to be considered for future roles. Guidance for job-applicant CVs says they should not be kept indefinitely after an application fails unless the person gave specific consent. Our periods below are therefore our own proposals, for B and COUNSEL to set.

## 2. Proposed periods

| What is kept | Proposed period | Then |
|---|---|---|
| Chat message bodies and our replies | 90 days | Content blanked using the P2 erase function |
| CV files and the details taken from them | While the person is active. 12 months after their last activity | Blanked after a plain-language warning first |
| Job matches and applications we submitted for the person | 24 months | Content blanked. A non-content record stays |
| One-time delete codes | 10 minutes to use. Hash cleared once erasure is done | Already built in P4 |
| Saved name | Until the person asks to forget it | Already built |
| Non-content audit facts (who, what kind of action, when, outcome) | To be set by B and COUNSEL | Never hold message text |

Every person is told these periods before sending a CV. A person can ask for deletion at any time using the P4 delete command, which always overrides the periods above.

## 3. How it would work (later work, not built here)

- One scheduled job, run by the existing sweeper, finds content past its period and erases it through the same P2 path that the P4 delete command uses. There is no second deletion route.
- The job is switched off by default behind its own setting. It changes nothing live until B approves enabling it.
- Each run records only counts and dates, never content.
- A warning message goes to the person before a CV is erased for inactivity, with a way to keep it.

## 4. Not decided here

- Whether AI matching counts as profiling under POPIA section 58 (COUNSEL).
- Special personal information and children. The design stays: do not ask for it, and do not store it beyond the task if a person volunteers it (COUNSEL).
- Where data sits and which outside providers handle it, and the section 72 answer for each (B, COUNSEL).
- Backups and copies held by WhatsApp or on a person's own device are outside erasure. Deletion claims must not go beyond what can be shown.

## 5. Gate

No live CV, profile or document collection from a real person until this plan, P5, and counsel's review of the delete and retention wording are complete and B has approved each.
