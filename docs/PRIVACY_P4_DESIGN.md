# Privacy P4 design: see and delete what mrAI keeps, on WhatsApp

**Status:** PROPOSED. Documentation only. Nothing here is approved by B. It authorises no code, migration, deployment, flag change or live message. It is phase P4 of `docs/PRIVACY_RETENTION_FOUNDATION_PLAN.md` and calls the erasure function built in P2 (`docs/PRIVACY_P2_DESIGN.md`).

**Written:** 1 January 2027, against `main` at `2518055412c537dba9083922655c051109d23f12`.

**Not legal advice.** Items marked COUNSEL need a qualified South African privacy lawyer.

## 1. What this adds

Two things a person can ask for in WhatsApp, in their own words:

- **See:** "what do you keep about me". mrAI replies with a short, plain list of what it holds.
- **Delete:** "delete my data". mrAI explains what will go, asks the person to confirm with a one-time code, then erases everything using the P2 function.

Today the only thing a person can remove is their saved name ("forget my name", `isForgetNameRequest` in `src/core/profile/name-rules.js`). That stays as it is. "Delete my name" does not mean "delete my data", and the two must never be confused.

## 2. The confirmation method

The Jobs plan already says a typed YES is never approval, and the plan for this phase says a deletion request needs the same care. Deleting cannot be undone, so the confirmation must be a deliberate act tied to this exact request.

**Proposal: the person retypes a one-time code.**

1. The person asks to delete.
2. mrAI replies with a plain summary of what will be deleted and what cannot be reached (section 5), and a six digit code, for example "Reply with DELETE 482913 to go ahead. This code works for 10 minutes. If you did not ask for this, ignore it."
3. The person must send that exact word and code. "Yes", "ok", a thumbs up, or a wrong code does nothing, and three wrong tries cancel the request.
4. The code is bound to the exact request: the person, the scope (`all_content`) and the expiry time are hashed together with the code. A code for one request cannot confirm another.

What this protects against: an accidental "yes", a forwarded or replayed message, and a reply that arrives after the time is up. What it does not protect against: someone who already controls the person's phone and reads the code. WhatsApp itself has no second channel, so that risk is stated, not solved.

## 3. How deletion runs, and the farewell message

Erasure cancels pending replies and revokes the person's route, so a goodbye queued at the same moment would never be sent. The design handles this in order, using the one existing outbox:

1. A correct code queues one fixed message through the normal outbox: "Done. I have started deleting what I keep about you. It will finish within a few minutes. I will not message you again unless you message me first." The confirmation row becomes `confirmed`.
2. A later step in the scheduled sweep, after the outbox drain, runs once that message has left the queue (sent, rejected or unknown). It never waits on an unknown result and never resends one.
3. That step calls `eraseSubject` (P2). The confirmation row becomes `done` and records the erasure request id.
4. If the message failed, erasure still runs. The person asked for it and confirmed it.

If the person messages again after erasure, they are treated as a new, unknown sender.

## 4. What "see" shows

One fixed-shape reply, counts and dates only, never message text:

- whether a name is saved, and the name;
- how many messages they sent that are still kept, and how many replies mrAI sent them;
- the date of the oldest kept item;
- a plain line saying nothing else is kept today;
- how to delete.

It reads existing tables with counts, so it needs no migration. Example: "Here is what I keep about you. Your saved name: Sipho. 14 messages you sent me and 14 replies from me, since 26 December. Nothing else. To delete all of it, say: delete my data."

## 5. What the delete summary says, in plain words

- What goes: every message and reply, your saved name, and the link between your number and this record.
- What stays: a record that you asked for deletion, and counts and times that do not show what you wrote.
- What I cannot reach: your own phone, WhatsApp's copies, and backups. Backups are kept for up to 7 days now and up to 30 days after the move to the paid plan [Cloudflare D1 docs](https://developers.cloudflare.com/d1/reference/time-travel/).

COUNSEL must confirm this wording before any real CV is collected.

## 6. The exact database change (migration 0011, proposed text)

This text is not in `migrations/` and is not applied anywhere. It has been run on a scratch copy of migrations 0001, 0002, 0009 and 0010.

