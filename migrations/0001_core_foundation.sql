-- Minimal universal task/event foundation. No destination-specific tables.
PRAGMA foreign_keys = ON;

CREATE TABLE IF NOT EXISTS core_tasks (
  task_id TEXT PRIMARY KEY,
  status TEXT NOT NULL CHECK (status IN ('received', 'clarifying', 'proposed', 'approved', 'executing', 'completed', 'failed', 'cancelled')),
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  version INTEGER NOT NULL DEFAULT 1 CHECK (version > 0)
);

CREATE TABLE IF NOT EXISTS core_task_events (
  event_id TEXT PRIMARY KEY,
  task_id TEXT NOT NULL REFERENCES core_tasks(task_id),
  event_type TEXT NOT NULL,
  occurred_at TEXT NOT NULL,
  payload_json TEXT NOT NULL DEFAULT '{}',
  integrity_hash TEXT
);

CREATE INDEX IF NOT EXISTS idx_core_task_events_task_time
  ON core_task_events(task_id, occurred_at);
