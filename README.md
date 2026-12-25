# mrAI Universal Core

A clean implementation of mrAI as one universal, consent-driven execution core.

## Current status

Stage 1 — Repository foundation is in progress. No production services are connected and no deployment is configured.

## Non-negotiable architecture

- One universal Core engine and one AI interpretation gate.
- Rule books describe destinations; they do not create separate engines.
- AI may interpret and clarify, but cannot grant permission, approve, select providers autonomously, or execute.
- Execution requires explicit user approval plus deterministic validation.
- Only authenticated structured protocol callbacks may bypass free-form AI interpretation.
- Fail closed: uncertainty or unavailable safeguards must produce a safe clarification, with no side effects.
- No money held, impersonation, consent bypass, or unlicensed regulated acts.
- Private user memory, shared verified platform knowledge, and confidential work records remain separate.

See `docs/ARCHITECTURE.md` and `docs/BUILD_SEQUENCE.md`.
