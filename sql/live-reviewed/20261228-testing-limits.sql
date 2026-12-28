-- REVIEW DRAFT ONLY. Do not apply until Claude reviews and explicitly approves.
-- Target: isolated mrai-live-test-db only, through live-apply-reviewed-sql.yml.
-- This append-only configuration makes the internal platform ceilings bookkeeping
-- only. Cloudflare Free is the sole enforced capacity limit during live testing.
-- Cloudflare Free must be used without a payment method. The application cannot
-- inspect or prove the Cloudflare account billing configuration.
-- Cloudflare hard-limit responses (HTTP 429 / error 3036) must stop safely.
-- Existing operation_cost_bounds are intentionally unchanged.
-- Effective timestamp: 2026-12-28T00:00:00.000Z.
-- Audit hashes are SHA-256(canonical JSON {table,row}) using key-sorted JSON.

INSERT INTO platform_limits(kind,limit_cost_micro_zar,currency,effective_from)
VALUES
  ('day',1000000000000,'ZAR','2026-12-28T00:00:00.000Z'),
  ('month',1000000000000,'ZAR','2026-12-28T00:00:00.000Z');

INSERT INTO config_audit
  (audit_id,actor,table_name,before_hash,after_hash,reason,effective_at)
VALUES
  ('live-platform-limit-day-testing-20261228','mrai-live-setup','platform_limits',NULL,
   'a4bac080c89d388f41a76fae50fb1245f7de2147b6438f3b14159f2340a79809',
   'Bookkeeping ceiling only. Cloudflare Free is the sole enforced usage limit during testing.',
   '2026-12-28T00:00:00.000Z'),
  ('live-platform-limit-month-testing-20261228','mrai-live-setup','platform_limits',NULL,
   'c312b3320db00ed7fd848d46933038fccef30aeae02062ebcfa1df1fdb22546e',
   'Bookkeeping ceiling only. Cloudflare Free is the sole enforced usage limit during testing.',
   '2026-12-28T00:00:00.000Z');
