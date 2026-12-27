-- REVIEW DRAFT ONLY. Do not apply until Claude reviews and explicitly approves.
-- Target: the isolated mrai-live-test-db only, through live-apply-reviewed-sql.yml.
-- No transaction-control statements: D1 executes this file as one atomic batch.
--
-- Model: @cf/meta/llama-3.3-70b-instruct-fp8-fast
-- Cloudflare Workers AI pricing page (last updated 2026-12-23):
-- https://developers.cloudflare.com/workers-ai/platform/pricing/
-- Input: USD 0.293 / million tokens = 26,668 Neurons / million tokens.
-- Output: USD 2.253 / million tokens = 204,805 Neurons / million tokens.
-- Cloudflare Workers AI billing: USD 0.011 / 1,000 Neurons.
-- Free allocation: 10,000 Neurons/day, reset 00:00 UTC.
--
-- FX source: SARS Rates of Exchange, 2026-12-27:
-- https://tools.sars.gov.za/rex/Rates/MultipleDefault.aspx
-- SARS reports USD 0.055591 per ZAR (USD per rand).
-- Inverted for costing: ZAR 17.988523322120487 per USD.
-- This is the published SARS customs conversion rate, not a market mid-rate.
--
-- Existing core token bounds apply to EACH role: 21,008 input / 400 output.
-- The same model is configured for primary and fallback slots; each of the
-- three roles is separately reserved before inference.
-- USD prices converted to integer micro-ZAR per million tokens, rounded UP:
-- input 5,270,638; output 40,528,144.
-- Per-role worst-case: CEIL((21008*5270638 + 400*40528144)/1000000)
-- = 126,937 micro-ZAR. Combined three-role reservation = 380,811 micro-ZAR.
--
-- Platform ceilings are deliberately conservative:
-- day: 8,500 Neurons equivalent (85% of the 10,000/day Free allowance)
--      = R1.681927, rounded UP to the next micro-ZAR.
-- month: 240,000 Neurons equivalent; below 8,500*30 = 255,000 Neurons
--        = R47.489702, rounded UP to the next micro-ZAR.
-- These are monetary equivalents using Cloudflare's published $0.011/1,000
-- Neuron rate and the SARS FX rate above. They are not Cloudflare billing rows.
--
-- Audit hashes are SHA-256(canonical JSON {table,row}), using the repository's
-- src/core/security/canonical-json.js key-sorted JSON representation.
-- Hashes below were calculated from the exact inserted row values.
-- Effective timestamp is 2026-12-27T00:00:00.000Z; configuration is append-only.
--
-- This SQL inserts configuration only. It does not change flags, routes,
-- webhook configuration, Worker deployment, or send/receive WhatsApp messages.

INSERT INTO operation_cost_bounds
  (op_type,model_role,max_input_tokens,max_output_tokens,
   input_price_micro_zar_per_mtok,output_price_micro_zar_per_mtok,
   worst_case_cost_micro_zar,currency,effective_from)
VALUES
  ('interpretation_text','primary',21008,400,5270638,40528144,126937,'ZAR','2026-12-27T00:00:00.000Z'),
  ('interpretation_text','primary_retry',21008,400,5270638,40528144,126937,'ZAR','2026-12-27T00:00:00.000Z'),
  ('interpretation_text','fallback',21008,400,5270638,40528144,126937,'ZAR','2026-12-27T00:00:00.000Z');

INSERT INTO platform_limits(kind,limit_cost_micro_zar,currency,effective_from)
VALUES
  ('day',1681927,'ZAR','2026-12-27T00:00:00.000Z'),
  ('month',47489702,'ZAR','2026-12-27T00:00:00.000Z');

INSERT INTO config_audit
  (audit_id,actor,table_name,before_hash,after_hash,reason,effective_at)
VALUES
  ('live-cost-bound-primary-20261227','mrai-live-setup','operation_cost_bounds',NULL,
   '129084a2c51628dd4ef5def22a783614d41fe055eead4c04b541acc41ab343f7',
   'Reviewed model price bound; primary role; Cloudflare Workers AI pricing and SARS 2026-12-27 FX.',
   '2026-12-27T00:00:00.000Z'),
  ('live-cost-bound-primary-retry-20261227','mrai-live-setup','operation_cost_bounds',NULL,
   '14d8f660557b3d1268d0a4c02685dda4cd687afbbde06ed5fde09189f315408a',
   'Reviewed model price bound; primary_retry role; Cloudflare Workers AI pricing and SARS 2026-12-27 FX.',
   '2026-12-27T00:00:00.000Z'),
  ('live-cost-bound-fallback-20261227','mrai-live-setup','operation_cost_bounds',NULL,
   'db46fc42b19d4cd61482fd4f026dae3e9e148561cb29b3d24890a001c355f654',
   'Reviewed model price bound; fallback role; Cloudflare Workers AI pricing and SARS 2026-12-27 FX.',
   '2026-12-27T00:00:00.000Z'),
  ('live-platform-limit-day-20261227','mrai-live-setup','platform_limits',NULL,
   '6455639dc3130960b516244fef5d5579df16a33d467b709ecf67d1d12758662d',
   'Daily platform ceiling: 8500 Neuron-equivalent budget, below Cloudflare Free 10000 Neurons/day.',
   '2026-12-27T00:00:00.000Z'),
  ('live-platform-limit-month-20261227','mrai-live-setup','platform_limits',NULL,
   'a8ed2c5630f88ca443f89be713e022dbd15d14329493fdea15021b9f129efbf0',
   'Monthly platform ceiling: 240000 Neuron-equivalent budget, below 30 days at the 8500 daily ceiling.',
   '2026-12-27T00:00:00.000Z');
