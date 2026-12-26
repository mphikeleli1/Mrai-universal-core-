PRAGMA foreign_keys = ON;

-- Permanent, deny-by-default interpretation usage metering. All monetary values
-- are integer micro-ZAR; usage is integer milli-units.
CREATE TABLE usage_policies (
  policy_id TEXT PRIMARY KEY,
  code TEXT NOT NULL UNIQUE
);
CREATE TABLE usage_policy_versions (
  policy_version_id TEXT PRIMARY KEY,
  policy_id TEXT NOT NULL REFERENCES usage_policies(policy_id),
  effective_from TEXT NOT NULL,
  included_milli INTEGER NOT NULL CHECK(typeof(included_milli)='integer' AND included_milli >= 0),
  period_utc_offset_minutes INTEGER NOT NULL CHECK(typeof(period_utc_offset_minutes)='integer' AND period_utc_offset_minutes BETWEEN -720 AND 840),
  created_at TEXT NOT NULL,
  UNIQUE(policy_id,effective_from)
);
CREATE TABLE usage_policy_warnings (
  policy_version_id TEXT NOT NULL REFERENCES usage_policy_versions(policy_version_id),
  threshold_pct INTEGER NOT NULL CHECK(typeof(threshold_pct)='integer' AND threshold_pct BETWEEN 1 AND 100),
  PRIMARY KEY(policy_version_id,threshold_pct)
);
CREATE TABLE operation_weights (
  op_type TEXT NOT NULL,
  weight_milli INTEGER NOT NULL CHECK(typeof(weight_milli)='integer' AND weight_milli >= 0),
  effective_from TEXT NOT NULL,
  PRIMARY KEY(op_type,effective_from)
);
CREATE TABLE operation_cost_bounds (
  op_type TEXT NOT NULL,
  model_role TEXT NOT NULL CHECK(model_role IN ('primary','primary_retry','fallback')),
  max_input_tokens INTEGER NOT NULL CHECK(typeof(max_input_tokens)='integer' AND max_input_tokens >= 0),
  max_output_tokens INTEGER NOT NULL CHECK(typeof(max_output_tokens)='integer' AND max_output_tokens >= 0),
  input_price_micro_zar_per_mtok INTEGER NOT NULL CHECK(typeof(input_price_micro_zar_per_mtok)='integer' AND input_price_micro_zar_per_mtok >= 0),
  output_price_micro_zar_per_mtok INTEGER NOT NULL CHECK(typeof(output_price_micro_zar_per_mtok)='integer' AND output_price_micro_zar_per_mtok >= 0),
  worst_case_cost_micro_zar INTEGER NOT NULL CHECK(typeof(worst_case_cost_micro_zar)='integer' AND worst_case_cost_micro_zar >= 0),
  currency TEXT NOT NULL CHECK(currency='ZAR'),
  effective_from TEXT NOT NULL,
  PRIMARY KEY(op_type,model_role,effective_from),
  CHECK(worst_case_cost_micro_zar >=
    ((max_input_tokens*input_price_micro_zar_per_mtok +
      max_output_tokens*output_price_micro_zar_per_mtok + 999999)/1000000))
);
CREATE TABLE platform_limits (
  kind TEXT NOT NULL CHECK(kind IN ('day','month')),
  limit_cost_micro_zar INTEGER NOT NULL CHECK(typeof(limit_cost_micro_zar)='integer' AND limit_cost_micro_zar >= 0),
  currency TEXT NOT NULL CHECK(currency='ZAR'),
  effective_from TEXT NOT NULL,
  PRIMARY KEY(kind,effective_from)
);
CREATE TABLE config_audit (
  audit_id TEXT PRIMARY KEY,
  actor TEXT NOT NULL,
  table_name TEXT NOT NULL,
  before_hash TEXT,
  after_hash TEXT NOT NULL CHECK(length(after_hash)=64 AND after_hash NOT GLOB '*[^0-9a-f]*'),
  reason TEXT NOT NULL,
  effective_at TEXT NOT NULL
);

