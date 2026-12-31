# Work Package: Plain-Language Message Layer

**Status:** Scope approved by B on 31 December 2026 for documentation and for reading the live reply paths. Code is not yet written. Each step below still needs B's explicit approval before it starts: code branch, tests, merge and deployment.

**Decision reference:** JOB-010 (proposed), UX-001 (product requirement).

## Goal

Every message a person receives is in plain, everyday words, and the wording is controlled in one place.

## What the live code does today (read on main at 3bd16eed)

Reply wording is spread across several places:

- `src/infrastructure/channel/acknowledgement-service.js` holds fixed text for the test-mode receipt and the unsupported-message reply.
- `src/core/intake/reply-templates.v1.js` and `reply-templates.v2.js` hold fixed templates (two versions side by side).
- `src/core/intake/reply-composer.v2.js` builds replies with wording written inside the code, including the status words "intake only", "not configured" and "coming soon", and sentences such as "Building it is coming soon".
- `src/infrastructure/intake/handler.js` chooses the reply. For clarification questions it sends the AI's own wording after a safety filter that blocks links, emails, phone numbers, long digit runs and password-type words. It does not check for plain language.
- Failure replies from the channel runtime, sweeper and worker files have not yet been read.

The handler already writes the reply to the outbox in the same step as the task, which is the right place for the final check.

## In scope

1. One message catalogue that holds every sentence the Core can send.
2. One wording rules file: short sentences, no internal labels, an everyday word where one exists, and a clear next step.
3. One check at the point where a reply is queued for sending. A message that breaks the rules is replaced by a safe fallback sentence.
4. One automated test that runs every catalogue sentence against the rules.
5. Moving today's live replies into the catalogue with their meaning unchanged, and replacing internal status words with everyday ones.
6. Applying the same wording check to the AI's clarification questions, with a safe fallback when they fail.

## Out of scope

No new AI calls, second interpreter or queue. No migration or new stored data. No change to approvals, typing indicator, speed work or duplicate protection. No jobs, employer or government wording.

## Rules it must keep

- The AI may propose what needs clarifying. The Core controls the final wording.
- An unknown send result is never resent automatically.
- No message content in logs.
- Approvals still bind to exact values.
- One reply per message, and duplicates produce one reply.

## Open questions for B

- Clarification questions: keep the AI's wording when it passes the wording check (with the fallback if not), or replace it with catalogue sentences only? The first keeps replies natural. The second is stricter but less flexible.
- Wording owner and South African languages in the catalogue design.
- Whether the rules file is reviewed by someone outside the project.

## Done means

- Every live reply comes from the catalogue.
- The test fails if a sentence breaks the rules.
- A blocked message produces the safe fallback and never reaches the person unchecked.
- A reviewer confirms old and new replies mean the same thing.
- Exact-head test evidence is recorded and B approves the merge separately.
