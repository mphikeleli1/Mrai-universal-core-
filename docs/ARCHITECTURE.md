# mrAI Architecture Constitution

## Product model
mrAI is a WhatsApp-native personal execution platform. The person is the client. The interface stays natural and jargon-free; the underlying systems remain invisible.

## Universal lifecycle
1. Receive a user's message or authenticated protocol event.
2. Send every free-form message through the single AI interpretation gate.
3. Clarify ambiguity before compiling work.
4. Resolve applicable rule-book data and available capabilities.
5. Compile the task as COMPLAINT → TRIGGER → MEMORY → TOOLS → UNTIL.
6. Present one clear proposed outcome.
7. Execute only after explicit user approval and deterministic permission, policy, and input validation.
8. Record evidence and lifecycle events; recover safely from failures.
9. Improve shared knowledge only from verified, attributable evidence and keep it separate from private memory and confidential work records.

## Authority boundaries
- AI interprets and asks questions. It cannot grant permission, approve, choose a provider autonomously, or execute.
- Free-form text never bypasses the AI gate. Only authenticated, validated structured protocol callbacks may use a dedicated callback path.
- No generic YES is an approval unless it is bound to the exact pending action and authenticated approval context.
- Uncertainty, missing configuration, failed validation, or unavailable safeguards fail closed with no side effects.
- No advice presented as professional authority, no money held, no impersonation, and no bypassing consent. Regulated acts are performed by appropriately licensed people.
- Ordinary tasks must remain low-friction. Vault authentication applies at private Vault access boundaries, not to routine everyday actions.

## Core design rules
- One universal Core engine, one task lifecycle, one permission/consent/approval path, and one recovery path.
- One AI interpretation gate owns all free-form message interpretation; deterministic Core logic alone authorizes and executes.
- Destinations are rule-book data, never separate engines.
- New destinations must be addable through rule-book data without changing the Core engine, interpreter, ingress, or lifecycle.
- Reusable external operations may use narrowly scoped adapters; adapters do not own task lifecycle or authority.
- No legacy code is copied blindly and no parallel engines are introduced.

## Security and data
- Validate all untrusted input at boundaries.
- Secrets are supplied through runtime secret management, never committed.
- File uploads must be malware-scanned before storage or processing; reject infected files and fail closed if scanning is unavailable. Malware scanning does not prove document authenticity.
- Separate private user memory, shared verified platform knowledge, and confidential work records.
- Record provenance, timestamps, confidence, jurisdiction/context, versions, freshness, conflicts, and review status for shared knowledge.
- Do not silently train on private user data.

## Stage 1 implementation boundary
This stage establishes repository conventions, safe configuration, a minimal D1-compatible migration foundation, and automated checks. It does not connect production resources, deploy, or implement destination workflows.
