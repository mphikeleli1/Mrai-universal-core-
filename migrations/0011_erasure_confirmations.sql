PRAGMA foreign_keys = ON;

-- Privacy P4: a one-time code the person must retype to confirm deleting their data.
-- Only a hash of the code is stored, and it is cleared once the erasure is done.

CREATE TABLE erasure_confirmations (
  confirmation_id TEXT PRIMARY KEY,
  subject_user_id TEXT NOT NULL REFERENCES identities(user_id),
  scope TEXT NOT NULL CHECK(scope = 'all_content'),
  code_hash TEXT NOT NULL,
  code_key_id TEXT NOT NULL,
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
