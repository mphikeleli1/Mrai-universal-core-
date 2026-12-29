-- Reviewed draft only. Apply only after PR approval and separate user authorization.
-- Target: isolated mrai-live-test-db via live-apply-reviewed-sql.yml.
-- GLM-4.7-Flash: @cf/zai-org/glm-4.7-flash.
-- Prices: USD 0.0605/M input and USD 0.40/M output, converted at ZAR 18.18182/USD.
-- Input bound: 21,008 tokens; output bound: 2,000 tokens.
-- Input price: 1,100,000 micro-ZAR per million tokens.
-- Output price: 7,272,728 micro-ZAR per million tokens.
-- Per-role worst case:
-- ceil((21,008 * 1,100,000 + 2,000 * 7,272,728) / 1,000,000)
-- = ceil(37,654.256) = 37,655 micro-ZAR.
-- Combined three-role reservation upper bound: 112,965 micro-ZAR.
-- Effective timestamp: 2026-12-29T06:00:00.000Z (08:00 SAST), later than the Gemma rows.
-- Audit hashes are SHA-256(canonical JSON {table,row}) using key-sorted JSON.
-- Existing operation_cost_bounds rows are retained; this file appends newer effective rows only.

INSERT INTO operation_cost_bounds
  (op_type,model_role,max_input_tokens,max_output_tokens,
   input_price_micro_zar_per_mtok,output_price_micro_zar_per_mtok,
   worst_case_cost_micro_zar,currency,effective_from)
VALUES
  ('interpretation_text','primary',21008,2000,1100000,7272728,37655,'ZAR','2026-12-29T06:00:00.000Z'),
  ('interpretation_text','primary_retry',21008,2000,1100000,7272728,37655,'ZAR','2026-12-29T06:00:00.000Z'),
  ('interpretation_text','fallback',21008,2000,1100000,7272728,37655,'ZAR','2026-12-29T06:00:00.000Z');

INSERT INTO config_audit
  (audit_id,actor,table_name,before_hash,after_hash,reason,effective_at)
VALUES
  ('live-glm47-output-bound-primary-20261229','mrai-live-setup','operation_cost_bounds',NULL,
   '1eec642edb80f98a63486827cf8e11928c45523f43bfc186f711a8baa59e9738',
   'GLM-4.7-Flash interpretation pricing and 2,000-token output bound; append-only reviewed model cost config.',
   '2026-12-29T06:00:00.000Z'),
  ('live-glm47-output-bound-primary-retry-20261229','mrai-live-setup','operation_cost_bounds',NULL,
   '7fe39780ca25285857ab88237b45e7b74992125ce32daf597bb52ff7b12b84e3',
   'GLM-4.7-Flash interpretation pricing and 2,000-token output bound; append-only reviewed model cost config.',
   '2026-12-29T06:00:00.000Z'),
  ('live-glm47-output-bound-fallback-20261229','mrai-live-setup','operation_cost_bounds',NULL,
   '486a33bf1bc879307c17cac7123aea237f3f8f51e0a3fc2d40918889beac4693',
   'GLM-4.7-Flash interpretation pricing and 2,000-token output bound; append-only reviewed model cost config.',
   '2026-12-29T06:00:00.000Z');

INSERT INTO platform_limits
  (kind,limit_cost_micro_zar,currency,effective_from)
VALUES
  ('day',1000000000000,'ZAR','2026-12-29T06:00:00.000Z'),
  ('month',1000000000000,'ZAR','2026-12-29T06:00:00.000Z');

INSERT INTO config_audit
  (audit_id,actor,table_name,before_hash,after_hash,reason,effective_at)
VALUES
  ('live-platform-limit-day-20261229','mrai-live-setup','platform_limits',NULL,
   '7af49f13ee31dd31fad48948227ebcf3994158cd73968125b10d5dc5d3a271c1',
   'Retain existing isolated daily platform usage ceiling for GLM experiment.',
   '2026-12-29T06:00:00.000Z'),
  ('live-platform-limit-month-20261229','mrai-live-setup','platform_limits',NULL,
   'ccdfc70560726b17504f68ff18562d0552aa71e4913d490fc7bbc54225e6b1a6',
   'Retain existing isolated monthly platform usage ceiling for GLM experiment.',
   '2026-12-29T06:00:00.000Z');
