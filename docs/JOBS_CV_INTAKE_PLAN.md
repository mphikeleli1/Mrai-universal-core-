# Jobs: CV Intake Plan

**Status:** APPROVED_BY_B on 1 January 2027 (SAST), as a product plan. B later approved a narrow early-build exception (JOB-012): pure CV-draft preparation code and automated tests using synthetic data only may be built before A0/A/B. This exception does not authorise runtime activation, persistence, real candidate data, migrations, deployment, WhatsApp messaging or spending.

## Scope

CV intake only. Out of scope: sending applications, finding vacancies, long-term CV storage.

## Where it fits

JOB-011 remains the placement rule for live Jobs destination activation: Jobs is a destination on the shared Core (Phase C), and Phases A0, A and B must first meet their approved completion criteria. JOB-012 permits only isolated, pure, synthetic-data implementation ahead of those phases. Additional prerequisites for live personal-data use remain: the plain-language message layer (JOB-010), an approved WhatsApp method for approving an application, and the retention and privacy foundation.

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
