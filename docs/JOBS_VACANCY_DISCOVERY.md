# Jobs vacancy discovery and verification — synthetic implementation boundary

## Purpose

Help a candidate discover a wide range of vacancies while being honest about what is and is not verified. A vacancy is not genuine or open merely because it appears on a job board, social post, recruiter page or search result.

## Evidence classes

- **Verified open:** a reviewed source adapter has confirmed the employer/government source authority, the source explicitly reports the listing as open, and the source was checked less than 24 hours ago. A closing date in the past always excludes it.
- **Recheck required:** the last check is 24 hours old through exactly 72 hours old. It must not be shown as currently open until rechecked.
- **Unverified lead:** found through a job board, recruiter, social post, unknown source, or without confirmed official-source authority/open status; or its last check is more than 72 hours old. It may be a lead for later checking, not a confirmed opening.
- **Closed / expired:** the source marks it closed or its closing timestamp has passed.
- **Suspicious:** the advert asks the jobseeker to pay a fee or requests sensitive credentials. Exclude it from recommendations and do not direct a candidate to provide those details.

**B-approved freshness policy (1 January 2027):** a check less than 24 hours old may support verified-open status; checks from 24 hours through exactly 72 hours old require rechecking before the vacancy can be presented as currently open; checks older than 72 hours are downgraded to unverified leads until rechecked. This is a product freshness rule, not a legal standard or a claim that every employer updates its page daily. A closing date in the past always means expired. The rule does not authorise live source integration or candidate-facing activation by itself.

## South African source coverage to investigate

The initial source research identifies these public discovery channels:

1. South African Government — Government Jobs and links to departmental vacancies: https://www.gov.za/about-government/government-jobs
2. Department of Public Service and Administration — Public Service Vacancy Circular: https://www.dpsa.gov.za/newsroom/psvc/
3. Department of Employment and Labour — official vacancy and Employment Services for South Africa (ESSA) information: https://www.labour.gov.za/
4. Private-sector discovery channels include PNet, Indeed, LinkedIn Jobs and Job Mail. These are manual-link sources only; automated access is blocked pending written permission. Any vacancy found there remains an unverified lead until independently confirmed with the employer.
5. Careers24 remains listed as manual-only while its current source availability and permissions are rechecked. CareerJunction announced permanent closure on 31 December 2026 and is not an active source from 1 January 2027.
6. Employer-owned careers pages and official municipal/provincial/departmental career pages must be searched directly where relevant.

This is a source-discovery list, not a claim of complete coverage, endorsement, API access or permission to scrape. Before any automated access, review each source's terms, robots/access rules, privacy implications, rate limits and permitted use. No external source is fetched by this milestone.

## Deterministic helper boundary

`src/core/jobs/vacancy-discovery.js` accepts structured evidence from a future reviewed source adapter. It validates shape, HTTPS links, timestamps and evidence flags; evaluates the status; groups possible duplicates without deleting/merging records; and reports counts while explicitly marking coverage incomplete.

The helper cannot itself prove that a website belongs to an employer, that a source adapter is honest, that a page was actually fetched, or that a listing was seen by a candidate. The future adapter/Core integration must establish those facts and retain auditable evidence. The two suspicious indicators are structured flags only; this milestone does not inspect advert text or perform fraud detection. HTTPS syntax validation is not protection against private-network/localhost destinations; any future fetcher must implement strict destination/SSRF controls before making requests. AI interpretation cannot set authority or open-status fields.

## Rechecks and application boundaries

- Recheck at discovery and before preparing an application.
- Recheck again immediately before sending an application.
- A discovery result never authorises CV sharing, application preparation, submission or contact with an employer.
- Candidate-specific approval of the exact CV and exact application remains mandatory.
- No candidate fees, paid priority or guaranteed placement.
- Never ask for passwords, OTPs, banking credentials or other portal credentials.
- Candidate claims in their CV remain candidate-supplied; vacancy verification is separate and does not become verification of the candidate's qualifications or experience.

## Implementation exclusions

Synthetic test records only. No live search, scraping, source API, external connector, runtime registration, candidate data, persistence, logging of candidate information, uploads, matching/ranking, application preparation/submission, employer features, migrations, deployment, paid service or spending.


### Expiry precedence

A passed closing date takes precedence for the primary status: the evaluator returns `EXPIRED` even if the source also marks the listing closed or the evidence contains a jobseeker-fee or sensitive-credential warning. Those warnings remain separately visible in the evaluation's `warnings` array and are not discarded.


## Manual lead intake boundary

`src/core/jobs/vacancy-lead-intake.js` captures a structured lead supplied through a manual or guided workflow. It accepts registered source IDs or an unregistered source label, retains the source URL and capture time, records observed fee/credential warnings, and consults the source-access registry.

A captured lead is **never** promoted to verified-open by intake. Even a registered government source remains `UNVERIFIED_LEAD` until a separately reviewed source process establishes official authority and an explicit open status. Pnet remains blocked for automation pending written permission; unregistered sources remain unknown and automation-denied. The capture timestamp is not evidence that the source was checked.

The helper performs no network access and stores nothing. It does not fetch pages, scrape, parse advert text, validate a destination against public/private network ranges, or verify the employer. A future fetcher requires its own source-specific approval, strict SSRF/destination controls, rate limits, source evidence and tests. A future manual user interface must still bind the lead to the correct candidate and retain only approved fields.

Fee or sensitive-credential requests observed at capture are carried into the evidence result as `SUSPICIOUS`; a passed closing date is `EXPIRED`. If either observation is omitted, screening is labelled `PARTIALLY_ASSESSED`, not complete.


### Current source-access findings — 1 January 2027

- **Indeed South Africa:** manual user-facing access only. Indeed's current terms prohibit unauthorised automated access/data mining and prohibit automating Indeed Apply outside its official vendors and tooling. Automated source access and submission are blocked absent express permission.
- **LinkedIn Jobs South Africa:** manual user-facing access only. LinkedIn's help guidance prohibits third-party crawlers, bots, browser plugins/extensions that scrape or automate activity. Automated access is blocked.
- **Job Mail:** manual user-facing access only. Its acceptable-use policy prohibits scraping or copying adverts/data without prior written consent. Automated access is blocked pending that consent.
- **CareerJunction:** its current homepage announced permanent closure on 31 December 2026. It is therefore not registered as an active source as of 1 January 2027.
- **PNet:** remains blocked pending written permission.
- **Careers24:** no supported vacancy API/feed or automation permission has been established; manual-only status remains.

These are conservative technical access controls, not legal advice. Recheck provider terms before any future integration. Manual-link means the candidate uses the provider's own interface; it does not authorise mrAI to scrape, automate browsing, copy protected content in bulk, or submit applications on that platform.