CREATE TABLE usage_periods (
  period_id TEXT PRIMARY KEY,
  user_id TEXT NOT NULL REFERENCES identities(user_id),
  period_start TEXT NOT NULL,
  period_end TEXT NOT NULL,
  policy_version_id TEXT NOT NULL REFERENCES usage_policy_versions(policy_version_id),
  included_milli INTEGER NOT NULL CHECK(typeof(included_milli)='integer' AND included_milli >= 0),
  used_milli INTEGER NOT NULL DEFAULT 0 CHECK(typeof(used_milli)='integer' AND used_milli >= 0),
  reserved_milli INTEGER NOT NULL DEFAULT 0 CHECK(typeof(reserved_milli)='integer' AND reserved_milli >= 0),
  UNIQUE(user_id,period_start),
  CHECK(used_milli + reserved_milli <= included_milli)
);
CREATE TABLE usage_reservations (
  reservation_id TEXT PRIMARY KEY,
  user_id TEXT NOT NULL REFERENCES identities(user_id),
  job_id TEXT NOT NULL REFERENCES interpretation_jobs(job_id),
  generation INTEGER NOT NULL CHECK(typeof(generation)='integer' AND generation >= 0),
  period_id TEXT NOT NULL REFERENCES usage_periods(period_id),
  op_type TEXT NOT NULL,
  idempotency_key TEXT NOT NULL UNIQUE
    CHECK(idempotency_key = 'interp:' || job_id || ':' || generation),
  weight_version TEXT NOT NULL,
  weight_milli INTEGER NOT NULL CHECK(typeof(weight_milli)='integer' AND weight_milli >= 0),
  est_primary_micro_zar INTEGER NOT NULL CHECK(typeof(est_primary_micro_zar)='integer' AND est_primary_micro_zar >= 0),
  est_retry_micro_zar INTEGER NOT NULL CHECK(typeof(est_retry_micro_zar)='integer' AND est_retry_micro_zar >= 0),
  est_fallback_micro_zar INTEGER NOT NULL CHECK(typeof(est_fallback_micro_zar)='integer' AND est_fallback_micro_zar >= 0),
  est_cost_micro_zar INTEGER NOT NULL CHECK(typeof(est_cost_micro_zar)='integer' AND est_cost_micro_zar =
    est_primary_micro_zar + est_retry_micro_zar + est_fallback_micro_zar),
  status TEXT NOT NULL CHECK(status IN
    ('HELD','COMMITTED','RELEASED','EXPIRED','UNCERTAIN','UNCERTAIN_SETTLED')),
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  UNIQUE(job_id,generation)
);
CREATE INDEX idx_usage_reservations_status_created ON usage_reservations(status,created_at);
CREATE INDEX idx_usage_reservations_user ON usage_reservations(user_id,created_at);
CREATE TABLE usage_reservation_allocations (
  allocation_id TEXT PRIMARY KEY,
  reservation_id TEXT NOT NULL REFERENCES usage_reservations(reservation_id),
  period_id TEXT NOT NULL REFERENCES usage_periods(period_id),
  units_milli INTEGER NOT NULL CHECK(typeof(units_milli)='integer' AND units_milli >= 0),
  status TEXT NOT NULL CHECK(status IN ('HELD','COMMITTED','RELEASED')),
  UNIQUE(reservation_id,period_id)
);
CREATE TABLE platform_cost_windows (
  kind TEXT NOT NULL CHECK(kind IN ('day','month')),
  window_start TEXT NOT NULL,
  reserved_cost_micro_zar INTEGER NOT NULL DEFAULT 0 CHECK(typeof(reserved_cost_micro_zar)='integer' AND reserved_cost_micro_zar >= 0),
  actual_cost_micro_zar INTEGER NOT NULL DEFAULT 0 CHECK(typeof(actual_cost_micro_zar)='integer' AND actual_cost_micro_zar >= 0),
  PRIMARY KEY(kind,window_start)
);
CREATE TABLE usage_cost_reconciliations (
  reservation_id TEXT NOT NULL UNIQUE REFERENCES usage_reservations(reservation_id),
  reconciled_actual_micro_zar INTEGER NOT NULL CHECK(typeof(reconciled_actual_micro_zar)='integer' AND reconciled_actual_micro_zar >= 0),
  evidence_note TEXT NOT NULL,
  actor TEXT NOT NULL,
  created_at TEXT NOT NULL
);
CREATE TABLE usage_ledger (
  entry_id TEXT PRIMARY KEY,
  reservation_id TEXT NOT NULL REFERENCES usage_reservations(reservation_id),
  generation INTEGER NOT NULL CHECK(typeof(generation)='integer' AND generation >= 0),
  user_id TEXT NOT NULL REFERENCES identities(user_id),
  period_id TEXT NOT NULL REFERENCES usage_periods(period_id),
  kind TEXT NOT NULL CHECK(kind IN
    ('RESERVE','COMMIT','RELEASE','HOLD_UNCERTAIN','COST_SETTLED_UPPER_BOUND','COST_RECONCILED')),
  units_milli INTEGER NOT NULL CHECK(typeof(units_milli)='integer' AND units_milli >= 0),
  op_type TEXT NOT NULL,
  cost_micro_zar INTEGER NOT NULL CHECK(typeof(cost_micro_zar)='integer' AND cost_micro_zar >= 0),
  idempotency_key TEXT NOT NULL UNIQUE,
  created_at TEXT NOT NULL
);
CREATE INDEX idx_usage_ledger_retention ON usage_ledger(created_at);
CREATE TABLE usage_warnings_sent (
  period_id TEXT NOT NULL REFERENCES usage_periods(period_id),
  threshold_pct INTEGER NOT NULL CHECK(typeof(threshold_pct)='integer' AND threshold_pct BETWEEN 1 AND 100),
  created_at TEXT NOT NULL,
  UNIQUE(period_id,threshold_pct)
);
CREATE TABLE usage_abort (x INTEGER CHECK(x=0));

