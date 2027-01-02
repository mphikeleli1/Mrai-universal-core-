-- Jobs foundation proposal (synthetic/isolated use only until separately approved).
-- Adds durable candidate/consent records and a separate envelope-encrypted Jobs payload store.
-- This migration is not production-authorised by being present in a branch.

PRAGMA foreign_keys = ON;

CREATE TABLE jobs_consent_requests (
  request_id TEXT PRIMARY KEY,
  owner_user_id TEXT NOT NULL REFERENCES identities(user_id),
  purpose TEXT NOT NULL CHECK(purpose = 'CV_AND_JOB_SEARCH'),
  notice_version TEXT NOT NULL CHECK(length(notice_version) BETWEEN 3 AND 64),
  notice_sha256 TEXT NOT NULL CHECK(length(notice_sha256)=64 AND notice_sha256 NOT GLOB '*[^0-9a-f]*'),
  request_inbound_event_id TEXT NOT NULL UNIQUE REFERENCES inbound_events(event_id),
  reply_inbound_event_id TEXT UNIQUE REFERENCES inbound_events(event_id),
  status TEXT NOT NULL CHECK(status IN ('PENDING','ACCEPTED','EXPIRED','SUPERSEDED','REVOKED')),
  failed_attempts INTEGER NOT NULL DEFAULT 0 CHECK(typeof(failed_attempts)='integer' AND failed_attempts BETWEEN 0 AND 3),
  created_at TEXT NOT NULL,
  expires_at TEXT NOT NULL,
  accepted_at TEXT,
  consumed_at TEXT,
  CHECK(julianday(expires_at) > julianday(created_at)),
  CHECK(
    (status='PENDING' AND reply_inbound_event_id IS NULL AND accepted_at IS NULL AND consumed_at IS NULL) OR
    (status='ACCEPTED' AND reply_inbound_event_id IS NOT NULL AND accepted_at IS NOT NULL AND consumed_at IS NOT NULL) OR
    (status IN ('EXPIRED','SUPERSEDED','REVOKED'))
  )
);
CREATE TRIGGER jobs_consent_requests_start_pending
BEFORE INSERT ON jobs_consent_requests
WHEN NEW.status<>'PENDING' OR NEW.reply_inbound_event_id IS NOT NULL
  OR NEW.accepted_at IS NOT NULL OR NEW.consumed_at IS NOT NULL
BEGIN SELECT RAISE(ABORT,'Jobs consent requests must start pending'); END;

CREATE UNIQUE INDEX jobs_consent_one_pending_per_owner
  ON jobs_consent_requests(owner_user_id,purpose) WHERE status='PENDING';
CREATE INDEX jobs_consent_expiry ON jobs_consent_requests(status,expires_at);

CREATE TABLE jobs_consent_attempts (
  attempt_id TEXT PRIMARY KEY,
  request_id TEXT NOT NULL REFERENCES jobs_consent_requests(request_id),
  owner_user_id TEXT NOT NULL REFERENCES identities(user_id),
  inbound_event_id TEXT NOT NULL UNIQUE REFERENCES inbound_events(event_id),
  outcome TEXT NOT NULL CHECK(outcome='REJECTED'),
  attempted_at TEXT NOT NULL
);
CREATE INDEX jobs_consent_attempts_request_time
  ON jobs_consent_attempts(request_id,attempted_at);

CREATE TRIGGER jobs_consent_attempts_owner_match
BEFORE INSERT ON jobs_consent_attempts
WHEN NOT EXISTS (
  SELECT 1 FROM jobs_consent_requests r
  JOIN inbound_events e ON e.event_id=NEW.inbound_event_id
  WHERE r.request_id=NEW.request_id AND r.owner_user_id=NEW.owner_user_id
    AND r.status='PENDING' AND r.failed_attempts<3
    AND r.expires_at>NEW.attempted_at
    AND r.request_inbound_event_id<>NEW.inbound_event_id
    AND e.owner_user_id=NEW.owner_user_id
    AND e.provider_event_type='incomingMessageReceived'
    AND e.received_at=NEW.attempted_at
)
BEGIN SELECT RAISE(ABORT,'Consent attempt must be a distinct live event from the same owner'); END;
CREATE TRIGGER jobs_consent_attempts_no_update
BEFORE UPDATE ON jobs_consent_attempts
BEGIN SELECT RAISE(ABORT,'Jobs consent attempts are append-only'); END;
CREATE TRIGGER jobs_consent_attempts_no_delete
BEFORE DELETE ON jobs_consent_attempts
BEGIN SELECT RAISE(ABORT,'Jobs consent attempts are append-only'); END;

