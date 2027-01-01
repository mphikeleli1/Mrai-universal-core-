# JOB-018 — private candidate application preparation

## Purpose

Prepare a complete, private application package for a jobseeker after they select a vacancy. The package combines a candidate-confirmed CV, vacancy details rechecked at preparation time, candidate-written answers to application questions and a cover-letter draft assembled only from candidate-supplied statements.

## Workflow

1. Candidate selects a vacancy from matching results.
2. The Core supplies the structured vacancy record and a fixed operation timestamp. The evaluator rechecks evidence at that time. Preparation fails closed unless the listing is fresh, officially sourced, explicitly open, not expired, and has no fee or sensitive-credential warning.
3. The exact current CV draft must have a candidate review result of `CANDIDATE_CONFIRMED_PRIVATE`; the review text must byte-for-byte match the current CV rendering.
4. The application form's questions are supplied as structured records. Candidate answers are accepted only for known question IDs. Required unanswered questions are clearly listed as missing; no answer is inferred or generated.
5. The cover letter uses a fixed neutral template and only the candidate's supplied statements. No experience, qualifications, achievements or claims are added.
6. The complete package is rendered for private candidate review. A response is bound to the exact displayed package text. Candidate confirmation means only that the private package was reviewed and confirmed.

## Safety and truthfulness

- Candidate-provided facts are preserved and are not independently verified, embellished or upgraded.
- Vacancy evidence is re-evaluated at preparation time; a stale, closed, expired, suspicious, unverified or fee/credential-flagged listing is rejected.
- The application URL must be a validated HTTPS URL from the vacancy record.
- Unknown/duplicate question IDs and unexpected fields are rejected.
- Missing required answers are visible; the package is not represented as complete.
- The helper is deterministic and contains no AI-generated answers or recommendations.
- The package is private and immutable. It is not sent, uploaded or submitted.
- Candidate confirmation of the package is not consent to submit an application. Submission requires a separate, future, authenticated, candidate-specific approval method and a separate authorised execution path.

## Implementation

- `src/core/jobs/application-preparation.js`: pure package preparation, rendering and exact-text review response.
- `tests/jobs-application-preparation.test.js`: synthetic fixtures and in-memory tests only.
- No runtime registration, production persistence, schema or migration is added.

## Explicit exclusions

No real candidate data or CVs, live vacancy fetching, external form navigation, browser automation, account creation, file upload, application submission, employer features, WhatsApp, runtime activation, production database, migrations, deployment, paid services or spending. The separate WhatsApp application-approval method remains unresolved and is not bypassed by this milestone.
