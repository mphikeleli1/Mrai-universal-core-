-- Additive Batch A foundation. Migration 0001 is immutable.
ALTER TABLE core_tasks ADD COLUMN owner_user_id TEXT;
ALTER TABLE core_tasks ADD COLUMN plan_hash TEXT;
ALTER TABLE core_tasks ADD COLUMN lifecycle_status TEXT NOT NULL DEFAULT 'RECEIVED' CHECK(lifecycle_status IN ('RECEIVED','CLARIFYING','READY_FOR_REVIEW','AWAITING_APPROVAL','APPROVED','EXECUTING','PAUSED','OUTCOME_UNKNOWN','FAILED_RETRYABLE','NEEDS_HUMAN','COMPLETED','REJECTED','FAILED_FINAL','CANCELLED','EXPIRED'));
ALTER TABLE core_tasks ADD COLUMN transition_event_id TEXT;
ALTER TABLE core_tasks ADD COLUMN transition_type TEXT;
ALTER TABLE core_tasks ADD COLUMN transition_actor TEXT;
ALTER TABLE core_tasks ADD COLUMN transition_payload_json TEXT;
ALTER TABLE core_tasks ADD COLUMN transition_integrity_hash TEXT;
ALTER TABLE core_tasks ADD COLUMN approval_id TEXT;
ALTER TABLE core_task_events ADD COLUMN sequence_no INTEGER;
ALTER TABLE core_task_events ADD COLUMN actor TEXT;
ALTER TABLE core_task_events ADD COLUMN previous_hash TEXT;
CREATE UNIQUE INDEX idx_core_task_events_task_sequence ON core_task_events(task_id,sequence_no);
CREATE TABLE identities(user_id TEXT PRIMARY KEY,lookup_hash TEXT NOT NULL UNIQUE,lookup_key_id TEXT NOT NULL,status TEXT NOT NULL CHECK(status IN ('active','suspended','closed')),created_at TEXT NOT NULL,updated_at TEXT NOT NULL,version INTEGER NOT NULL DEFAULT 1 CHECK(version>0));
CREATE TABLE protected_payloads(payload_id TEXT PRIMARY KEY,owner_user_id TEXT NOT NULL REFERENCES identities(user_id),purpose TEXT NOT NULL,key_id TEXT NOT NULL,algorithm TEXT NOT NULL CHECK(algorithm='AES-256-GCM'),nonce_b64 TEXT NOT NULL,ciphertext_b64 TEXT NOT NULL,auth_tag_b64 TEXT NOT NULL,created_at TEXT NOT NULL,expires_at TEXT);
CREATE INDEX idx_protected_payloads_owner_purpose ON protected_payloads(owner_user_id,purpose);
CREATE TABLE approvals(approval_id TEXT PRIMARY KEY,task_id TEXT NOT NULL REFERENCES core_tasks(task_id),owner_user_id TEXT NOT NULL REFERENCES identities(user_id),plan_hash TEXT NOT NULL,request_nonce TEXT NOT NULL UNIQUE,presented_summary_hash TEXT NOT NULL,status TEXT NOT NULL CHECK(status IN ('pending','approved','rejected','superseded','expired')),created_at TEXT NOT NULL,expires_at TEXT NOT NULL,decided_at TEXT);
CREATE UNIQUE INDEX idx_one_pending_approval_per_task ON approvals(task_id) WHERE status='pending';
CREATE TABLE idempotency_records(idempotency_key TEXT PRIMARY KEY,owner_user_id TEXT NOT NULL REFERENCES identities(user_id),operation TEXT NOT NULL,request_hash TEXT NOT NULL,status TEXT NOT NULL CHECK(status IN ('leased','completed','failed')),lease_token TEXT NOT NULL,lease_expires_at TEXT NOT NULL,response_payload_id TEXT REFERENCES protected_payloads(payload_id),created_at TEXT NOT NULL,updated_at TEXT NOT NULL);
CREATE INDEX idx_idempotency_owner_operation ON idempotency_records(owner_user_id,operation);
CREATE TABLE assurance_grants(grant_id TEXT PRIMARY KEY,owner_user_id TEXT NOT NULL REFERENCES identities(user_id),assurance_level TEXT NOT NULL CHECK(assurance_level IN ('vault_unlocked','high_risk_confirmed')),purpose TEXT NOT NULL,issued_at TEXT NOT NULL,expires_at TEXT NOT NULL,revoked_at TEXT);
CREATE TABLE reconciliation_records(reconciliation_id TEXT PRIMARY KEY,task_id TEXT NOT NULL REFERENCES core_tasks(task_id),outcome TEXT NOT NULL CHECK(outcome IN ('NOT_OCCURRED','OCCURRED','UNKNOWN')),evidence_payload_id TEXT REFERENCES protected_payloads(payload_id),reconciled_by TEXT NOT NULL,reconciled_at TEXT NOT NULL);
CREATE TRIGGER core_task_version_guard BEFORE UPDATE OF version ON core_tasks WHEN NEW.version<>OLD.version BEGIN
 SELECT CASE WHEN NEW.version<>OLD.version+1 THEN RAISE(ABORT,'task version must increase by exactly one') END;
 SELECT CASE WHEN NEW.lifecycle_status=OLD.lifecycle_status THEN RAISE(ABORT,'task lifecycle status must change with version') END;
END;
CREATE TRIGGER core_task_transition_event AFTER UPDATE OF version ON core_tasks WHEN NEW.version=OLD.version+1 BEGIN
 SELECT CASE WHEN NEW.transition_event_id IS NULL OR NEW.transition_type IS NULL OR NEW.transition_actor IS NULL OR NEW.transition_payload_json IS NULL OR NEW.transition_integrity_hash IS NULL THEN RAISE(ABORT,'transition event metadata required') END;
 INSERT INTO core_task_events(event_id,task_id,event_type,occurred_at,payload_json,integrity_hash,sequence_no,actor,previous_hash)
 VALUES(NEW.transition_event_id,NEW.task_id,NEW.transition_type,NEW.updated_at,NEW.transition_payload_json,NEW.transition_integrity_hash,NEW.version,NEW.transition_actor,(SELECT integrity_hash FROM core_task_events WHERE task_id=NEW.task_id ORDER BY sequence_no DESC LIMIT 1));
END;