CREATE TABLE jobs_candidates (
  candidate_id TEXT PRIMARY KEY,
  owner_user_id TEXT NOT NULL UNIQUE REFERENCES identities(user_id),
  status TEXT NOT NULL CHECK(status IN ('ACTIVE','PAUSED','CLOSED')),
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  version INTEGER NOT NULL DEFAULT 1 CHECK(typeof(version)='integer' AND version > 0),
  consent_id TEXT NOT NULL UNIQUE,
  consent_request_id TEXT NOT NULL UNIQUE REFERENCES jobs_consent_requests(request_id),
  consent_purpose TEXT NOT NULL CHECK(consent_purpose='CV_AND_JOB_SEARCH'),
  consent_notice_version TEXT NOT NULL,
  consent_status TEXT NOT NULL CHECK(consent_status IN ('ACTIVE','REVOKED')),
  consent_accepted_at TEXT NOT NULL,
  consent_revoked_at TEXT,
  CHECK(
    (consent_status='ACTIVE' AND consent_revoked_at IS NULL AND status IN ('ACTIVE','PAUSED')) OR
    (consent_status='REVOKED' AND consent_revoked_at IS NOT NULL AND status IN ('PAUSED','CLOSED'))
  )
);
CREATE INDEX jobs_candidates_status_updated ON jobs_candidates(status,updated_at);

CREATE TRIGGER jobs_candidates_consent_match
BEFORE INSERT ON jobs_candidates
WHEN NOT EXISTS (
  SELECT 1 FROM jobs_consent_requests r
  WHERE r.request_id=NEW.consent_request_id
    AND r.owner_user_id=NEW.owner_user_id
    AND r.purpose=NEW.consent_purpose
    AND r.notice_version=NEW.consent_notice_version
    AND r.status='ACCEPTED'
    AND r.accepted_at=NEW.consent_accepted_at
)
BEGIN SELECT RAISE(ABORT,'Candidate requires matching durable accepted consent'); END;

CREATE TRIGGER jobs_candidates_owner_immutable
BEFORE UPDATE OF candidate_id,owner_user_id ON jobs_candidates
WHEN NEW.candidate_id<>OLD.candidate_id OR NEW.owner_user_id<>OLD.owner_user_id
BEGIN SELECT RAISE(ABORT,'Jobs candidate identity binding is immutable'); END;

-- Separate table is intentional: the general protected_payloads table has a
-- legacy AES-256-GCM CHECK and immutable Core semantics. Jobs uses the existing
-- envelope sealer (AES-256-GCM-ENVELOPE-V1) with a random per-payload DEK.
CREATE TABLE jobs_protected_payloads (
  payload_id TEXT PRIMARY KEY,
  candidate_id TEXT NOT NULL REFERENCES jobs_candidates(candidate_id),
  owner_user_id TEXT NOT NULL REFERENCES identities(user_id),
  purpose TEXT NOT NULL CHECK(purpose IN (
    'IN_PROGRESS_CV_ANSWERS','CONFIRMED_PRIVATE_CV_DRAFT',
    'INTERVIEW_PRACTICE_ANSWERS','APPLICATION_PACKAGE'
  )),
  key_id TEXT NOT NULL,
  algorithm TEXT NOT NULL CHECK(algorithm='AES-256-GCM-ENVELOPE-V1'),
  nonce_b64 TEXT NOT NULL,
  ciphertext_b64 TEXT NOT NULL,
  auth_tag_b64 TEXT NOT NULL,
  wrapped_dek_nonce_b64 TEXT NOT NULL,
  wrapped_dek_ciphertext_b64 TEXT NOT NULL,
  wrapped_dek_auth_tag_b64 TEXT NOT NULL,
  payload_schema_version INTEGER NOT NULL DEFAULT 1 CHECK(typeof(payload_schema_version)='integer' AND payload_schema_version > 0),
  created_at TEXT NOT NULL,
  expires_at TEXT NOT NULL,
  erased_at TEXT,
  UNIQUE(candidate_id,payload_id),
  CHECK(julianday(expires_at)>julianday(created_at)),
  CHECK(
    (erased_at IS NULL AND length(ciphertext_b64)>0 AND length(nonce_b64)>0
      AND length(auth_tag_b64)>0 AND length(wrapped_dek_nonce_b64)>0
      AND length(wrapped_dek_ciphertext_b64)>0 AND length(wrapped_dek_auth_tag_b64)>0)
    OR
    (erased_at IS NOT NULL AND ciphertext_b64='' AND nonce_b64=''
      AND auth_tag_b64='' AND wrapped_dek_nonce_b64=''
      AND wrapped_dek_ciphertext_b64='' AND wrapped_dek_auth_tag_b64='')
  )
);
CREATE INDEX jobs_payloads_owner_purpose ON jobs_protected_payloads(owner_user_id,purpose,created_at);
CREATE INDEX jobs_payloads_candidate_purpose ON jobs_protected_payloads(candidate_id,purpose,created_at);

