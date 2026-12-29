-- Reviewed draft only. Apply only after PR approval and separate user authorization.
-- Target: isolated mrai-live-test-db via live-apply-reviewed-sql.yml.
-- Gemma 4 26B: @cf/google/gemma-4-26b-a4b-it.
-- Raise the output bound from 400 to 2,000 tokens; retain the 21,008 input bound and prices.
-- Input price: 1,818,182 micro-ZAR per million tokens.
-- Output price: 5,454,546 micro-ZAR per million tokens.
-- Per-role worst case:
-- ceil((21,008 * 1,818,182 + 2,000 * 5,454,546) / 1,000,000)
-- = ceil(49,105.459456) = 49,106 micro-ZAR.
-- Combined three-role reservation upper bound: 147,318 micro-ZAR.
-- Effective timestamp: 2026-12-29T00:00:00.000Z.
-- Audit hashes are SHA-256(canonical JSON {table,row}) using key-sorted JSON.
-- Existing operation_cost_bounds rows are retained; this file appends newer effective rows only.

INSERT INTO operation_cost_bounds
  (op_type,model_role,max_input_tokens,max_output_tokens,
   input_price_micro_zar_per_mtok,output_price_micro_zar_per_mtok,
   worst_case_cost_micro_zar,currency,effective_from)
VALUES
  ('interpretation_text','primary',21008,2000,1818182,5454546,49106,'ZAR','2026-12-29T00:00:00.000Z'),
  ('interpretation_text','primary_retry',21008,2000,1818182,5454546,49106,'ZAR','2026-12-29T00:00:00.000Z'),
  ('interpretation_text','fallback',21008,2000,1818182,5454546,49106,'ZAR','2026-12-29T00:00:00.000Z');

INSERT INTO config_audit
  (audit_id,actor,table_name,before_hash,after_hash,reason,effective_at)
VALUES
  ('live-gemma4-output-bound-primary-20261229','mrai-live-setup','operation_cost_bounds',NULL,
   'a736099bfb2a8d3164db1e8b833d0f981200c04c0f4814dd74705732cf28e964',
   'Gemma 4 26B output bound raised to 2,000 tokens; input bound and prices unchanged; append-only reviewed model cost config.',
   '2026-12-29T00:00:00.000Z'),
  ('live-gemma4-output-bound-primary-retry-20261229','mrai-live-setup','operation_cost_bounds',NULL,
   '2b7b9355907ca5cfddd71ea1ca5869d546a162d02fd9399220cb7e0652442f39',
   'Gemma 4 26B output bound raised to 2,000 tokens; input bound and prices unchanged; append-only reviewed model cost config.',
   '2026-12-29T00:00:00.000Z'),
  ('live-gemma4-output-bound-fallback-20261229','mrai-live-setup','operation_cost_bounds',NULL,
   'cd6a70546caa7c852ed08090d2b8b9259bc4cc224738429e764a096e9b4ca19a',
   'Gemma 4 26B output bound raised to 2,000 tokens; input bound and prices unchanged; append-only reviewed model cost config.',
   '2026-12-29T00:00:00.000Z');
