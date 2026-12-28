-- Reviewed draft only. Apply only after PR approval and separate user authorization.
-- Target: isolated mrai-live-test-db via live-apply-reviewed-sql.yml.
-- Gemma 4 26B: @cf/google/gemma-4-26b-a4b-it.
-- Same existing token bounds: 21,008 input / 400 output per attempt role.
-- Cloudflare listed price: USD 0.10/M input, USD 0.30/M output.
-- Conversion: neurons/Mtok = USD price / 0.011 USD per neuron * 1,000.
-- micro-ZAR/Mtok = neurons/Mtok * 200 micro-ZAR per neuron, rounded up.
-- Input: ceil(0.10 / 0.011 * 1,000 * 200) = 1,818,182.
-- Output: ceil(0.30 / 0.011 * 1,000 * 200) = 5,454,546.
-- Per-role worst case:
-- ceil((21,008 * 1,818,182 + 400 * 5,454,546) / 1,000,000)
-- = 40,379 micro-ZAR, below the previous 128,433 micro-ZAR.
-- These are conservative bookkeeping bounds, not a billing guarantee.
-- Effective timestamp: 2026-12-28T00:00:00.000Z.
-- Audit hashes are SHA-256(canonical JSON {table,row}) using key-sorted JSON.

INSERT INTO operation_cost_bounds
  (op_type,model_role,max_input_tokens,max_output_tokens,
   input_price_micro_zar_per_mtok,output_price_micro_zar_per_mtok,
   worst_case_cost_micro_zar,currency,effective_from)
VALUES
  ('interpretation_text','primary',21008,400,1818182,5454546,40379,'ZAR','2026-12-28T00:00:00.000Z'),
  ('interpretation_text','primary_retry',21008,400,1818182,5454546,40379,'ZAR','2026-12-28T00:00:00.000Z'),
  ('interpretation_text','fallback',21008,400,1818182,5454546,40379,'ZAR','2026-12-28T00:00:00.000Z');

INSERT INTO config_audit
  (audit_id,actor,table_name,before_hash,after_hash,reason,effective_at)
VALUES
  ('live-gemma4-cost-bound-primary-20261228','mrai-live-setup','operation_cost_bounds',NULL,
   '4065861d4a109992b204d1ed980f0dfdba3be39a89ff20ea0f36bfd10f952909',
   'Gemma 4 26B token-price upper bound; same token limits; reviewed append-only model cost config.',
   '2026-12-28T00:00:00.000Z'),
  ('live-gemma4-cost-bound-primary-retry-20261228','mrai-live-setup','operation_cost_bounds',NULL,
   '29c46da224de4b5b0b36429ef1249aec5280ead4cbc9cb1122c2399a7b5a1f1f',
   'Gemma 4 26B token-price upper bound; same token limits; reviewed append-only model cost config.',
   '2026-12-28T00:00:00.000Z'),
  ('live-gemma4-cost-bound-fallback-20261228','mrai-live-setup','operation_cost_bounds',NULL,
   '8dc5c2b3cebb0af1fa799264d2c936505ce4bdc5856e070c369fb6da27c1cb8e',
   'Gemma 4 26B token-price upper bound; same token limits; reviewed append-only model cost config.',
   '2026-12-28T00:00:00.000Z');