```sql
PRAGMA foreign_keys = ON;

CREATE TABLE erasure_confirmations (
  confirmation_id TEXT PRIMARY KEY,
  subject_user_id TEXT NOT NULL REFERENCES identities(user_id),
  scope TEXT NOT NULL CHECK(scope = 'all_content'),
  code_hash TEXT NOT NULL,
  status TEXT NOT NULL CHECK(status IN ('pending','confirmed','expired','cancelled','done')),
  failed_attempts INTEGER NOT NULL DEFAULT 0 CHECK(failed_attempts BETWEEN 0 AND 3),
  created_at TEXT NOT NULL,
  expires_at TEXT NOT NULL,
  confirmed_at TEXT,
  farewell_outbound_id TEXT REFERENCES outbound_messages(outbound_message_id),
  request_id TEXT REFERENCES erasure_requests(request_id)
);
CREATE UNIQUE INDEX idx_one_live_erasure_confirmation
  ON erasure_confirmations(subject_user_id) WHERE status IN ('pending','confirmed');
CREATE INDEX idx_erasure_confirmations_status ON erasure_confirmations(status, expires_at);

CREATE TRIGGER erasure_confirmations_no_delete BEFORE DELETE ON erasure_confirmations
BEGIN SELECT RAISE(ABORT, 'erasure confirmations are append-only'); END;
```

Checked on the scratch copy: a second live request for the same person is refused, a new one is allowed once the old one has expired, a fifth failed attempt is refused, and a delete is refused. The code itself is never stored, only its hash, and the hash is set to an empty value when the request is done.

## 7. Where the code goes

- **Commands:** new deterministic matchers next to the name commands in `src/core/profile/`, checked before the AI step, in the same place the name commands are handled. The AI gate stays the only AI step.
- **Wording:** every message is added to the one Core message catalogue and passes the outbox plain-language check. No new wording file.
- **Code hashing:** the existing HMAC hasher in `src/infrastructure/crypto/`. The random code comes from infrastructure, because Core may not generate randomness.
- **Confirmation and farewell step:** a new repository in `src/infrastructure/d1/`, and one new step in the intake or channel sweeper. `eraseSubject` gains one extra statement that marks the confirmation `done`.
- **Switch:** a flag `PRIVACY_COMMANDS`, off by default. Merging and deploying change nothing for users. Turning it on is a separate approval through the existing flags workflow.
- **Logs:** fixed codes only, for example `PRIVACY_DELETE_REQUESTED`. No text, no code, no name.

## 8. Tests before anything is merged

- The see reply shows counts and dates and never message text.
- "Delete my name" still only removes the name. "Delete my data" never triggers the name flow, and the reverse.
- A wrong code, "yes", an old code, a code for another person, and a fourth try all do nothing, and three wrong tries cancel the request.
- A correct code queues exactly one farewell and marks the request `confirmed`. Repeating the message does not queue a second one.
- The erase step runs after the farewell has left the queue, runs once, and never resends an unknown result.
- A second request from the same person replaces the first.
- With the flag off, both commands behave as they do today.
- Every new message passes the plain-language check, and no log line carries personal content.

## 9. Decisions needed from B

| # | Decision | Recommendation |
|---|---|---|
| P4-1 | Confirm deletion by retyping a one-time code (section 2) | Approve |
| P4-2 | Code lasts 10 minutes, 3 wrong tries cancel it | Approve |
| P4-3 | Farewell first, erasure within minutes, as in section 3 | Approve |
| P4-4 | "See" shows only counts, dates and the saved name (section 4) | Approve |
| P4-5 | Ships behind the `PRIVACY_COMMANDS` flag, off by default | Approve |
| P4-6 | Wording in section 5 goes to COUNSEL before any real CV is collected | Confirm |

## 10. What approval would and would not allow

Approving this design lets me build migration 0011, the commands, the wording, the repository, the sweeper step and the tests on a branch, and run the full checks. It does not allow merging, applying the migration to the live database, deploying, turning the flag on, or deleting any real person's data. Each of those is a separate approval.
