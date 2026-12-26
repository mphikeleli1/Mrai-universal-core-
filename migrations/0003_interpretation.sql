PRAGMA foreign_keys = ON;

CREATE TABLE interpretation_jobs (
  job_id TEXT PRIMARY KEY,
  inbound_event_id TEXT NOT NULL UNIQUE REFERENCES inbound_events(event_id),
  owner_user_id TEXT NOT NULL REFERENCES identities(user_id),
  status TEXT NOT NULL CHECK(status IN ('PENDING','RUNNING','DONE','FAILED_FINAL')),
  lease_expires_at TEXT,
  fencing_token TEXT,
  attempt_count INTEGER NOT NULL DEFAULT 0 CHECK(attempt_count >= 0),
  generation INTEGER NOT NULL DEFAULT 0 CHECK(generation >= 0),
  current_reservation_id TEXT,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  version INTEGER NOT NULL DEFAULT 1 CHECK(version > 0),
  CHECK((status = 'RUNNING' AND lease_expires_at IS NOT NULL AND fencing_token IS NOT NULL)
     OR (status <> 'RUNNING' AND lease_expires_at IS NULL AND fencing_token IS NULL))
);
CREATE INDEX idx_interpretation_jobs_status_created
  ON interpretation_jobs(status, created_at);
CREATE INDEX idx_interpretation_jobs_lease
  ON interpretation_jobs(status, lease_expires_at);

CREATE TABLE interpretation_attempts (
  attempt_id TEXT PRIMARY KEY,
  job_id TEXT NOT NULL REFERENCES interpretation_jobs(job_id),
  attempt_number INTEGER NOT NULL CHECK(attempt_number > 0),
  fencing_token TEXT NOT NULL,
  model_role TEXT NOT NULL CHECK(model_role IN ('primary','primary_retry','fallback','none')),
  model_id TEXT NOT NULL,
  prompt_version TEXT NOT NULL,
  prompt_sha256 TEXT NOT NULL,
  outcome TEXT NOT NULL CHECK(outcome IN ('valid','invalid','timeout','transport','provider_5xx','provider_4xx','empty','local')),
  reason_code TEXT,
  attempted_at TEXT NOT NULL,
  UNIQUE(job_id, attempt_number)
);
CREATE INDEX idx_interpretation_attempts_job ON interpretation_attempts(job_id, attempt_number);
CREATE INDEX idx_interpretation_attempts_owner_day ON interpretation_attempts(attempted_at, model_role);

CREATE TABLE interpretations (
  interpretation_id TEXT PRIMARY KEY,
  job_id TEXT NOT NULL UNIQUE REFERENCES interpretation_jobs(job_id),
  owner_user_id TEXT NOT NULL REFERENCES identities(user_id),
  result_payload_id TEXT NOT NULL UNIQUE REFERENCES protected_payloads(payload_id),
  schema_version INTEGER NOT NULL CHECK(schema_version = 1),
  kind TEXT NOT NULL CHECK(kind IN ('propose','clarify','informational','unsupported','refuse')),
  confidence TEXT NOT NULL CHECK(confidence IN ('low','medium','high')),
  created_at TEXT NOT NULL
);

CREATE TRIGGER interpretation_attempts_no_update BEFORE UPDATE ON interpretation_attempts
BEGIN SELECT RAISE(ABORT,'interpretation attempts are append-only'); END;
CREATE TRIGGER interpretation_attempts_no_delete BEFORE DELETE ON interpretation_attempts
BEGIN SELECT RAISE(ABORT,'interpretation attempts are append-only'); END;
CREATE TRIGGER interpretations_no_update BEFORE UPDATE ON interpretations
BEGIN SELECT RAISE(ABORT,'interpretations are immutable'); END;
CREATE TRIGGER interpretations_no_delete BEFORE DELETE ON interpretations
BEGIN SELECT RAISE(ABORT,'interpretations are immutable'); END;
