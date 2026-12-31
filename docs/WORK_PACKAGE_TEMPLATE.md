# mrAI Work Package Template

No implementation work starts until B explicitly approves the exact scope.

## Work package

- **ID and title:**
- **Date:**
- **Status:** PROPOSED
- **Roadmap phase / gate:**
- **Related decisions:**
- **Starting repository commit SHA:**

## Problem and objective

Describe the problem, why it is next in dependency order, and the measurable result.

## Scope

List exactly what may change.

## Non-goals and protected boundaries

List what must not change, including production resources, migrations, flags, bindings, triggers, live data, WhatsApp messaging, spending and unrelated files.

## Architecture and data-flow review

Explain how the work preserves:
- one AI gate;
- one deterministic Core;
- destination rule books and reviewed pure evaluators;
- deterministic consent, validation, approval, state, idempotency, audit and recovery;
- fail-closed behaviour and zero side effects on ambiguity.

## Dependencies and prerequisites

List completed gates, decisions, legal/security reviews, schema assumptions and external dependencies. Mark unknowns explicitly.

## Design and implementation plan

Give bounded steps and identify every file/schema/interface affected.

## Tests and acceptance criteria

List exact test cases, commands, expected results and evidence required. Include failure, concurrency, replay/idempotency, privacy, authorization and recovery tests where relevant.

## Risks and containment

Describe failure modes, rollback/forward-fix approach, data safety and how live effects are prevented.

## Approval record

- **B's explicit start approval:** NOT GRANTED
- **Exact scope approved:**
- **Date and evidence/reference:**
- **Independent reviewer:**
- **Exact commit reviewed:**
- **Review outcome:**
- **Exact-head test evidence:**
- **Separate B merge approval:**
- **Separate B migration/deployment/live-action approvals, if applicable:**

## Completion record

- **Changed files:**
- **Final commit SHA:**
- **Tests and results:**
- **Review evidence:**
- **Merge / migration / deployment state:**
- **Remaining issues:**
- **Delivery log entry ID:**
