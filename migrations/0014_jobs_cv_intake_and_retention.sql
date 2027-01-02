PRAGMA foreign_keys = ON;

CREATE TABLE jobs_cv_intakes (
  intake_id TEXT PRIMARY KEY,
  candidate_id TEXT NOT NULL REFERENCES jobs_candidates(candidate_id),
  owner_user_id TEXT NOT NULL REFERENCES identities(user_id),
  status TEXT NOT NULL CHECK(status IN ('ACTIVE','COMPLETED','ABANDONED','EXPIRED')),
  started_at TEXT NOT NULL,
  last_activity_at TEXT NOT NULL,
  expires_at TEXT NOT NULL,
  ended_at TEXT,
  version INTEGER NOT NULL DEFAULT 1 CHECK(typeof(version)='integer' AND version > 0),
  CHECK(julianday(expires_at) > julianday(started_at)),
  CHECK(julianday(last_activity_at) >= julianday(started_at)),
  CHECK(
    (status='ACTIVE' AND ended_at IS NULL) OR
    (status IN ('COMPLETED','ABANDONED','EXPIRED') AND ended_at IS NOT NULL)
  )
);

CREATE UNIQUE INDEX jobs_cv_intakes_one_active
  ON jobs_cv_intakes(candidate_id) WHERE status='ACTIVE';
CREATE INDEX jobs_cv_intakes_expiry ON jobs_cv_intakes(status,expires_at);
CREATE INDEX jobs_cv_intakes_owner ON jobs_cv_intakes(owner_user_id,status);

CREATE TRIGGER jobs_cv_intakes_owner_match
BEFORE INSERT ON jobs_cv_intakes
WHEN NOT EXISTS (
  SELECT 1 FROM jobs_candidates c
  WHERE c.candidate_id=NEW.candidate_id
    AND c.owner_user_id=NEW.owner_user_id
    AND c.status='ACTIVE' AND c.consent_status='ACTIVE'
)
BEGIN SELECT RAISE(ABORT,'CV intake requires an active consented candidate owned by the same identity'); END;

CREATE TRIGGER jobs_cv_intakes_transition_guard
BEFORE UPDATE ON jobs_cv_intakes
WHEN NOT (
  NEW.intake_id=OLD.intake_id AND NEW.candidate_id=OLD.candidate_id
  AND NEW.owner_user_id=OLD.owner_user_id AND NEW.started_at=OLD.started_at
  AND (
    (OLD.status='ACTIVE' AND NEW.status='ACTIVE'
      AND NEW.ended_at IS NULL
      AND julianday(NEW.last_activity_at) > julianday(OLD.last_activity_at)
      AND julianday(NEW.expires_at) >= julianday(OLD.expires_at))
    OR
    (OLD.status='ACTIVE' AND NEW.status IN ('COMPLETED','ABANDONED','EXPIRED')
      AND NEW.ended_at IS NOT NULL
      AND NEW.last_activity_at=OLD.last_activity_at
      AND NEW.expires_at=OLD.expires_at)
  )
)
BEGIN SELECT RAISE(ABORT,'Invalid or repeated CV intake transition'); END;

CREATE TRIGGER jobs_cv_intakes_no_delete
BEFORE DELETE ON jobs_cv_intakes
BEGIN SELECT RAISE(ABORT,'CV intake records are retained as non-content activity evidence'); END;

ALTER TABLE jobs_protected_payloads ADD COLUMN intake_id TEXT REFERENCES jobs_cv_intakes(intake_id);
CREATE INDEX jobs_payloads_intake ON jobs_protected_payloads(intake_id,purpose);

CREATE TRIGGER jobs_payloads_intake_required
BEFORE INSERT ON jobs_protected_payloads
WHEN NEW.purpose='IN_PROGRESS_CV_ANSWERS'
  AND NOT EXISTS (
    SELECT 1 FROM jobs_cv_intakes t
    WHERE t.intake_id=NEW.intake_id
      AND t.candidate_id=NEW.candidate_id
      AND t.owner_user_id=NEW.owner_user_id
      AND t.status='ACTIVE'
      AND t.expires_at>NEW.created_at
  )
BEGIN SELECT RAISE(ABORT,'In-progress CV answers require a live intake for the same candidate'); END;

DROP TRIGGER jobs_payloads_controlled_update;

