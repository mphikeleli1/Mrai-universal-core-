PRAGMA foreign_keys = ON;

-- Fixed-code daily aggregates only; never store user, job, phone, or provider text.
CREATE TABLE runner_gate_denials (
  day_utc TEXT NOT NULL CHECK(length(day_utc)=10 AND day_utc GLOB '????-??-??'),
  reason TEXT NOT NULL CHECK(reason IN (
    'GATE_DENIED','COST_BOUND_UNAVAILABLE','COST_BOUND_INVALID',
    'STALE_GENERATION','ALLOWANCE_EXHAUSTED','COST_CEILING_REACHED'
  )),
  event_count INTEGER NOT NULL CHECK(typeof(event_count)='integer' AND event_count > 0),
  updated_at TEXT NOT NULL,
  PRIMARY KEY(day_utc,reason)
);
CREATE INDEX idx_runner_gate_denials_day ON runner_gate_denials(day_utc);