-- Configuration is append-only. New values require a new effective version.
CREATE TRIGGER usage_policies_no_update BEFORE UPDATE ON usage_policies BEGIN SELECT RAISE(ABORT,'usage configuration is immutable'); END;
CREATE TRIGGER usage_policies_no_delete BEFORE DELETE ON usage_policies BEGIN SELECT RAISE(ABORT,'usage configuration is immutable'); END;
CREATE TRIGGER usage_policy_versions_no_update BEFORE UPDATE ON usage_policy_versions BEGIN SELECT RAISE(ABORT,'usage configuration is immutable'); END;
CREATE TRIGGER usage_policy_versions_no_delete BEFORE DELETE ON usage_policy_versions BEGIN SELECT RAISE(ABORT,'usage configuration is immutable'); END;
CREATE TRIGGER usage_policy_warnings_no_update BEFORE UPDATE ON usage_policy_warnings BEGIN SELECT RAISE(ABORT,'usage configuration is immutable'); END;
CREATE TRIGGER usage_policy_warnings_no_delete BEFORE DELETE ON usage_policy_warnings BEGIN SELECT RAISE(ABORT,'usage configuration is immutable'); END;
CREATE TRIGGER operation_weights_no_update BEFORE UPDATE ON operation_weights BEGIN SELECT RAISE(ABORT,'usage configuration is immutable'); END;
CREATE TRIGGER operation_weights_no_delete BEFORE DELETE ON operation_weights BEGIN SELECT RAISE(ABORT,'usage configuration is immutable'); END;
CREATE TRIGGER operation_cost_bounds_no_update BEFORE UPDATE ON operation_cost_bounds BEGIN SELECT RAISE(ABORT,'usage configuration is immutable'); END;
CREATE TRIGGER operation_cost_bounds_no_delete BEFORE DELETE ON operation_cost_bounds BEGIN SELECT RAISE(ABORT,'usage configuration is immutable'); END;
CREATE TRIGGER platform_limits_no_update BEFORE UPDATE ON platform_limits BEGIN SELECT RAISE(ABORT,'usage configuration is immutable'); END;
CREATE TRIGGER platform_limits_no_delete BEFORE DELETE ON platform_limits BEGIN SELECT RAISE(ABORT,'usage configuration is immutable'); END;
CREATE TRIGGER config_audit_no_update BEFORE UPDATE ON config_audit BEGIN SELECT RAISE(ABORT,'configuration audit is append-only'); END;
CREATE TRIGGER config_audit_no_delete BEFORE DELETE ON config_audit BEGIN SELECT RAISE(ABORT,'configuration audit is append-only'); END;
CREATE TRIGGER usage_cost_reconciliations_no_update BEFORE UPDATE ON usage_cost_reconciliations BEGIN SELECT RAISE(ABORT,'cost reconciliation is append-only'); END;
CREATE TRIGGER usage_cost_reconciliation_within_reservation BEFORE INSERT ON usage_cost_reconciliations
WHEN NEW.reconciled_actual_micro_zar > (SELECT est_cost_micro_zar FROM usage_reservations WHERE reservation_id=NEW.reservation_id)
BEGIN SELECT RAISE(ABORT,'reconciled cost exceeds reserved upper bound'); END;
CREATE TRIGGER usage_cost_reconciliations_no_delete BEFORE DELETE ON usage_cost_reconciliations BEGIN SELECT RAISE(ABORT,'cost reconciliation is append-only'); END;
CREATE TRIGGER usage_ledger_no_update BEFORE UPDATE ON usage_ledger BEGIN SELECT RAISE(ABORT,'usage ledger is append-only'); END;
CREATE TRIGGER usage_ledger_retention_delete BEFORE DELETE ON usage_ledger
WHEN julianday(OLD.created_at) > julianday('now','-13 months')
BEGIN SELECT RAISE(ABORT,'usage ledger retention floor is 13 months'); END;

