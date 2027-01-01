# Privacy and Retention Foundation: Plan

**Status:** PROPOSED. Documentation only. Nothing here is approved by B. It authorises no code, migration, deployment, live data collection, messaging or spending. It is one of the three Jobs prerequisites set in JOB-011; the other two are done (plain-language layer) or still open (WhatsApp approval method).

**Written:** 1 January 2027, against `main` at `77b7924a670a672f6b69de458f271d8b852363a6`.

**Not legal advice.** Every item marked COUNSEL needs review by a qualified South African privacy lawyer before it is relied on (see R9-005 in the Decision Log).

## 1. Why this comes first

The CV feature will collect far more personal information than the system holds today: work history, qualifications, contact details and identity-linked documents. Before any of that is collected from a real person, three things must already be true:

1. We know exactly what is stored, where, and for how long.
2. We can actually delete it when the person asks, or when we are no longer allowed to keep it.
3. The person is told, in plain language, what is kept and can ask for it to be removed.

The Protection of Personal Information Act (POPIA) points the same way. Section 14 says a record must be destroyed, deleted or de-identified as soon as reasonably practicable after we are no longer authorised to keep it, in a way that prevents it being rebuilt in readable form. Section 24 lets a person ask for their information to be corrected or deleted, and requires us to tell them what we did. Section 72 limits sending personal information to a third party in another country unless that country or agreement gives adequate protection. COUNSEL must confirm how each applies to mrAI.

## 2. What the system stores today

This is from reading migrations 0001, 0002, 0003 and 0009 on `main`. Migrations 0004 to 0008 (intake handling, usage metering and diagnostics) were not read line by line and must be inventoried in phase P1.

| Table | What it holds | Personal data? | Can it be deleted today? |
|---|---|---|---|
| `identities` | A random user ID and a keyed hash of the phone number | Pseudonymous. The hash can be matched to a number by anyone holding the key | Not by design. It is referenced by almost everything |
| `channel_routes` | Link from user to the WhatsApp address, which is stored sealed | Yes, sealed | Row can be changed. The sealed address cannot be deleted (see below) |
| `protected_payloads` | Sealed (AES-256-GCM) message bodies, replies, phone address, interpretation results | Yes, sealed | **No.** Database triggers block every update and delete |
| `inbound_events` | Provider message ID, timestamp, status, link to the sealed body | Metadata, plus link to content | No delete path exists |
| `outbound_messages` | Status, provider ID, link to the sealed body | Metadata, plus link to content | No delete path exists |
| `interpretations` | Kind, confidence, link to the sealed result | Metadata, plus link to content | **No.** Triggers block update and delete |
| `core_task_events` | Task history. `payload_json` is plain text, not sealed | Unknown until every event type is checked | **No.** Triggers block update and delete |
| `user_profile` | Preferred name, in plain text, up to 40 characters | Yes, not sealed | Yes. "Forget my name" already works |
| `approvals`, `idempotency_records`, `assurance_grants`, `reconciliation_records` | Decision and safety records, some linked to sealed payloads | Mostly metadata | Not by design |
| `outbound_attempts`, `delivery_evidence`, `interpretation_attempts` | Append-only delivery and model records | Provider IDs and timestamps only | No. Append-only by trigger |

## 3. Gaps found

1. **Sealed content cannot be deleted.** Triggers on `protected_payloads` abort any update or delete. The table has an `expires_at` column, but nothing can act on it. Today this means every message a tester has sent is kept for ever. That is acceptable for a closed test and not acceptable for real CVs.
2. **There is one shared key family, not a key per person.** Keys are derived from master secrets by version. Destroying one person's data by destroying their key is therefore not possible today. Key management is still a proposal (R9-003).
3. **Task event payloads are plain text and immutable.** Until every event type is listed, we cannot say they hold no personal content, and they cannot be edited or deleted if they do.
4. **Nobody can see or control what is kept.** There is no way for a person to ask what is stored, or to ask for removal, other than the name.
5. **No retention clock runs anywhere.** Nothing expires on a schedule.
6. **Backups, replicas and downstream copies are not mapped.** The roadmap requires deletion claims not to go beyond what can be shown (section 4 and open item 5).
7. **Where the data sits and who else handles it is not recorded.** The database, the AI model provider and the WhatsApp provider may each be in another country. Section 72 needs a written answer for each. COUNSEL.
8. **Logs.** The rule is that logs never hold message text or names. Nothing yet proves it across the whole code base.

