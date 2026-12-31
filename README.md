# mrAI Universal Core

A clean implementation of mrAI as one universal, consent-driven execution core.

## Project continuity — start here

The GitHub repository is the permanent source of truth for mrAI. Project vision, architecture, decisions, build steps, approvals, reviews, test evidence and delivery status must be recorded here so work can continue if any assistant, conversation or contributor is lost.

Read in this order:
1. [Project control and handover rules](docs/PROJECT_CONTROL.md)
2. [Revision 9 continuity record](docs/MRAI_REVISION_9_CONTINUITY_RECORD.md)
3. [Master roadmap reference](docs/MRAI_MASTER_ROADMAP_REFERENCE.md)
4. [Architecture](docs/ARCHITECTURE.md)
5. [Build sequence](docs/BUILD_SEQUENCE.md)
6. [Decision log](docs/DECISION_LOG.md)
7. [Delivery, review and evidence log](docs/DELIVERY_LOG.md)
8. [Work package template](docs/WORK_PACKAGE_TEMPLATE.md)

**Source note:** The Revision 9 continuity record preserves the material received in the conversation, but the source message was truncated during section 20, decision 12. It does not invent the missing remainder or sections 21–22. The earlier master roadmap reference is a separate consolidated document, not a verbatim Revision 9.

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

See [Architecture](docs/ARCHITECTURE.md) and [Build sequence](docs/BUILD_SEQUENCE.md).

## Protected GitHub environment setup

Remote setup and deployment workflows must bind secret access to the exact GitHub environment name **mrai-live**. A workflow that references an environment name that does not already exist can cause GitHub to create a new, empty environment without the intended protection rules or secrets. Check **Settings → Environments** and confirm the exact spelling is **mrai-live**; do not create look-alike or duplicate environments.

The first practical sign that the environment protection rule is active is that a dispatched live run pauses and asks the authorised reviewer to **Review deployments → Approve** before the protected job starts. If no approval is requested, stop; do not proceed with live operations.

Secret preflight checks run immediately after checkout inside each environment-bound job. They report only each required secret's name and **PASS**, **MISSING**, or **MALFORMED** status; they never print secret values or lengths. Dry-run jobs without an environment must not reference environment secrets.
