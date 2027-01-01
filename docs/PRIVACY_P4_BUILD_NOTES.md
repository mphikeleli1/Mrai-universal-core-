# Privacy P4 build notes: what changed from the design

Status: describes the code in the P4 implementation pull request. Documentation only. It approves nothing, and nothing here is live.

Design: `docs/PRIVACY_P4_DESIGN.md`. B approved decisions P4-1 to P4-6 on 1 January 2027.

## Where the design and the code differ

- **Order of steps.** The design said the commands run before the AI step. In the code the AI reads every message first, then the intake handler sees the reading. The handler checks for a privacy command at that point, before it builds the normal reply. A privacy command creates no task and uses the same outbox. The AI cannot change the privacy reply. A message flagged as an emergency never takes this path.
- **Extra column.** Migration 0011 has `code_key_id`. It records which key hashed the code, so a code still checks correctly after a key change.
- **Where the erase step runs.** It runs at the end of the intake sweep (`src/infrastructure/intake/sweeper.js`), not inside the handler. That sweep runs every time the scheduled job runs.
- **Waiting for the goodbye.** Erasure starts when the goodbye message is sent, rejected or unknown. If the goodbye is still queued after 15 minutes, erasure goes ahead and the goodbye is cancelled. The person asked for the deletion and confirmed it.
- **One extra guard.** A confirmation that did not apply stops the whole save, so no goodbye is queued. Erasure from WhatsApp also stops if its confirmation is not ready.

## How it is switched on

- The commands and the erase step exist only when the setting `PRIVACY_COMMANDS` is `on`. Without it, the runtime builds neither and the handler and sweeper behave as before.
- The setting is not listed in the live settings workflow. Adding it, applying migrations 0010 and 0011 to the live database, deploying and turning it on are separate steps that each need B's approval.
- With the flag on but migration 0011 missing, the privacy step fails safe: each failure logs one fixed code and the message gets the normal reply.

## What the tests cover, and what they do not

- The matching rules, every new message against the plain-language rules, the code flow, wrong and late codes, other people's codes, the goodbye order, the 15-minute fallback, the unknown-result case, and the sweeper result shape.
- The intake handler's privacy path is checked by reading its source and by its constructor rules. It has no full database test, because the tests do not yet build the interpretation tables it needs.

## Still open

- The wording in the delete summary needs a privacy lawyer's review before any real CV is collected.
- Retention periods (P3) and the incident procedure (P5) are not started.
- Backups and open tasks are not erased, as in P2.
