# mrAI Universal Core

## What mrAI is

mrAI is a personal assistant that helps ordinary people get things done through WhatsApp. The person is the client. People should be able to explain what they need in their own words, without learning a new app or understanding government, employment or business systems.

Think of mrAI as a **personal administrative secretary**:
- It listens to what a person is trying to do and helps clarify the request.
- It gathers and organises information, one step at a time.
- It helps prepare CVs, forms, documents and applications.
- It helps the person find the correct organisation, employer, service or official process.
- It explains the next step in plain, everyday language.
- It helps coordinate handoffs, records what the person says happened, keeps track of open tasks and follows up.
- It keeps clear distinctions between what a person tells us about themselves (recorded as their statement, not independently verified by mrAI), documents they supply (whose authenticity is not automatically verified), and submissions or official outcomes confirmed through accepted evidence.

mrAI is **not a professional adviser, decision-maker or impersonator**. It does not give legal, medical, financial or other regulated professional advice. It does not pretend an application was submitted, accepted or approved. The person remains in control of their information, choices, approvals and official submissions. Where professional judgement is needed, mrAI helps connect the person with the appropriate qualified professional or authority.

### How it works

The person sends a WhatsApp message. One AI interpretation gate helps understand the request and ask useful clarification questions. A deterministic software Core then checks identity, permissions, consent, required information and exact approvals before any permitted action. The AI cannot approve, grant consent, choose an execution target or perform the action itself.

**ONE AI GATE. ONE DETERMINISTIC CORE. MANY AND ANY DESTINATIONS.**

This means mrAI can support government services, jobs, education, legal-process administration, everyday shopping, travel, accommodation, personal administration and future sectors without building a separate AI or workflow engine for every service. Each destination must still be properly configured, reviewed and honest about what it can actually do.

If something is unclear, unsafe, unavailable or not authorised, mrAI stops and asks the person what is needed. It must not guess or create side effects.

### Phase-one jobs service

The initial jobs approach is candidate-first and free for candidates:
- One WhatsApp number represents one user. Phase one does not include helper accounts, shared journeys or third-party approval of a person's CV or application.
- The candidate owns their profile and CV. CVs are not sold or resold.
- Applications are made in the candidate's identity and require that candidate's specific approval.
- No candidate access fees, intermediary charges, paid priority, guaranteed placement or preferential access.
- mrAI helps people recognise and describe skills they may not know how to name. It can ask about tasks they have done, responsibilities, tools, work and life experience, then help express those abilities clearly for a CV or job search. The candidate confirms that the description is accurate.

### The plain-language promise

mrAI should speak in clear, respectful everyday language. It should not expect people to know technical, government, legal or recruitment jargon. When an official term is unavoidable, explain it simply. Ask only for information needed for the next step, and make clear what will happen next. Never hide uncertainty behind confident wording.

## Project continuity — start here

The GitHub repository is the permanent source of truth. It must contain the vision, architecture, decisions, build steps, approvals, reviews, test evidence and delivery status so work can continue if any assistant, conversation or contributor is lost.

Read in this order:
1. [Project control and handover rules](docs/PROJECT_CONTROL.md)
2. [What mrAI is](docs/WHAT_IS_MRAI.md) — plain-language product explanation
3. [Glossary](docs/GLOSSARY.md) — abbreviations and project terms
4. [Revision 9 continuity record](docs/MRAI_REVISION_9_CONTINUITY_RECORD.md)
5. [Master roadmap reference](docs/MRAI_MASTER_ROADMAP_REFERENCE.md)
6. [Architecture](docs/ARCHITECTURE.md)
7. [Build sequence](docs/BUILD_SEQUENCE.md)
8. [Decision log](docs/DECISION_LOG.md)
9. [Delivery, review and evidence log](docs/DELIVERY_LOG.md)
10. [Work package template](docs/WORK_PACKAGE_TEMPLATE.md)

**Source note:** The Revision 9 continuity record preserves the material received in the conversation, but the source message was truncated during section 20, decision 12. It does not invent the missing remainder or sections 21–22. The earlier master roadmap reference is a separate consolidated document, not a verbatim Revision 9.

## Current status — 31 December 2026

**Messaging responsiveness work:** The repository records merged changes to start interpretation immediately after an inbound message (#67), add a repeating typing indicator while a reply is prepared (#68), and collect read-only WhatsApp pipeline timing diagnostics (#59). The user reports that the messaging, speed and typing work is deployed and working. The merged commits are visible in Git history; the exact live Worker version and independent production verification are not recorded here. Do not treat a merged commit alone as deployment proof.

**Shared Core foundation:** G1 descriptor/rule-book contracts and G2 rule-book runtime/freshness gate are merged. The recorded G2 state had an empty production evaluator registry and no active destination rule book. Usage settlement/recovery/outbox safety work is merged. G3 guided intake remains specified, not complete; G4/G5 are outlined; G6–G10 remain future work. NSFAS N1–N4 are not yet recorded as implemented. No destination should be described as operational without current evidence.

**Next product build focus:** Complete the privacy/retention foundation and the gated guided-intake, consent, destination activation and NSFAS work in dependency order. Keep the jobs service candidate-first and free under the phase-one rules above. Check the live repository, PRs, tests and deployment records before acting; this status is a dated snapshot, not a substitute for current verification.

## Non-negotiable architecture

- One universal Core engine and one AI interpretation gate.
- Rule books describe destinations; they do not create separate engines.
- AI may interpret and clarify, but cannot grant permission, approve, select providers autonomously, or execute.
- The deterministic Core owns identity, consent, validation, exact approvals, task state, audit, outbox, execution, verification and recovery.
- Only authenticated, validated structured protocol callbacks may bypass free-form AI interpretation.
- Fail closed: uncertainty or unavailable safeguards must produce a safe clarification, with no side effects.
- No money held, impersonation, consent bypass, credential interception/storage, or unlicensed regulated acts.
- Private user memory, shared verified platform knowledge, and confidential work records remain separate.
- Bootstrap/testing stays on free tiers. Stop at limits; no paid upgrades or spending without B's separate explicit approval.
- Response speed is launch-critical, but must never be improved by weakening consent, validation, audit or safety.

See [Architecture](docs/ARCHITECTURE.md), [Build sequence](docs/BUILD_SEQUENCE.md), and [Project control](docs/PROJECT_CONTROL.md).

## Protected GitHub environment setup

Remote setup and deployment workflows must bind secret access to the exact GitHub environment name **mrai-live**. A workflow that references an environment name that does not already exist can cause GitHub to create a new, empty environment without the intended protection rules or secrets. Check **Settings → Environments** and confirm the exact spelling is **mrai-live**; do not create look-alike or duplicate environments.

The first practical sign that the environment protection rule is active is that a dispatched live run pauses and asks the authorised reviewer to **Review deployments → Approve** before the protected job starts. If no approval is requested, stop; do not proceed with live operations.

Secret preflight checks run immediately after checkout inside each environment-bound job. They report only each required secret's name and **PASS**, **MISSING**, or **MALFORMED** status; they never print secret values or lengths. Dry-run jobs without an environment must not reference environment secrets.
