-- Jobs foundation proposal (synthetic/isolated use only until separately approved).
-- Adds durable candidate/consent records and candidate-scoped envelope fields.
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
CREATE UNIQUE INDEX jobs_consent_one_pending_per_owner
  ON jobs_consent_requests(owner_user_id,purpose) WHERE status='PENDING';
CREATE INDEX jobs_consent_expiry
  ON jobs_consent_requests(status,expires_at);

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
CREATE INDEX jobs_candidates_status_updated
  ON jobs_candidates(status,updated_at);

-- Existing general-purpose protected payloads remain valid with NULL candidate_id.
-- Jobs payloads must be explicitly candidate-owned and use the envelope fields.
ALTER TABLE protected_payloads ADD COLUMN candidate_id TEXT REFERENCES jobs_candidates(candidate_id);
ALTER TABLE protected_payloads ADD COLUMN wrapped_dek_nonce_b64 TEXT;
ALTER TABLE protected_payloads ADD COLUMN wrapped_dek_ciphertext_b64 TEXT;
ALTER TABLE protected_payloads ADD COLUMN wrapped_dek_auth_tag_b64 TEXT;
ALTER TABLE protected_payloads ADD COLUMN payload_schema_version INTEGER NOT NULL DEFAULT 1
  CHECK(typeof(payload_schema_version)='integer' AND payload_schema_version > 0);

CREATE INDEX protected_payloads_candidate_purpose
  ON protected_payloads(candidate_id,purpose,created_at);

CREATE TRIGGER protected_payloads_jobs_scope_insert
BEFORE INSERT ON protected_payloads
WHEN (
  NEW.purpose IN ('IN_PROGRESS_CV_ANSWERS','CONFIRMED_PRIVATE_CV_DRAFT','INTERVIEW_PRACTICE_ANSWERS','APPLICATION_PACKAGE')
  AND (
    NEW.candidate_id IS NULL OR
    NEW.wrapped_dek_nonce_b64 IS NULL OR NEW.wrapped_dek_nonce_b64='' OR
    NEW.wrapped_dek_ciphertext_b64 IS NULL OR NEW.wrapped_dek_ciphertext_b64='' OR
    NEW.wrapped_dek_auth_tag_b64 IS NULL OR NEW.wrapped_dek_auth_tag_b64=''
  )
) OR (
  NEW.candidate_id IS NOT NULL AND
  NEW.purpose NOT IN ('IN_PROGRESS_CV_ANSWERS','CONFIRMED_PRIVATE_CV_DRAFT','INTERVIEW_PRACTICE_ANSWERS','APPLICATION_PACKAGE')
)
BEGIN SELECT RAISE(ABORT,'Jobs payloads require candidate ownership and wrapped data key'); END;

-- Replace the Revision 10 erasure guard so erasure also destroys wrapped DEKs.
-- Candidate ownership and schema metadata are immutable; all wrapped-key material
-- must be blanked in the same authorised erasure transition as ciphertext.
DROP TRIGGER protected_payloads_erase_only;
CREATE TRIGGER protected_payloads_erase_only BEFORE UPDATE ON protected_payloads
WHEN NOT (
  OLD.erased_at IS NULL AND NEW.erased_at IS NOT NULL
  AND NEW.ciphertext_b64 = '' AND NEW.nonce_b64 = '' AND NEW.auth_tag_b64 = ''
  AND (OLD.wrapped_dek_nonce_b64 IS NULL OR NEW.wrapped_dek_nonce_b64 = '')
  AND (OLD.wrapped_dek_ciphertext_b64 IS NULL OR NEW.wrapped_dek_ciphertext_b64 = '')
  AND (OLD.wrapped_dek_auth_tag_b64 IS NULL OR NEW.wrapped_dek_auth_tag_b64 = '')
  AND NEW.payload_id = OLD.payload_id AND NEW.owner_user_id = OLD.owner_user_id
  AND NEW.candidate_id IS OLD.candidate_id
  AND NEW.purpose = OLD.purpose AND NEW.key_id = OLD.key_id AND NEW.algorithm = OLD.algorithm
  AND NEW.payload_schema_version = OLD.payload_schema_version
  AND NEW.created_at = OLD.created_at AND NEW.expires_at IS OLD.expires_at
  AND EXISTS (SELECT 1 FROM erasure_grants g WHERE g.payload_id = OLD.payload_id)
)
BEGIN SELECT RAISE(ABORT,'protected payloads can only be erased through a recorded erasure request'); END;

CREATE TRIGGER jobs_consent_requests_no_delete
BEFORE DELETE ON jobs_consent_requests
BEGIN SELECT RAISE(ABORT,'Jobs consent requests are append-only'); END;

CREATE TRIGGER jobs_consent_requests_transition_guard
BEFORE UPDATE ON jobs_consent_requests
WHEN NOT (
  OLD.status='PENDING' AND NEW.status IN ('ACCEPTED','EXPIRED','SUPERSEDED','REVOKED')
  AND NEW.request_id=OLD.request_id AND NEW.owner_user_id=OLD.owner_user_id
  AND NEW.purpose=OLD.purpose AND NEW.notice_version=OLD.notice_version
  AND NEW.notice_sha256=OLD.notice_sha256
  AND NEW.request_inbound_event_id=OLD.request_inbound_event_id
  AND NEW.created_at=OLD.created_at AND NEW.expires_at=OLD.expires_at
  AND NEW.failed_attempts>=OLD.failed_attempts AND NEW.failed_attempts<=3
  AND (
    (NEW.status='ACCEPTED' AND NEW.reply_inbound_event_id IS NOT NULL AND NEW.accepted_at IS NOT NULL AND NEW.consumed_at IS NOT NULL) OR
    (NEW.status IN ('EXPIRED','SUPERSEDED','REVOKED'))
  )
)
BEGIN SELECT RAISE(ABORT,'Invalid or repeated Jobs consent transition'); END;

CREATE TRIGGER jobs_candidates_no_delete
BEFORE DELETE ON jobs_candidates
BEGIN SELECT RAISE(ABORT,'Jobs candidate records are retained as non-content ownership evidence'); END;
