# Privacy P2 design: a safe way to delete

**Status:** PROPOSED. Documentation only. Nothing here is approved by B. It authorises no code, migration, deployment or live change. It is phase P2 of `docs/PRIVACY_RETENTION_FOUNDATION_PLAN.md` and uses `docs/PRIVACY_DATA_MAP.md`.

**Written:** 1 January 2027, against `main` at `71331268ff7977f2e46be0d1dc94e09e83191968`.

**Not legal advice.** Items marked COUNSEL need a qualified South African privacy lawyer.

## 1. What this solves

Today a person's messages, replies, model results and WhatsApp address sit in `protected_payloads`, and a trigger blocks every change and delete (data map, findings). So "delete my data" cannot be done. This design adds one controlled way to erase a person's sealed content, and keeps the rest of the audit history intact.

It is stage 1 of option C in the plan (PR-8): a controlled path for content we hold now. Stage 2, a separate key per person for CV and document data, is designed before any CV is collected and is not part of this proposal.

## 2. The idea in plain words

Keep every row, so links and audit history still work. Blank the locked content inside it. The database allows that one change, and only when a recorded erasure request for the same person exists. Nothing else about the locked tables changes.

- Rows are never deleted, so no link breaks.
- The content (`ciphertext_b64`, `nonce_b64`, `auth_tag_b64`) is replaced by empty text and `erased_at` is set. The content is then gone, not hidden.
- The same step makes the person's phone number unlinkable and closes their account.
- A content-free record says that it happened.

## 3. What is erased, changed or kept

| Item | After erasure |
|---|---|
| Every sealed payload owned by the person (messages, replies, model results, phone address, evidence) | Content blanked, row kept, `erased_at` set |
| `user_profile` (saved name) | Row deleted |
| `identities` | Status `closed`. The phone lookup hash is replaced by an unrelated value, so the number can no longer be matched to this record. The random user id stays |
| `channel_routes` | Status `revoked`. Lookup hash replaced the same way |
| `conversations` | Status `closed` |
| Pending replies (`outbound_messages` in `PENDING`) | Set to `FAILED_FINAL`. Nothing is sent after erasure |
| Pending or approved `approvals` | Set to `superseded` |
| Task events, interpretation records, attempts, delivery evidence, usage records | Kept. They hold ids, fixed codes, counts and times, not content (data map). Usage ledger rows follow their own 13 month rule |
| Sent or unknown replies (`SENT_ACCEPTED`, `SENDING`, `UNKNOWN`) | Status kept. Nothing is ever resent automatically |

## 4. What erasure does not reach

