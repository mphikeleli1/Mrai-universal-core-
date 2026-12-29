import test from "node:test";
import assert from "node:assert/strict";
import { verifyUsageConfig, buildAuditIdWhereClause, isRelevantAuditId } from "../scripts/verify-live-usage-config.js";

const stamp = "2026-12-29T06:00:00.000Z";
const bounds = ["primary","primary_retry","fallback"].map(model_role => ({
  op_type:"interpretation_text",model_role,max_input_tokens:21008,max_output_tokens:2000,
  input_price_micro_zar_per_mtok:1100000,output_price_micro_zar_per_mtok:7272728,
  worst_case_cost_micro_zar:37655,currency:"ZAR",effective_from:stamp
}));
const limits = [
  {kind:"day",limit_cost_micro_zar:1000000000000,currency:"ZAR",effective_from:stamp},
  {kind:"month",limit_cost_micro_zar:1000000000000,currency:"ZAR",effective_from:stamp}
];
const ids = ["live-glm47-output-bound-primary-20261229","live-glm47-output-bound-primary-retry-20261229",
  "live-glm47-output-bound-fallback-20261229","live-platform-limit-day-20261229",
  "live-platform-limit-month-20261229"];
const audits = ids.map(audit_id => ({audit_id}));
const verify = input => verifyUsageConfig(input).results;

test("all expected usage rows match", () => {
  assert.equal(verify({bounds,limits,audits}).every(row => row.status === "PASS"), true);
});
test("missing rows are reported", () => {
  const rows = verify({bounds:bounds.slice(1),limits:limits.slice(1),audits:audits.slice(1)});
  assert.ok(rows.some(row => row.status === "FAIL" && row.reason === "missing"));
});
test("different values are reported", () => {
  const changed = bounds.map(row => ({...row}));
  changed[0].max_input_tokens = 99;
  const rows = verify({bounds:changed,limits,audits});
  assert.ok(rows.some(row => row.label === "bounds_primary" && row.reason === "different"));
});
test("extra rows are reported", () => {
  const rows = verify({bounds:[...bounds,{...bounds[0],model_role:"unexpected"}],
    limits:[...limits,{...limits[0],kind:"unexpected"}],audits:[...audits,{audit_id:"live-glm47-output-bound-unexpected-20261229"}]});
  assert.ok(rows.some(row => row.label === "bounds_rows" && row.reason === "extra"));
  assert.ok(rows.some(row => row.label === "limits_rows" && row.reason === "extra"));
  assert.ok(rows.some(row => row.label === "audit_rows" && row.reason === "extra"));
});


test("unrelated historical audit rows do not fail GLM verification", () => {
  const historical = [{audit_id:"live-platform-limit-day-testing-20261228"},
    {audit_id:"live-platform-limit-month-testing-20261228"},
    {audit_id:"live-platform-limit-day-20261227"},
    {audit_id:"live-platform-limit-month-20261227"}];
  const report = verifyUsageConfig({bounds,limits,audits:[...audits,...historical]});
  assert.equal(report.results.every(row => row.status === "PASS"), true);
  assert.equal(report.counts.audits, 5);
  assert.equal(historical.every(row => isRelevantAuditId(row.audit_id)), false);
});
test("D1 audit query and verifier share the same dated audit scope", () => {
  assert.equal(buildAuditIdWhereClause(),
    "(audit_id LIKE 'live-glm47-output-bound-%-20261229') OR (audit_id LIKE 'live-platform-limit-%-20261229')");
  assert.equal(isRelevantAuditId("live-glm47-output-bound-unexpected-20261229"), true);
  assert.equal(isRelevantAuditId("live-platform-limit-day-testing-20261228"), false);
});

test("unexpected GLM or platform-limit audit rows are still rejected", () => {
  const rows = verify({bounds,limits,audits:[...audits,{audit_id:"live-glm47-output-bound-unexpected-20261229"}]});
  assert.ok(rows.some(row => row.label === "audit_rows" && row.status === "FAIL" && row.reason === "extra"));
});
test("matching platform limits have no failure reason", () => {
  const rows = verify({bounds,limits,audits});
  assert.equal(rows.find(row => row.label === "limits_day").reason, null);
  assert.equal(rows.find(row => row.label === "limits_month").reason, null);
});
