# Jobs: CV Intake Plan

**Status:** APPROVED_BY_B on 1 January 2027 (SAST), as a plan only. B replied "Approve this plan as written". This does not authorise code, migrations, deployment, live collection, messaging or spending. Build is blocked until the JOB-011 prerequisites are met.

## Scope

CV intake only. Out of scope: sending applications, finding vacancies, long-term CV storage.

## Where it fits

JOB-011 (approved): Jobs is a destination on the shared Core (Phase C). Phases A0, A and B must first meet their approved completion criteria. Additional prerequisites: the plain-language message layer (JOB-010), an approved WhatsApp method for approving an application, and the retention and privacy foundation for live personal data.

## Steps

1. **Start.** The person asks for a job or help with a CV. mrAI explains in one or two plain sentences what it will ask and that they can stop at any time.
2. **Name.** mrAI uses the saved preferred name. If none is saved, it asks for the name they want on the CV.
3. **Work history.** mrAI asks for jobs they have done, one at a time, in their own words.
4. **Education and skills.** mrAI offers suggested options and wording. Free text is always available. Nothing is added until the person accepts it (JOB-006).
5. **Accepted as stated.** mrAI does not ask for proof or dispute what the person says (JOB-004).
6. **Review.** mrAI shows the full draft CV and asks the person to confirm it is correct.
7. **Stop point.** The CV is held as a private draft. Nothing is sent to anyone.

## Built-in rules

- Every message comes from the approved plain-language catalogue and passes the outbox check (JOB-010).
- No CV content in logs.
- The person can pause, change or delete their answers at any time.
- No employers and no fees (JOB-001, JOB-007).

## Left out on purpose

- Sending applications: no approved WhatsApp approval method yet (typed YES is never approval).
- Finding vacancies: criteria for genuine and open (JOB-009) not yet specified.
- Long-term CV storage: retention period and counsel review of privacy still open.


## Dated correction — JOB-012 early synthetic-only exception — 1 January 2027 (SAST)

The original status line and JOB-011 placement wording above are retained unchanged. B later approved a narrow exception by replying exactly: “Yes”, to the explicit question: “Do you explicitly want to amend JOB-011 and move the Jobs/CV build ahead of those phases, authorising me to start a bounded, synthetic-data-only implementation?” The exception permits only isolated pure CV-draft preparation and tests with synthetic data before A0/A/B. It does not change JOB-011's live activation sequence or prerequisites and does not authorise runtime activation, persistence, real candidate data, migrations, deployment, messaging or spending.


## Dated implementation note — JOB-012 CV intake sequencer — 1 January 2027 (SAST)

A pure helper, `getNextCvIntakeStep`, is being added under the existing synthetic-only JOB-012 approval. It selects only the next stable stage identifier in this order: `name`, `work_history`, `education`, `skills`, then `review`. Each section advances only when the deterministic Core supplies its explicit boolean completion flag. An empty section is not treated as complete unless explicitly marked complete. The helper does not generate user-facing wording, collect or store answers, mutate state, connect to runtime/WhatsApp, or perform actions.


## Dated implementation note — JOB-012 candidate controls — 1 January 2027 (SAST)

A synthetic-only pure helper is being added for the candidate-controlled CV journey. It represents the initial explanation stage, pause/resume, correction and deletion of individual answers, and explicit section completion. A paused session cannot proceed to review; changing or deleting an answer reopens the affected section. Empty sections require explicit completion. The helper is in-memory only and does not generate message wording; the Start explanation remains subject to the Core-owned plain-language catalogue and outbox rules. No runtime integration, persistence, real candidate data, messaging, uploads, migration, deployment or spending is included.
