PRAGMA foreign_keys = ON;

CREATE TABLE interpretation_handling (
  interpretation_id TEXT PRIMARY KEY REFERENCES interpretations(interpretation_id),
  owner_user_id TEXT NOT NULL REFERENCES identities(user_id),
  task_id TEXT REFERENCES core_tasks(task_id) DEFERRABLE INITIALLY DEFERRED,
  reply_kind TEXT NOT NULL CHECK(reply_kind IN (
    'recorded','waiting','clarification','model_clarification',
    'informational','unsupported','unsupported_capability','refuse'
  )),
  handled_at TEXT NOT NULL
);
CREATE INDEX idx_interpretation_handling_owner_time
  ON interpretation_handling(owner_user_id, handled_at);

CREATE UNIQUE INDEX idx_one_open_clarifying_task_per_owner
  ON core_tasks(owner_user_id) WHERE lifecycle_status='CLARIFYING';

CREATE TABLE intake_abort (x INTEGER CHECK(x=0));

CREATE TRIGGER interpretation_handling_no_update BEFORE UPDATE ON interpretation_handling
BEGIN SELECT RAISE(ABORT,'interpretation handling is immutable'); END;
CREATE TRIGGER interpretation_handling_no_delete BEFORE DELETE ON interpretation_handling
BEGIN SELECT RAISE(ABORT,'interpretation handling is immutable'); END;