- The person's own phone, and copies held by WhatsApp or the WhatsApp provider.
- Database backups. D1 Time Travel can restore any minute within 30 days on the Workers Paid plan, or 7 days on the Workers Free plan, so an older copy can exist until it ages out [Cloudflare D1 docs](https://developers.cloudflare.com/d1/reference/time-travel/). Which plan applies here is not checked yet. The person is told this in plain words (P4).
- Anything the AI model provider may hold. Not yet mapped (PR-7, COUNSEL).
- The random user id, timestamps, counts and provider message ids. Whether that counts as de-identified is a COUNSEL question.

## 5. The exact database change (migration 0010, proposed text)

This text is not in `migrations/` and is not applied anywhere. It is here for review. Applying it to the live database is a separate approval.

```sql
PRAGMA foreign_keys = ON;

ALTER TABLE protected_payloads ADD COLUMN erased_at TEXT;

CREATE TABLE erasure_requests (
  request_id TEXT PRIMARY KEY,
  subject_user_id TEXT NOT NULL REFERENCES identities(user_id),
  scope TEXT NOT NULL CHECK(scope = 'all_content'),
  requested_at TEXT NOT NULL,
  completed_at TEXT
);
CREATE TABLE erasure_grants (
  payload_id TEXT PRIMARY KEY REFERENCES protected_payloads(payload_id),
  request_id TEXT NOT NULL REFERENCES erasure_requests(request_id),
  granted_at TEXT NOT NULL
);
CREATE TABLE erasure_log (
  request_id TEXT PRIMARY KEY REFERENCES erasure_requests(request_id),
  subject_user_id TEXT NOT NULL,
  payloads_erased INTEGER NOT NULL CHECK(typeof(payloads_erased) = 'integer' AND payloads_erased >= 0),
  method TEXT NOT NULL CHECK(method = 'in_place_blanking'),
  erased_at TEXT NOT NULL
);

-- A grant is only valid for a payload owned by the person who made the request.
CREATE TRIGGER erasure_grants_owner_match BEFORE INSERT ON erasure_grants
WHEN NOT EXISTS (
  SELECT 1 FROM erasure_requests r
  JOIN protected_payloads p ON p.payload_id = NEW.payload_id
  WHERE r.request_id = NEW.request_id AND r.completed_at IS NULL
    AND p.owner_user_id = r.subject_user_id)
BEGIN SELECT RAISE(ABORT, 'erasure grant must match the requesting person'); END;

CREATE TRIGGER erasure_grants_no_update BEFORE UPDATE ON erasure_grants
BEGIN SELECT RAISE(ABORT, 'erasure grants are append-only'); END;
CREATE TRIGGER erasure_grants_no_delete BEFORE DELETE ON erasure_grants
BEGIN SELECT RAISE(ABORT, 'erasure grants are append-only'); END;
CREATE TRIGGER erasure_requests_no_delete BEFORE DELETE ON erasure_requests
BEGIN SELECT RAISE(ABORT, 'erasure requests are append-only'); END;
CREATE TRIGGER erasure_requests_complete_once BEFORE UPDATE ON erasure_requests
WHEN OLD.completed_at IS NOT NULL OR NEW.completed_at IS NULL
  OR NEW.request_id <> OLD.request_id OR NEW.subject_user_id <> OLD.subject_user_id
  OR NEW.scope <> OLD.scope OR NEW.requested_at <> OLD.requested_at
BEGIN SELECT RAISE(ABORT, 'an erasure request can only be completed once'); END;
CREATE TRIGGER erasure_log_no_update BEFORE UPDATE ON erasure_log
BEGIN SELECT RAISE(ABORT, 'erasure log is append-only'); END;
CREATE TRIGGER erasure_log_no_delete BEFORE DELETE ON erasure_log
BEGIN SELECT RAISE(ABORT, 'erasure log is append-only'); END;

-- Replaces protected_payloads_no_update. Deleting stays blocked by protected_payloads_no_delete.
DROP TRIGGER protected_payloads_no_update;
CREATE TRIGGER protected_payloads_erase_only BEFORE UPDATE ON protected_payloads
WHEN NOT (
  OLD.erased_at IS NULL AND NEW.erased_at IS NOT NULL
  AND NEW.ciphertext_b64 = '' AND NEW.nonce_b64 = '' AND NEW.auth_tag_b64 = ''
  AND NEW.payload_id = OLD.payload_id AND NEW.owner_user_id = OLD.owner_user_id
  AND NEW.purpose = OLD.purpose AND NEW.key_id = OLD.key_id AND NEW.algorithm = OLD.algorithm
  AND NEW.created_at = OLD.created_at AND NEW.expires_at IS OLD.expires_at
  AND EXISTS (SELECT 1 FROM erasure_grants g WHERE g.payload_id = OLD.payload_id))
BEGIN SELECT RAISE(ABORT, 'protected payloads can only be erased through a recorded erasure request'); END;
```

## 6. The one Core path (no second route)

A single Core function, `eraseSubject`, runs these statements in one D1 batch, so it all happens or none of it does:

1. Insert the erasure request.
2. Insert a grant for every unerased payload the person owns.
3. Blank those payloads and set `erased_at`.
4. Set the person's `PENDING` replies to `FAILED_FINAL`.
5. Revoke their routes and replace the lookup hashes.
6. Close their conversations.
7. Supersede their pending or approved approvals.
8. Close the identity and replace its lookup hash.
9. Delete the saved name.
10. Write the content-free log row (who, how many, when, method).
11. Mark the request completed.

In P2 this function has no live entry point. It is built and tested, and nothing calls it. P4 (the WhatsApp "delete my data" command) will call this same function, with the approval care the plan requires.

## 7. Changes to existing code

- Reading an erased payload must fail closed with a clear code (`PAYLOAD_ERASED`), not a confusing decryption error. The outbox drainer and the interpretation runner treat it as a failed item and never retry or resend.
- Task event payloads get an allow-list so they can only hold ids and fixed codes. Before adding it, a test lists every caller that writes an event, so the list is checked, not guessed.
- The data map and its test are updated for the three new tables.

## 8. Tests before anything is merged

- The database refuses: a normal update of a payload; blanking with no grant; blanking with another person's grant; changing any field other than the content; a second erasure of the same row; any delete.
- After `eraseSubject`: the person's content is blank, routes are revoked, the identity is closed with an unlinkable hash, the name is gone, pending replies are failed, and the log row holds no content.
- Another person's data is untouched.
- A failure part way leaves nothing changed.
- The same phone number can register again as a new person with no access to old content.
- Erased payloads fail closed in the drainer and the runner.
- No log line carries personal content (the existing log guard keeps running).

## 9. Decisions needed from B

| # | Decision | Recommendation |
|---|---|---|
| PR-8 | Approve option C, stage 1: blank content in place through one recorded, Core-only path | Approve |
| P2-1 | Accept that the random user id, times, counts and provider message ids remain after erasure, pending COUNSEL review | Accept for now |
| P2-2 | Confirm P2 ships with no live entry point | Confirm |
| P2-3 | Confirm which Cloudflare plan the database is on, so the backup window is stated correctly | B to confirm |

## 10. What approval would and would not allow

Approving this design lets me build the function, the proposed migration file and the tests on a branch, and run the full checks. It does not allow merging, applying the migration to the live database, deploying, or calling erasure on real data. Each of those is a separate approval.
