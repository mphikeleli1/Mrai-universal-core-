PRAGMA foreign_keys = ON;

-- Privacy P2: one recorded way to erase a person's sealed content.
-- Rows are kept. Only the content is blanked, and only for the person who asked.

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
