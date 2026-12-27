-- REVIEW DRAFT ONLY. Do not apply until Claude reviews and explicitly approves.
-- Target: isolated mrai-live-test-db only, through live-apply-reviewed-sql.yml.
-- This SQL is ONE layer of the free-tier control, not a no-charge guarantee.
--
-- ACCOUNT PRECONDITION (must be confirmed manually by B in Cloudflare Billing):
-- Workers plan is Free AND no payment method is saved. Cloudflare Free refuses
-- usage beyond its daily allowance (HTTP 429 / error 3036); it does not bill
-- overage on this plan. Code cannot inspect or prove the account billing state.
-- If this precondition is not true, DO NOT enable any model execution.
--
-- Model: @cf/meta/llama-3.3-70b-instruct-fp8-fast
-- The deploy configuration must pin this exact model. No paid provider, paid
-- model, or alternative model is permitted in the live-test deployment.
-- Cloudflare Free allowance reference: 10,000 Neurons/day (subject to account
-- plan and Cloudflare policy). UsageGate ceilings below are a graceful pause,
-- not the hard no-charge protection.
--
-- ENGINEERING PEG, NOT A MARKET PRICE:
-- 1 Neuron = 200 micro-ZAR. This deliberately conservative engineering peg is
-- used only to express the Free allowance and pause ceilings in the existing
-- ZAR schema. At launch, replace it with new append-only effective_from rows
-- using the then-current real model price and documented FX rate.
--
-- Per-role token bounds: 21,008 input / 400 output.
-- Input price: 26,668 * 200 = 5,333,600 micro-ZAR per million tokens.
-- Output price: 204,805 * 200 = 40,961,000 micro-ZAR per million tokens.
-- Per-role CHECK ceiling:
-- CEIL((21008*5333600 + 400*40961000)/1000000) = 128,433 micro-ZAR.
-- The gate reserves all three roles (primary, retry, fallback) together:
-- 385,299 micro-ZAR worst-case reservation per message.
--
-- Daily pause ceiling: 9,000 Neurons * 200 = 1,800,000 micro-ZAR.
-- This leaves 1,000 Neurons of margin below the stated 10,000/day allowance.
-- Monthly pause ceiling: 31 * daily ceiling = 55,800,000 micro-ZAR.
-- The daily ceiling is binding. Assuming a completed message uses only the
-- primary role at the configured token bound (~642 Neurons), this is roughly
-- 11 completed messages/day; retries/fallbacks consume more of the allowance.
--
-- Cloudflare Free exhaustion (error 3036 / HTTP 429) remains retryable-then-
-- safe-failure in the existing adapter. No paid fallback is allowed.
--
-- Audit hashes are SHA-256(canonical JSON {table,row}) using the repository's
-- key-sorted canonical JSON. Hashes below match the exact inserted row values.
-- Effective timestamp: 2026-12-27T00:00:00.000Z; configuration is append-only.
--
-- Inserts configuration only. Does not change flags, routes, webhook settings,
-- Worker deployment, or send/receive WhatsApp messages.

INSERT INTO operation_cost_bounds
  (op_type,model_role,max_input_tokens,max_output_tokens,
   input_price_micro_zar_per_mtok,output_price_micro_zar_per_mtok,
   worst_case_cost_micro_zar,currency,effective_from)
VALUES
  ('interpretation_text','primary',21008,400,5333600,40961000,128433,'ZAR','2026-12-27T00:00:00.000Z'),
  ('interpretation_text','primary_retry',21008,400,5333600,40961000,128433,'ZAR','2026-12-27T00:00:00.000Z'),
  ('interpretation_text','fallback',21008,400,5333600,40961000,128433,'ZAR','2026-12-27T00:00:00.000Z');

INSERT INTO platform_limits(kind,limit_cost_micro_zar,currency,effective_from)
VALUES
  ('day',1800000,'ZAR','2026-12-27T00:00:00.000Z'),
  ('month',55800000,'ZAR','2026-12-27T00:00:00.000Z');

INSERT INTO config_audit
  (audit_id,actor,table_name,before_hash,after_hash,reason,effective_at)
VALUES
  ('live-cost-bound-primary-20261227','mrai-live-setup','operation_cost_bounds',NULL,
   '958aa3f6fb166e8cef7fcb534f8013db22297ecd13940b36b18dfeb9cfcb9c1f',
   'Conservative engineering peg: 1 Neuron = 200 micro-ZAR; primary role; not a market price.',
   '2026-12-27T00:00:00.000Z'),
  ('live-cost-bound-primary-retry-20261227','mrai-live-setup','operation_cost_bounds',NULL,
   '31aaf60105baa037b9c2cd1c3aa1b7ce3826d9bc0dfdb873da706a0c31a6a153',
   'Conservative engineering peg: 1 Neuron = 200 micro-ZAR; primary_retry role; not a market price.',
   '2026-12-27T00:00:00.000Z'),
  ('live-cost-bound-fallback-20261227','mrai-live-setup','operation_cost_bounds',NULL,
   '8abefe31fe73b2617700807c9aae5d6dcf7984bd3a6eeaaab33249167f8ddc83',
   'Conservative engineering peg: 1 Neuron = 200 micro-ZAR; fallback role; not a market price.',
   '2026-12-27T00:00:00.000Z'),
  ('live-platform-limit-day-20261227','mrai-live-setup','platform_limits',NULL,
   '24b7dd8ed8196d251c619cef78deb25d1fa24ddf1f2981b9d42bab0428caabf4',
   'Daily graceful-pause ceiling: 9000 Neuron-equivalent; 1 Neuron = 200 micro-ZAR; not charge protection.',
   '2026-12-27T00:00:00.000Z'),
  ('live-platform-limit-month-20261227','mrai-live-setup','platform_limits',NULL,
   'ca3de162c68852ad7cf4dcbbca7c3bb6492539eae3f5f6a73d38ae1670b466cfe',
   'Monthly graceful-pause ceiling: 31 times daily ceiling; daily limit is binding.',
   '2026-12-27T00:00:00.000Z');
