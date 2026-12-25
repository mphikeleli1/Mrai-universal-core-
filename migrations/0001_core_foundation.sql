-- Clean universal Core foundation for a new, empty D1 database.
-- This migration is the immutable starting schema for the independent mrAI Core.
PRAGMA foreign_keys = ON;

CREATE TABLE identities (
  user_id TEXT PRIMARY KEY,
  lookup_hash TEXT NOT NULL UNIQUE,
  lookup_key_id TEXT NOT NULL,
  status TEXT NOT NULL CHECK(status IN ('active','suspended','closed')),
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  version INTEGER NOT NULL DEFAULT 1 CHECK(version > 0)
);

CREATE TABLE core_tasks (
  task_id TEXT PRIMARY KEY,
  status TEXT NOT NULL,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  version INTEGER NOT NULL DEFAULT 1 CHECK(version > 0),
  owner_user_id TEXT REFERENCES identities(user_id),
  plan_hash TEXT,
  lifecycle_status TEXT NOT NULL CHECK(lifecycle_status IN (
    'RECEIVED','CLARIFYING','READY_FOR_REVIEW','AWAITING_APPROVAL','APPROVED',
    'EXECUTING','PAUSED','OUTCOME_UNKNOWN','FAILED_RETRYABLE','NEEDS_HUMAN',
    'COMPLETED','REJECTED','FAILED_FINAL','CANCELLED','EXPIRED'
  )),
  last_transition_id TEXT,
  head_hash TEXT
);

CREATE TABLE core_task_events (
  event_id TEXT PRIMARY KEY,
  task_id TEXT NOT NULL REFERENCES core_tasks(task_id),
  event_type TEXT NOT NULL,
  occurred_at TEXT NOT NULL,
  payload_json TEXT NOT NULL DEFAULT '{}',
  integrity_hash TEXT,
  sequence_no INTEGER,
  actor TEXT,
  previous_hash TEXT,
  transition_id TEXT
);
CREATE INDEX idx_core_task_events_task_time ON core_task_events(task_id,occurred_at);
CREATE UNIQUE INDEX idx_core_task_events_transition ON core_task_events(transition_id) WHERE transition_id IS NOT NULL;
CREATE UNIQUE INDEX idx_core_task_events_task_sequence ON core_task_events(task_id,sequence_no) WHERE sequence_no IS NOT NULL;

CREATE TABLE allowed_transitions (
  from_state TEXT NOT NULL,
  to_state TEXT NOT NULL,
  PRIMARY KEY(from_state,to_state)
);
INSERT INTO allowed_transitions(from_state,to_state) VALUES
('RECEIVED','CLARIFYING'),('RECEIVED','READY_FOR_REVIEW'),('RECEIVED','CANCELLED'),
('CLARIFYING','CLARIFYING'),('CLARIFYING','READY_FOR_REVIEW'),('CLARIFYING','PAUSED'),('CLARIFYING','CANCELLED'),('CLARIFYING','EXPIRED'),
('READY_FOR_REVIEW','AWAITING_APPROVAL'),('READY_FOR_REVIEW','CLARIFYING'),('READY_FOR_REVIEW','PAUSED'),('READY_FOR_REVIEW','CANCELLED'),('READY_FOR_REVIEW','EXPIRED'),
('AWAITING_APPROVAL','APPROVED'),('AWAITING_APPROVAL','REJECTED'),('AWAITING_APPROVAL','READY_FOR_REVIEW'),('AWAITING_APPROVAL','PAUSED'),('AWAITING_APPROVAL','CANCELLED'),('AWAITING_APPROVAL','EXPIRED'),
('APPROVED','EXECUTING'),('APPROVED','READY_FOR_REVIEW'),('APPROVED','PAUSED'),('APPROVED','CANCELLED'),('APPROVED','EXPIRED'),
('EXECUTING','COMPLETED'),('EXECUTING','OUTCOME_UNKNOWN'),('EXECUTING','FAILED_RETRYABLE'),('EXECUTING','FAILED_FINAL'),('EXECUTING','NEEDS_HUMAN'),
('PAUSED','CLARIFYING'),('PAUSED','READY_FOR_REVIEW'),('PAUSED','CANCELLED'),('PAUSED','EXPIRED'),
('OUTCOME_UNKNOWN','COMPLETED'),('OUTCOME_UNKNOWN','FAILED_RETRYABLE'),('OUTCOME_UNKNOWN','FAILED_FINAL'),('OUTCOME_UNKNOWN','NEEDS_HUMAN'),
('FAILED_RETRYABLE','EXECUTING'),('FAILED_RETRYABLE','NEEDS_HUMAN'),('FAILED_RETRYABLE','FAILED_FINAL'),('FAILED_RETRYABLE','CANCELLED'),
('NEEDS_HUMAN','COMPLETED'),('NEEDS_HUMAN','FAILED_RETRYABLE'),('NEEDS_HUMAN','FAILED_FINAL'),('NEEDS_HUMAN','CANCELLED');

