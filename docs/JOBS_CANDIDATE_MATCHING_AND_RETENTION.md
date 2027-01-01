# Jobs candidate-to-vacancy matching and synthetic retention

## Purpose and scope

This milestone adds a deterministic jobseeker-side comparison between candidate-provided CV/profile facts and structured vacancy requirements. It also adds persistence tests in an isolated in-memory SQLite database using invented records only.

The matching engine is separate from storage. It has no database dependency and returns a fresh result for each call. Match results are never stored.

## Matching inputs

Candidate input is limited to a synthetic/caller-supplied candidate ID, candidate-stated skills and qualifications, candidate-stated total years of experience, current location, preferred locations, preferred work arrangements (onsite, hybrid or remote), and preferred employment types.

Vacancy input is limited to vacancy ID, title, employer and location; work arrangement and employment type; required and preferred skills; required qualifications and minimum experience; and evidence status from the existing vacancy-evidence evaluator.

The engine accepts only explicit structured inputs. It does not use AI, fuzzy semantic inference, external research, or hidden profile enrichment. Text comparison uses Unicode-normalised, case-insensitive exact matching. It does not infer equivalent qualifications or skills.

## Match categories and transparent score

- **STRONG_MATCH:** score of 85–100 and no mandatory blocker.
- **POSSIBLE_MATCH:** score of 50–84 and no mandatory blocker.
- **POOR_MATCH:** score below 50, or a mandatory qualification/experience blocker.

The fixed 100-point weighting is:
- Required skills: 40
- Preferred skills: 10
- Required qualifications: 25
- Minimum experience: 15
- Location: 5
- Work arrangement: 3
- Employment type: 2

Within required skills, preferred skills and required qualifications, points are proportional to the exact items matched. Experience points are all-or-nothing: the full 15 points are awarded only when the candidate meets the minimum experience; otherwise zero points are awarded. Location, work arrangement and employment type are each all-or-nothing. Empty requirement groups receive their full neutral weight. A missing required qualification or insufficient minimum experience is a hard blocker and results in POOR_MATCH even if the arithmetic score is high. Missing required skills reduce the score and are named explicitly, but are not automatically treated as a legal or absolute blocker.

Every result includes matched/missing items, experience, location, work arrangement, employment type, blocking requirements, the score explanation and the source-evidence label. Sorting is deterministic: match category, verified-open evidence, score, then vacancy ID.

These are transparent screening aids, not hiring decisions, probability estimates or guarantees. The score is not a statistical model and has not been calibrated against hiring outcomes. Candidate claims are accepted as supplied and are not independently verified or embellished.

## Vacancy evidence is separate from fit

A candidate can be a strong fit for an unverified vacancy, but that does not make the vacancy verified or open:
- VERIFIED_OPEN can be presented as verified open, subject to the existing evidence policy.
- RECHECK_REQUIRED remains explicitly stale pending recheck.
- UNVERIFIED_LEAD remains a lead, not a confirmed opening.
- CLOSED, EXPIRED and SUSPICIOUS are never presented as open.

Matching never changes evidence status, fetches vacancy pages, or proves source authority. Application preparation remains false. A future application requires a separate candidate-specific approval of the exact CV and application.

## Synthetic persistence added

The storage helper is intentionally located under tests/ and accepts a caller-provided isolated SQLite database. Tests use DatabaseSync(':memory:') and invented records. This is a test persistence implementation, not a production repository, runtime integration or production schema. No migration file or production database was changed.

The test store enforces owner-scoped reads, retention updates and individual deletion. Reads and activity updates refuse records at or after the exact expiry timestamp, even if the purge has not run. Activity cannot revive an expired record. Tests cover the instant immediately before expiry, the exact deadline and after it. Every record type has an exact payload schema; unexpected fields and free-form audit/deletion values are rejected. Match-result fields cannot be smuggled into another record type.

| Data type | Retention rule implemented in test store |
|---|---|
| In-progress CV answers | 30 days after last activity |
| Confirmed private CV draft | 12 calendar months after last activity, or earlier individual deletion |
| Earlier CV versions | At most the latest three earlier versions per owner; each expires 12 calendar months after last activity |
| Interview practice answers | 90 days after last activity |
| Vacancy evidence | 72 hours after the source check; the existing 24–72 hour freshness/recheck classification remains separate |
| Match results | Never stored; recomputed on demand |
| Security and audit logs | 12 calendar months from creation; metadata only, no CV content |
| Deletion and expiry records | 12 calendar months; IDs and dates only |

The 72-hour vacancy-evidence retention is the maximum test-store retention window and does not extend or override the existing vacancy freshness policy: less than 24 hours may qualify as fresh, 24 through 72 hours requires recheck, and over 72 hours is an unverified lead.

## Explicit limitations and unresolved design decisions

- The SQLite helper proves isolated synthetic persistence behavior only. It is not connected to the mrAI runtime or any live database.
- Owner scoping is tested with synthetic owner IDs. Production authentication, authorization, encryption, key management and access-control integration are not implemented.
- No production migration, schema rollout, backup operation or real-data purge is included.
- Candidate deletion behavior beyond individual-record deletion, backup purge timing, legal holds, replicas, restore handling and proof of deletion remain open design decisions. The test store cannot prove deletion from backups.
- The test store records only allow-listed metadata in security/audit records and IDs, enumerated record types and canonical dates in deletion/expiry records. Free-form text and CV content are rejected in those record types.
- The matching engine is not connected to the CV journey or vacancy source adapter. Callers must supply the structured data and evidence status; trusted Core integration remains future work.
- No AI-generated evaluation, candidate scoring model, employer features, live candidate data, real CVs, vacancy fetching, scraping, applications, WhatsApp, runtime activation, deployment, spending or paid services are included.
- Counsel review is not a project gate for this synthetic-only milestone, as expressly directed by B. This statement is not a legal conclusion or permission for live personal-data processing. Applicable privacy obligations remain relevant before live use.

## Safety boundary

This milestone is synthetic-only. It does not authorise live candidate records, live vacancy fetching, production persistence, migration, runtime activation, candidate-facing matching, application preparation/submission, employer features, WhatsApp messaging, deployment, paid services or spending. Independent review and exact-head CI are required before a merge request is considered; B's separate merge approval remains required.


## JOB-017 follow-up — expiry and payload enforcement — 1 January 2027 (SAST)

- Reads now require an explicit operation timestamp and return no record when `expires_at <= now`; the record is unreadable at the exact deadline even before purge.
- Activity updates check the current expiry before extending retention and return false at or after the deadline. They cannot revive an expired record.
- Every record type has an exact payload schema. Audit and deletion records accept only bounded identifiers, enumerated event/actor/type values and canonical timestamps; free-form text and CV content are rejected. Match-result fields and shapes are rejected under other record types as well.
- Earlier CV versions remain capped at the latest three per owner; each version's 12-month expiry is calculated from that version's own last-activity timestamp.
- Experience contributes either all 15 points when the minimum is met or zero otherwise. Skill and qualification groups remain proportional.
