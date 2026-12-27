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

## Protected GitHub environment setup

Remote setup and deployment workflows must bind secret access to the exact GitHub environment name **mrai-live**. A workflow that references an environment name that does not already exist can cause GitHub to create a new, empty environment without the intended protection rules or secrets. Check **Settings → Environments** and confirm the exact spelling is **mrai-live**; do not create look-alike or duplicate environments.

The first practical sign that the environment protection rule is active is that a dispatched live run pauses and asks the authorised reviewer to **Review deployments → Approve** before the protected job starts. If no approval is requested, stop; do not proceed with live operations.

Secret preflight checks run immediately after checkout inside each environment-bound job. They report only each required secret's name and **PASS**, **MISSING**, or **MALFORMED** status; they never print secret values or lengths. Dry-run jobs without an environment must not reference environment secrets.

