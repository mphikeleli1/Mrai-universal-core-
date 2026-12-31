# Work Package: Plain-Language Message Layer

**Status:** Scope approved by B on 31 December 2026. Step 1 (message catalogue, wording rules, wording check, and wiring into the failure replies, the received-message reply and the AI clarification check) was merged to main in PR #70 on 31 December 2026 and is not yet deployed. The remaining items in scope below (reply-composer menu wording, merging the v1 and v2 templates, a check at the outbox, and counts of blocked messages) are not started. Each further step, and deployment, still needs B's explicit approval.

**Decision reference:** JOB-010 (proposed), UX-001 (product requirement).

## Goal

Every message a person receives is in plain, everyday words, and the wording is controlled in one place. The aim is that people find mrAI easy and prefer it.

## Decision recorded from B (31 December 2026)

Clarification questions: the AI may write the question for the person's situation. The Core checks the wording before sending. If the check fails, the person receives a safe fixed sentence instead. Status messages, errors and "not available yet" messages come only from the catalogue. B stated: "I agree with your recommendations, option 1."

The check covers: one question at a time, a short length (about 25 words), a list of hard words with plain replacements, and a clear next step. It also keeps the existing block on links, emails, phone numbers, long digit runs and password words.

## What the live code did before PR #70 (read on main at 3bd16eed)

Reply wording is spread across several places:

- `src/infrastructure/channel/acknowledgement-service.js`: 2 fixed sentences (the test-mode receipt and the unsupported-message reply).
- `src/core/intake/reply-templates.v1.js`: 8 sentences, including the emergency numbers.
- `src/core/intake/reply-templates.v2.js`: 5 sentences that partly repeat v1.
- `src/core/intake/reply-composer.v2.js`: about 10 sentences written inside the code, including "intake only", "not configured" and "Building it is coming soon".
- `src/infrastructure/interpretation/failure-reply-service.js`: 8 failure sentences, including wording such as "interpretation allowance", "interpretation service" and "required check failed".
- `src/infrastructure/intake/handler.js`: chooses the reply. For clarification questions it sends the AI's own wording after a safety filter that blocks links, emails, phone numbers, long digit runs and password-type words. It does not check for plain language.
- `src/worker.js` sends no text to people.

The handler and the failure service both write replies to the outbox, which is where the final check belongs. The channel runtime and sweeper files were not read for reply text; they appear to be wiring only.

## In scope

1. One message catalogue that holds every sentence the Core can send.
2. One wording rules file: short sentences, no internal labels, an everyday word where one exists, and a clear next step.
3. One check at the point where a reply is queued for sending. A message that breaks the rules is replaced by a safe fallback sentence.
4. One automated test that runs every catalogue sentence against the rules.
5. Moving today's live replies into the catalogue with their meaning unchanged, replacing internal status words with everyday ones, and merging the v1 and v2 duplicates.
6. Applying the same wording check to the AI's clarification questions, with a safe fallback when they fail.
7. Counting blocked and fallback messages, as counts only, with no message content, so the rules can be tuned.

## Out of scope

No new AI calls, second interpreter or queue. No migration or new stored data. No change to approvals, typing indicator, speed work or duplicate protection. No jobs, employer or government wording.

## Rules it must keep

- The AI may propose what needs clarifying. The Core controls the final wording.
- The emergency sentence with 10111, 10177 and 112 stays exact.
- Every failure message must still tell the person that nothing was started or changed, in plain words.
- An unknown send result is never resent automatically.
- No message content in logs.
- Approvals still bind to exact values.
- One reply per message, and duplicates produce one reply.

## Open questions for B

- Wording owner, and whether South African languages should be planned for in the catalogue design.
- Whether the rules file is reviewed by someone outside the project.

## Done means

- Every live reply comes from the catalogue, except AI clarification questions that pass the check.
- The test fails if a sentence breaks the rules.
- A blocked message produces the safe fallback and never reaches the person unchecked.
- A reviewer confirms old and new replies mean the same thing.
- Exact-head test evidence is recorded and B approves the merge separately.