INSERT INTO usage_policies(policy_id,code) VALUES('fair-use','FAIR_USE');
INSERT INTO usage_policy_versions(policy_version_id,policy_id,effective_from,included_milli,period_utc_offset_minutes,created_at)
VALUES('fair-use-v1','fair-use','2026-12-26T00:00:00.000Z',150000,120,'2026-12-26T00:00:00.000Z');
INSERT INTO usage_policy_warnings(policy_version_id,threshold_pct) VALUES
('fair-use-v1',80),('fair-use-v1',100);
INSERT INTO operation_weights(op_type,weight_milli,effective_from) VALUES
('interpretation_text',1000,'2026-12-26T00:00:00.000Z'),
('local_result',0,'2026-12-26T00:00:00.000Z');
INSERT INTO config_audit(audit_id,actor,table_name,before_hash,after_hash,reason,effective_at) VALUES
('migration-policy','migration','usage_policies',NULL,'7113fc670628704c9c12b3e1188c6bc995cbcd41cec611f40c71efb28da961c2','Seed initial fair-use policy; migration baseline.','2026-12-26T00:00:00.000Z'),
('migration-policy-version','migration','usage_policy_versions',NULL,'251fd72fa0ff55cac1a6b5f385823828292a5bfa2ac07d7c19224f40c3ab183b','Seed 150 interpretations/month; UTC period offset +120 minutes (SAST).','2026-12-26T00:00:00.000Z'),
('migration-warning-80','migration','usage_policy_warnings',NULL,'101968a509eaee79c30ff575a14477224e52a32fcd5d763a62b8fc7ee6fe62e4','Seed 80 percent warning threshold.','2026-12-26T00:00:00.000Z'),
('migration-warning-100','migration','usage_policy_warnings',NULL,'c7f993921eec4daa914140b074a9f958014f0cb3886e5e07b0b64edde8e61d4f','Seed 100 percent warning threshold.','2026-12-26T00:00:00.000Z'),
('migration-weight-text','migration','operation_weights',NULL,'6a16c90e007e6c9befd5098a9dabee0ed36ce9183d3e4f9147c59ffaff67d307','Seed interpretation_text weight 1000 milli-units.','2026-12-26T00:00:00.000Z'),
('migration-weight-local','migration','operation_weights',NULL,'ee3ffb7de40bf9411f0264be9968018b1c8bfac4e60612680aa82d9567f73dec','Seed local_result weight zero milli-units.','2026-12-26T00:00:00.000Z');
