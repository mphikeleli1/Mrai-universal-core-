-- EXAMPLE ONLY. These are deliberately fake placeholder prices and ceilings.
-- Do not execute for production. Replace every value using reviewed Cloudflare
-- model pricing, a documented USD/ZAR FX rate and the applicable effective date.
-- The publisher must calculate a canonical SHA-256 row hash for each inserted
-- configuration row and insert the matching config_audit record in the same
-- reviewed transaction. The zero hashes below are placeholders, not valid audit.
BEGIN;

INSERT INTO operation_cost_bounds
  (op_type,model_role,max_input_tokens,max_output_tokens,
   input_price_micro_zar_per_mtok,output_price_micro_zar_per_mtok,
   worst_case_cost_micro_zar,currency,effective_from)
VALUES
  ('interpretation_text','primary',21008,400,1,1,1,'ZAR','2027-01-01T00:00:00.000Z'),
  ('interpretation_text','primary_retry',21008,400,1,1,1,'ZAR','2027-01-01T00:00:00.000Z'),
  ('interpretation_text','fallback',21008,400,1,1,1,'ZAR','2027-01-01T00:00:00.000Z');

INSERT INTO platform_limits(kind,limit_cost_micro_zar,currency,effective_from)
VALUES
  ('day',1000000,'ZAR','2027-01-01T00:00:00.000Z'),
  ('month',5000000,'ZAR','2027-01-01T00:00:00.000Z');

-- Add one config_audit row per configuration row above, using the exact SHA-256
-- of canonical JSON {table,row}; never copy these placeholder hashes.
-- INSERT INTO config_audit
--   (audit_id,actor,table_name,before_hash,after_hash,reason,effective_at)
-- VALUES (...);

COMMIT;