## 4. Principles for the design

These follow rules already set in the roadmap and Decision Log, and do not add new product decisions.

- Keep the minimum needed for the purpose. Do not collect a field because it might be useful.
- A person can see, correct and delete their own information. In phase one they do this through WhatsApp.
- Deletion claims must match what can be shown. If a backup still holds a copy, we say so, with its end date.
- Private user information is never reused as shared knowledge or training material.
- Anything that fails or is unclear fails closed, with no data sent or kept.
- One mechanism. Deletion, expiry and "forget me" all use the same Core path, with no second route.

## 5. Proposed work, in order

Each phase is a separate piece of work with its own approval, tests and evidence. None starts without B's approval.

**P0. Decisions (no code).** B and counsel settle the questions in section 6. Output: decision entries in the Decision Log.

**P1. Complete the inventory.** Read migrations 0004 to 0008, list every event type written to `core_task_events`, and check every log line. Output: a checked data map and a test that fails if a new table or column holding personal data is added without a map entry.

**P2. A safe way to delete.** Choose and build one deletion mechanism (options in section 7). It must handle sealed payloads, the links to them, and the immutable history, and it must record that a deletion happened without keeping the content.

**P3. Retention clock.** Give every kind of stored content a retention period and a scheduled, audited job that applies it. The job is switched off by default and changes nothing live until B approves.

**P4. Person-facing controls.** Plain-language WhatsApp commands to see what is kept and to delete it, built on the same Core path as P2. Wording goes through the message catalogue. A deletion request needs the same care as any approval: a typed "yes" alone is never enough.

**P5. Incident readiness.** A written procedure for a suspected leak: who decides, what is switched off, who must be told and within what time. COUNSEL to confirm the legal duties.

**Gate.** No live CV, profile or document collection from a real person until P1 to P4 are complete and B has approved each.

## 6. Decisions needed

All are PROPOSED, none approved.

| # | Decision | Recommendation | Who |
|---|---|---|---|
| PR-1 | How long to keep a CV and profile while the person is active | Keep only while the person is using the service, and ask them to confirm at a set interval. Exact period to be set by B with counsel | B, COUNSEL |
| PR-2 | What happens to a CV and profile when the person goes quiet | Delete after a fixed inactivity period, with a plain-language warning first | B, COUNSEL |
| PR-3 | How long to keep message bodies, and the replies we sent | Shorter than CVs. Default to deleting them once the task they belong to is finished | B, COUNSEL |
| PR-4 | What we must keep for audit, and for how long | Keep only non-content facts: who, what kind of action, when and the outcome. Never the message text | B, COUNSEL |
| PR-5 | Whether AI ranking or matching of candidates counts as profiling under POPIA section 58 | Treat it as unresolved until counsel answers, as already recorded in the Jobs open items | COUNSEL |
| PR-6 | Children and special personal information (for example health, or criminal history in a CV) | Do not ask for it. If a person volunteers it, do not store it beyond the task. Counsel to confirm | COUNSEL |
| PR-7 | Where data sits and which outside providers handle it | Write down every place, then have counsel answer section 72 for each | B, COUNSEL |
| PR-8 | The deletion mechanism (section 7) | Option C below | B |

## 7. Options for deleting sealed content

**Option A. Allow deletion in the database.** Replace the no-delete triggers with a single controlled delete path. Simple. But the triggers exist to protect audit integrity, so the change is large, and deleted rows leave gaps that must be explained. Backups still hold the content until they age out.

**Option B. Destroy the key instead.** Seal each person's data under its own key and delete that key to make the data unreadable. Fast and works for backups too. It needs per-person keys, which means approving a key-management design first (R9-003), and COUNSEL must confirm that unreadable counts as destroyed under section 14.

**Option C. Both, in stages.** Build the controlled delete path (A) for the content we control now, and design per-person keys (B) for the CV and document data before it is collected. Recommended, because CV data is new and can be built right from the start, while existing test data is small.

Whichever is chosen, the result must be recorded as a fact that holds no content: person, kind of data, time, and method.

## 8. What this plan does not do

- It does not change any code, table, trigger, key or setting.
- It does not decide any retention period. Those are B's and counsel's calls.
- It does not claim POPIA compliance. It lists what has to be true before real CV data is collected.

## 9. Sources checked

POPIA sections 14, 24 and 72 were checked against the Act's published text (lawlibrary.org.za and gov.za copies). Table contents come from the repository migrations named in section 2.