CREATE TABLE protected_payloads (
  payload_id TEXT PRIMARY KEY,
  owner_user_id TEXT NOT NULL REFERENCES identities(user_id),
  purpose TEXT NOT NULL,
  key_id TEXT NOT NULL,
  algorithm TEXT NOT NULL CHECK(algorithm='AES-256-GCM'),
  nonce_b64 TEXT NOT NULL,
  ciphertext_b64 TEXT NOT NULL,
  auth_tag_b64 TEXT NOT NULL,
  created_at TEXT NOT NULL,
  expires_at TEXT
);
CREATE INDEX idx_protected_payloads_owner_purpose ON protected_payloads(owner_user_id,purpose);

CREATE TABLE approvals (
  approval_id TEXT PRIMARY KEY,
  task_id TEXT NOT NULL REFERENCES core_tasks(task_id),
  owner_user_id TEXT NOT NULL REFERENCES identities(user_id),
  plan_hash TEXT NOT NULL,
  request_nonce TEXT NOT NULL UNIQUE,
  presented_summary_hash TEXT NOT NULL,
  status TEXT NOT NULL CHECK(status IN ('pending','approved','rejected','superseded','expired')),
  created_at TEXT NOT NULL,
  expires_at TEXT NOT NULL,
  decided_at TEXT,
  transition_id TEXT
);
CREATE UNIQUE INDEX idx_one_pending_approval_per_task ON approvals(task_id) WHERE status='pending';

CREATE TABLE idempotency_records (
  idempotency_key TEXT PRIMARY KEY,
  owner_user_id TEXT NOT NULL REFERENCES identities(user_id),
  operation TEXT NOT NULL,
  request_hash TEXT NOT NULL,
  status TEXT NOT NULL CHECK(status IN ('leased','completed','failed')),
  lease_token TEXT NOT NULL,
  lease_expires_at TEXT NOT NULL,
  response_payload_id TEXT REFERENCES protected_payloads(payload_id),
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);
CREATE INDEX idx_idempotency_owner_operation ON idempotency_records(owner_user_id,operation);

CREATE TABLE assurance_grants (
  grant_id TEXT PRIMARY KEY,
  owner_user_id TEXT NOT NULL REFERENCES identities(user_id),
  assurance_level TEXT NOT NULL CHECK(assurance_level IN ('vault_unlocked','high_risk_confirmed')),
  purpose TEXT NOT NULL,
  issued_at TEXT NOT NULL,
  expires_at TEXT NOT NULL,
  revoked_at TEXT
);

CREATE TABLE reconciliation_records (
  reconciliation_id TEXT PRIMARY KEY,
  task_id TEXT NOT NULL REFERENCES core_tasks(task_id),
  outcome TEXT NOT NULL CHECK(outcome IN ('NOT_OCCURRED','OCCURRED','UNKNOWN')),
  evidence_payload_id TEXT REFERENCES protected_payloads(payload_id),
  reconciled_by TEXT NOT NULL,
  reconciled_at TEXT NOT NULL
);

CREATE TRIGGER core_task_events_no_update BEFORE UPDATE ON core_task_events
BEGIN SELECT RAISE(ABORT,'task events are immutable'); END;
CREATE TRIGGER core_task_events_no_delete BEFORE DELETE ON core_task_events
BEGIN SELECT RAISE(ABORT,'task events are immutable'); END;
CREATE TRIGGER protected_payloads_no_update BEFORE UPDATE ON protected_payloads
BEGIN SELECT RAISE(ABORT,'protected payloads are immutable'); END;
CREATE TRIGGER protected_payloads_no_delete BEFORE DELETE ON protected_payloads
BEGIN SELECT RAISE(ABORT,'protected payloads are immutable'); END;
CREATE TRIGGER reconciliation_records_no_update BEFORE UPDATE ON reconciliation_records
BEGIN SELECT RAISE(ABORT,'reconciliation records are immutable'); END;
CREATE TRIGGER reconciliation_records_no_delete BEFORE DELETE ON reconciliation_records
BEGIN SELECT RAISE(ABORT,'reconciliation records are immutable'); END;