CREATE TRIGGER jobs_payloads_controlled_update
BEFORE UPDATE ON jobs_protected_payloads
WHEN NOT (
  (OLD.erased_at IS NULL AND NEW.erased_at IS NULL
    AND NEW.payload_id=OLD.payload_id AND NEW.candidate_id=OLD.candidate_id
    AND NEW.owner_user_id=OLD.owner_user_id AND NEW.purpose=OLD.purpose
    AND NEW.algorithm=OLD.algorithm AND NEW.nonce_b64=OLD.nonce_b64
    AND NEW.ciphertext_b64=OLD.ciphertext_b64 AND NEW.auth_tag_b64=OLD.auth_tag_b64
    AND NEW.payload_schema_version=OLD.payload_schema_version
    AND NEW.created_at=OLD.created_at AND NEW.expires_at=OLD.expires_at
    AND NEW.key_id<>OLD.key_id
    AND length(NEW.wrapped_dek_nonce_b64)>0
    AND length(NEW.wrapped_dek_ciphertext_b64)>0
    AND length(NEW.wrapped_dek_auth_tag_b64)>0)
  OR
  (OLD.erased_at IS NULL AND NEW.erased_at IS NOT NULL
    AND NEW.ciphertext_b64='' AND NEW.nonce_b64='' AND NEW.auth_tag_b64=''
    AND NEW.wrapped_dek_nonce_b64='' AND NEW.wrapped_dek_ciphertext_b64=''
    AND NEW.wrapped_dek_auth_tag_b64=''
    AND NEW.payload_id=OLD.payload_id AND NEW.candidate_id=OLD.candidate_id
    AND NEW.owner_user_id=OLD.owner_user_id AND NEW.purpose=OLD.purpose
    AND NEW.key_id=OLD.key_id AND NEW.algorithm=OLD.algorithm
    AND NEW.payload_schema_version=OLD.payload_schema_version
    AND NEW.created_at=OLD.created_at AND NEW.expires_at=OLD.expires_at
    AND EXISTS (SELECT 1 FROM jobs_payload_erasure_grants g WHERE g.payload_id=OLD.payload_id))
  OR
  (OLD.erased_at IS NULL AND NEW.erased_at IS NOT NULL
    AND NEW.ciphertext_b64='' AND NEW.nonce_b64='' AND NEW.auth_tag_b64=''
    AND NEW.wrapped_dek_nonce_b64='' AND NEW.wrapped_dek_ciphertext_b64=''
    AND NEW.wrapped_dek_auth_tag_b64=''
    AND NEW.payload_id=OLD.payload_id AND NEW.candidate_id=OLD.candidate_id
    AND NEW.owner_user_id=OLD.owner_user_id AND NEW.purpose=OLD.purpose
    AND NEW.key_id=OLD.key_id AND NEW.algorithm=OLD.algorithm
    AND NEW.payload_schema_version=OLD.payload_schema_version
    AND NEW.created_at=OLD.created_at AND NEW.expires_at=OLD.expires_at
    AND julianday(NEW.erased_at) >= julianday(OLD.expires_at))
)
BEGIN SELECT RAISE(ABORT,'Jobs payloads only permit wrapped-key rotation, recorded erasure or retention expiry'); END;

CREATE TABLE jobs_payload_expiry_events (
  event_id TEXT PRIMARY KEY,
  payload_id TEXT NOT NULL,
  candidate_id TEXT NOT NULL,
  owner_user_id TEXT NOT NULL,
  purpose TEXT NOT NULL,
  event_type TEXT NOT NULL CHECK(event_type='EXPIRED'),
  expired_at TEXT NOT NULL,
  recorded_at TEXT NOT NULL,
  CHECK(julianday(recorded_at) >= julianday(expired_at))
);
CREATE UNIQUE INDEX jobs_payload_expiry_once ON jobs_payload_expiry_events(payload_id);
CREATE INDEX jobs_payload_expiry_recorded ON jobs_payload_expiry_events(recorded_at);

CREATE TRIGGER jobs_payload_expiry_events_no_update
BEFORE UPDATE ON jobs_payload_expiry_events
BEGIN SELECT RAISE(ABORT,'Jobs payload expiry records are append-only'); END;
CREATE TRIGGER jobs_payload_expiry_events_no_delete
BEFORE DELETE ON jobs_payload_expiry_events
BEGIN SELECT RAISE(ABORT,'Jobs payload expiry records are append-only'); END;
