# mrAI Glossary

Plain-language definitions for terms used in the roadmap and code. Where a source document does not provide a safe exact expansion, this glossary explains the meaning without inventing one.

| Term | Meaning |
|---|---|
| **AI gate** | The single AI step that interprets a person's free-form message and may ask clarification questions. It cannot approve or execute actions. |
| **Deterministic Core** | The trusted software layer that checks identity, consent, permissions, validation, approvals, task state and execution. It makes the final system decisions by rules, not by an AI guess. |
| **Destination** | The service or organisation a person wants help with, such as NSFAS, a job application, Home Affairs, a municipality, a merchant or a travel provider. |
| **Rule book** | Reviewed, versioned information and pure evaluation rules describing what a destination supports and what conditions apply. |
| **G1–G10** | Government-services work gates. G1 is the descriptor/legal-basis foundation; G2 is the rule-book runtime and freshness gate; G3 is guided intake; G4 is consent and destination records; G5 is destination (“door”) activation. G6–G10 are later government-service lifecycle and expansion gates whose exact scope must be taken from their approved specifications, not guessed from the numbers. |
| **G3 — Guided intake** | Collecting and validating the information needed to prepare a service request. Intake is not consent to submit and does not itself authorise an external action. |
| **G4 — Consent and destination records** | Recording the person's purpose-specific permission and the exact destination/authority record needed for the next step. |
| **G5 — Door activation** | Enabling a destination only after its legal basis, rule book, consent path, readiness, evidence, safeguards and tests meet the required checks. “Door” means an available service entry point, not a separate engine. |
| **IRR** | The inbound-retention and erasure workstream: understanding what is stored when messages arrive, how long it is retained, how deletion works, and what can or cannot be erased from backups. The exact formal expansion should be confirmed from the authoritative source before treating it as a formal title. |
| **A0** | The initial foundation phase for the inbound-retention/erasure workstream and its legal, technical and backup decisions. |
| **M1–M6** | The six proposed, separately gated migration steps within the retention/erasure workstream. None is authorised merely by appearing in the roadmap. |
| **N1–N4** | The four NSFAS work packages: N1 source/process values and requirements; N2 preparation; N3 the T2 guided-handoff and user-return journey; N4 tracking. Use the current approved NSFAS specification for detailed acceptance criteria. |
| **NSFAS** | South Africa's National Student Financial Aid Scheme. In mrAI it is a destination/workflow, not a separate engine. |
| **T0–T4** | Service capability/readiness levels. T0 guidance; T1 preparation; T2 guided handoff where the user completes the official action; T3 authorised automated submission; T4 verified official integration. |
| **T2 — Guided handoff** | mrAI prepares and guides; the user signs in and completes the official submission/action themselves, then can report back so mrAI can track it. |
| **B** | The project owner and final decision-maker. Only B can give the required project and action-specific approvals. |
| **Door activation** | See G5. A destination is not live merely because it is listed in a catalogue or has a draft rule book. |
| **Phase-one jobs service** | Candidate-first, free-to-candidate job discovery and application preparation. Candidate owns their profile/CV; applications need their specific approval; no paid priority, intermediary fee or guaranteed placement. |
| **Candidate-only** | In phase one, the person seeking work is the user and controls their own profile, CV and applications. One WhatsApp number represents one user; helper accounts, shared journeys and third-party CV/application approvals are out of scope. |
| **Plain-language rule** | Speak in everyday words, explain unavoidable official terms, do not assume prior knowledge of jargon, and be honest about limits and uncertainty. |
| **Skills description** | Helping a candidate identify and accurately describe abilities gained through tasks, responsibilities, tools, work and other experience. The candidate confirms the final wording. |
| **Protected payload** | Encrypted or otherwise protected content storage for message/document bodies. Its retention and deletion limits must be described accurately. |
| **Outbox** | The durable queue of messages or external actions waiting to be sent or processed, with status and retry controls. |
| **Evidence tiers** | The distinction between user-reported information, a document supplied by the user (not automatically authenticated), and an outcome confirmed through an accepted official source. |
| **Fail closed** | If the system cannot prove that an action is safe, valid and authorised, it does not perform the action. It stops and asks for clarification or human help. |
| **Free bootstrap** | Testing and development use free tiers only. At a free limit, stop and wait; no paid upgrade or spending without B's separate approval. |
| **One AI gate / one Core** | All free-form messages go through one interpretation gate; one deterministic Core owns all trusted state and execution. Destinations do not create parallel AI or execution engines. |

If an abbreviation is not defined here or in an approved specification, a developer must ask rather than invent an expansion.