CREATE TRIGGER jobs_payloads_owner_match
BEFORE INSERT ON jobs_protected_payloads
WHEN NOT EXISTS (
  SELECT 1 FROM jobs_candidates c
  WHERE c.candidate_id=NEW.candidate_id
    AND c.owner_user_id=NEW.owner_user_id
    AND c.status='ACTIVE' AND c.consent_status='ACTIVE'
)
BEGIN SELECT RAISE(ABORT,'Jobs payload owner, candidate and active consent must match'); END;

CREATE TABLE jobs_payload_erasure_grants (
  payload_id TEXT PRIMARY KEY REFERENCES jobs_protected_payloads(payload_id),
  request_id TEXT NOT NULL REFERENCES erasure_requests(request_id),
  granted_at TEXT NOT NULL
);
CREATE TRIGGER jobs_payload_erasure_grants_owner_match
BEFORE INSERT ON jobs_payload_erasure_grants
WHEN NOT EXISTS (
  SELECT 1 FROM erasure_requests r
  JOIN jobs_protected_payloads p ON p.payload_id=NEW.payload_id
  JOIN jobs_candidates c ON c.candidate_id=p.candidate_id
  WHERE r.request_id=NEW.request_id AND r.completed_at IS NULL
    AND r.subject_user_id=p.owner_user_id AND c.owner_user_id=r.subject_user_id
)
BEGIN SELECT RAISE(ABORT,'Jobs erasure grant must match the requesting candidate owner'); END;
CREATE TRIGGER jobs_payload_erasure_grants_no_update
BEFORE UPDATE ON jobs_payload_erasure_grants
BEGIN SELECT RAISE(ABORT,'Jobs erasure grants are append-only'); END;
CREATE TRIGGER jobs_payload_erasure_grants_no_delete
BEFORE DELETE ON jobs_payload_erasure_grants
BEGIN SELECT RAISE(ABORT,'Jobs erasure grants are append-only'); END;

CREATE TRIGGER jobs_payloads_controlled_update
BEFORE UPDATE ON jobs_protected_payloads
WHEN NOT (
  -- Controlled key rotation: payload ciphertext and identity remain unchanged;
  -- only the wrapped DEK and its key ID may change.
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
  -- Controlled erasure: blank ciphertext and wrapped DEK with a matching grant.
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
)
BEGIN SELECT RAISE(ABORT,'Jobs payloads only permit wrapped-key rotation or recorded erasure'); END;

CREATE TRIGGER jobs_payloads_no_delete
BEFORE DELETE ON jobs_protected_payloads
BEGIN SELECT RAISE(ABORT,'Jobs payload rows are retained as non-content audit links'); END;

CREATE TRIGGER jobs_consent_requests_no_delete
BEFORE DELETE ON jobs_consent_requests
BEGIN SELECT RAISE(ABORT,'Jobs consent requests are append-only'); END;

CREATE TRIGGER jobs_consent_requests_transition_guard
BEFORE UPDATE ON jobs_consent_requests
WHEN NOT (
  NEW.request_id=OLD.request_id AND NEW.owner_user_id=OLD.owner_user_id
  AND NEW.purpose=OLD.purpose AND NEW.notice_version=OLD.notice_version
  AND NEW.notice_sha256=OLD.notice_sha256
  AND NEW.request_inbound_event_id=OLD.request_inbound_event_id
  AND NEW.created_at=OLD.created_at AND NEW.expires_at=OLD.expires_at
  AND NEW.failed_attempts>=OLD.failed_attempts AND NEW.failed_attempts<=3
  AND (
    (OLD.status='PENDING' AND NEW.status='PENDING'
      AND NEW.reply_inbound_event_id IS NULL AND NEW.accepted_at IS NULL AND NEW.consumed_at IS NULL
      AND NEW.failed_attempts>OLD.failed_attempts)
    OR
    (OLD.status='PENDING' AND NEW.status='ACCEPTED'
      AND NEW.reply_inbound_event_id IS NOT NULL AND NEW.accepted_at IS NOT NULL AND NEW.consumed_at IS NOT NULL
      AND EXISTS (
        SELECT 1 FROM inbound_events e
        WHERE e.event_id=NEW.reply_inbound_event_id
          AND e.owner_user_id=NEW.owner_user_id
          AND e.provider_event_type='incomingMessageReceived'
          AND e.received_at=NEW.accepted_at
          AND e.event_id<>NEW.request_inbound_event_id
      ))
    OR
    (OLD.status='PENDING' AND NEW.status IN ('EXPIRED','SUPERSEDED','REVOKED')
      AND NEW.reply_inbound_event_id IS NULL AND NEW.accepted_at IS NULL AND NEW.consumed_at IS NULL)
  )
)
BEGIN SELECT RAISE(ABORT,'Invalid or repeated Jobs consent transition'); END;

CREATE TRIGGER jobs_candidates_no_delete
BEFORE DELETE ON jobs_candidates
BEGIN SELECT RAISE(ABORT,'Jobs candidate records are retained as non-content ownership evidence'); END;
