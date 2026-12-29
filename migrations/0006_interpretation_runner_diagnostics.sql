PRAGMA foreign_keys = ON;

-- Privacy-safe daily aggregates. No job, user, phone, message, or provider identifiers.
CREATE TABLE IF NOT EXISTS interpretation_runner_daily (
  day_utc TEXT NOT NULL CHECK(length(day_utc)=10 AND day_utc GLOB '????-??-??'),
  event_code TEXT NOT NULL CHECK(event_code IN (
    'RUN_INVOKED','RUN_DISABLED','NO_PENDING_JOB','JOB_SELECTED',
    'GATE_DENIED','CLAIM_LOST','JOB_CLAIMED'
  )),
  event_count INTEGER NOT NULL CHECK(typeof(event_count)='integer' AND event_count > 0),
  updated_at TEXT NOT NULL,
  PRIMARY KEY(day_utc,event_code)
);
CREATE INDEX IF NOT EXISTS idx_interpretation_runner_daily_day
  ON interpretation_runner_daily(day_utc);
