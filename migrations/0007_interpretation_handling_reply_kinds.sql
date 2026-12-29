PRAGMA foreign_keys = ON;

ALTER TABLE interpretation_handling RENAME TO interpretation_handling_v1;
DROP INDEX idx_interpretation_handling_owner_time;
DROP TRIGGER interpretation_handling_no_update;
DROP TRIGGER interpretation_handling_no_delete;

CREATE TABLE interpretation_handling (
  interpretation_id TEXT PRIMARY KEY REFERENCES interpretations(interpretation_id),
  owner_user_id TEXT NOT NULL REFERENCES identities(user_id),
  task_id TEXT REFERENCES core_tasks(task_id) DEFERRABLE INITIALLY DEFERRED,
  reply_kind TEXT NOT NULL CHECK(reply_kind IN (
    'recorded','waiting','clarification','model_clarification',
    'informational','unsupported','unsupported_capability','refuse',
    'coming_soon','unconfigured'
  )),
  handled_at TEXT NOT NULL
);

INSERT INTO interpretation_handling
  (interpretation_id,owner_user_id,task_id,reply_kind,handled_at)
SELECT interpretation_id,owner_user_id,task_id,reply_kind,handled_at
FROM interpretation_handling_v1;

DROP TABLE interpretation_handling_v1;

CREATE INDEX idx_interpretation_handling_owner_time
  ON interpretation_handling(owner_user_id, handled_at);
CREATE TRIGGER interpretation_handling_no_update BEFORE UPDATE ON interpretation_handling
BEGIN SELECT RAISE(ABORT,'interpretation handling is immutable'); END;
CREATE TRIGGER interpretation_handling_no_delete BEFORE DELETE ON interpretation_handling
BEGIN SELECT RAISE(ABORT,'interpretation handling is immutable'); END;
