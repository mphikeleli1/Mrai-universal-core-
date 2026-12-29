import { pathToFileURL } from "node:url";

const API = "https://api.cloudflare.com/client/v4";
const DB_NAME = "mrai-live-test-db";
const EFFECTIVE = "2026-12-29T06:00:00.000Z";
const BOUNDS = [
  ["interpretation_text","primary",21008,2000,1100000,7272728,37655,"ZAR",EFFECTIVE],
  ["interpretation_text","primary_retry",21008,2000,1100000,7272728,37655,"ZAR",EFFECTIVE],
  ["interpretation_text","fallback",21008,2000,1100000,7272728,37655,"ZAR",EFFECTIVE]
];
const LIMITS = [
  ["day",1000000000000,"ZAR",EFFECTIVE],
  ["month",1000000000000,"ZAR",EFFECTIVE]
];
const AUDITS = [
  "live-glm47-output-bound-primary-20261229",
  "live-glm47-output-bound-primary-retry-20261229",
  "live-glm47-output-bound-fallback-20261229",
  "live-platform-limit-day-20261229",
  "live-platform-limit-month-20261229"
];

// One source of truth for both the D1 query and in-memory verification.
const AUDIT_ID_FILTERS = [
  { prefix: "live-glm47-output-bound-", suffix: "-20261229" },
  { prefix: "live-platform-limit-", suffix: "-20261229" }
];

export function isRelevantAuditId(auditId) {
  return typeof auditId === "string" && AUDIT_ID_FILTERS.some(({ prefix, suffix }) =>
    auditId.startsWith(prefix) && auditId.endsWith(suffix));
}

export function buildAuditIdWhereClause() {
  return AUDIT_ID_FILTERS.map(({ prefix, suffix }) =>
    "(audit_id LIKE '" + prefix + "%" + suffix + "')").join(" OR ");
}

function same(actual, expected) {
  return expected.every((value, index) => String(actual?.[index]) === String(value));
}
function compareRows(rows, expected, keyOf, labelOf) {
  const failures = [];
  const seen = new Set();
  for (const expectedRow of expected) {
    const key = keyOf(expectedRow);
    const matches = rows.filter(row => keyOf(row) === key);
    const label = labelOf(expectedRow);
    if (matches.length === 0) failures.push({ label, reason: "missing" });
    else if (matches.length > 1) failures.push({ label, reason: "extra" });
    else if (!same(matches[0].values, expectedRow.values)) failures.push({ label, reason: "different" });
    seen.add(key);
  }
  const extras = rows.filter(row => !seen.has(keyOf(row)));
  for (const row of extras) failures.push({ label: labelOf(row), reason: "extra" });
  return failures;
}

export function verifyUsageConfig({ bounds, limits, audits }) {
  const expectedBounds = BOUNDS.map(([op, role, ...rest]) => ({
    key: op + "|" + role,
    values: [op, role, ...rest]
  }));
  const expectedLimits = LIMITS.map(([kind, ...rest]) => ({
    key: kind,
    values: [kind, ...rest]
  }));
  const boundRows = bounds.map(row => ({ key: row.op_type + "|" + row.model_role,
    values: [row.op_type,row.model_role,row.max_input_tokens,row.max_output_tokens,
      row.input_price_micro_zar_per_mtok,row.output_price_micro_zar_per_mtok,
      row.worst_case_cost_micro_zar,row.currency,row.effective_from] }));
  const limitRows = limits.map(row => ({ key: row.kind,
    values: [row.kind,row.limit_cost_micro_zar,row.currency,row.effective_from] }));
  const scopedAudits = audits.filter(row => isRelevantAuditId(row.audit_id));
  const auditIds = new Set(scopedAudits.map(row => row.audit_id));
  const results = [];
  for (const expected of expectedBounds) {
    const found = boundRows.filter(row => row.key === expected.key);
    const label = "bounds_" + expected.values[1];
    results.push({ label, status: found.length === 0 ? "FAIL" :
      found.length > 1 ? "FAIL" : same(found[0].values, expected.values) ? "PASS" : "FAIL",
      reason: found.length === 0 ? "missing" : found.length > 1 ? "extra" :
        same(found[0].values, expected.values) ? null : "different" });
  }
  for (const expected of expectedLimits) {
    const found = limitRows.filter(row => row.key === expected.key);
    const label = "limits_" + expected.values[0];
    results.push({ label, status: found.length === 1 && same(found[0].values, expected.values) ? "PASS" : "FAIL",
      reason: found.length === 0 ? "missing" : found.length > 1 ? "extra" : same(found[0].values, expected.values) ? null : "different" });
  }
  for (const id of AUDITS) results.push({ label: "audit_" + id, status: auditIds.has(id) ? "PASS" : "FAIL",
    reason: auditIds.has(id) ? null : "missing" });
  const extraAudits = scopedAudits.filter(row => !AUDITS.includes(row.audit_id));
  if (extraAudits.length) results.push({ label: "audit_rows", status: "FAIL", reason: "extra" });
  const expectedBoundKeys = new Set(expectedBounds.map(row => row.key));
  const extraBounds = boundRows.filter(row => !expectedBoundKeys.has(row.key));
  if (extraBounds.length) results.push({ label: "bounds_rows", status: "FAIL", reason: "extra" });
  const expectedLimitKeys = new Set(expectedLimits.map(row => row.key));
  const extraLimits = limitRows.filter(row => !expectedLimitKeys.has(row.key));
  if (extraLimits.length) results.push({ label: "limits_rows", status: "FAIL", reason: "extra" });
  return { results, counts: { bounds: bounds.length, limits: limits.length, audits: scopedAudits.length } };
}

function rowsFromD1(result) {
  if (!Array.isArray(result) || result.length !== 1 || !Array.isArray(result[0]?.results)) {
    throw new Error("Invalid D1 response");
  }
  return result[0].results;
}
async function cf(path, token, options = {}) {
  const response = await fetch(API + path, { ...options, redirect: "error", cache: "no-store",
    signal: AbortSignal.timeout(15000), headers: { Authorization: "Bearer " + token,
      Accept: "application/json", ...(options.headers || {}) } });
  const body = await response.json().catch(() => null);
  if (!response.ok || body?.success !== true) throw new Error("Cloudflare read failed");
  return body.result;
}
async function main() {
  const accountId = process.env.CLOUDFLARE_ACCOUNT_ID;
  const token = process.env.CLOUDFLARE_API_TOKEN;
  if (!/^[a-f0-9]{32}$/i.test(accountId || "") || typeof token !== "string" || token.length < 20 || token.trim() !== token) {
    throw new Error("Cloudflare credentials unavailable");
  }
  const dbs = await cf("/accounts/" + encodeURIComponent(accountId) + "/d1/database", token);
  const matches = Array.isArray(dbs) ? dbs.filter(db => db?.name === DB_NAME) : [];
  if (matches.length !== 1 || !/^[0-9a-f-]{36}$/i.test(matches[0]?.uuid || "")) throw new Error("Approved database not uniquely identified");
  const endpoint = "/accounts/" + encodeURIComponent(accountId) + "/d1/database/" + encodeURIComponent(matches[0].uuid) + "/query";
  const query = async sql => rowsFromD1(await cf(endpoint, token, { method: "POST",
    headers: { "Content-Type": "application/json" }, body: JSON.stringify({ sql }) }));
  const [bounds, limits, audits] = await Promise.all([
    query("SELECT op_type,model_role,max_input_tokens,max_output_tokens,input_price_micro_zar_per_mtok,output_price_micro_zar_per_mtok,worst_case_cost_micro_zar,currency,effective_from FROM operation_cost_bounds WHERE effective_from='" + EFFECTIVE + "'"),
    query("SELECT kind,limit_cost_micro_zar,currency,effective_from FROM platform_limits WHERE effective_from='" + EFFECTIVE + "'"),
    query("SELECT audit_id FROM config_audit WHERE " + buildAuditIdWhereClause())
  ]);
  const report = verifyUsageConfig({ bounds, limits, audits });
  for (const item of report.results) process.stdout.write(item.status + " " + item.label + (item.reason ? " reason=" + item.reason : "") + "\n");
  process.stdout.write("COUNT bounds=" + report.counts.bounds + "\n");
  process.stdout.write("COUNT limits=" + report.counts.limits + "\n");
  process.stdout.write("COUNT audit_rows=" + report.counts.audits + "\n");
  const perRole = bounds.length === 3 && bounds.every(row => Number(row.worst_case_cost_micro_zar) === 37655)
    ? 37655 : null;
  const combined = perRole === null ? null : bounds.reduce((sum, row) => sum + Number(row.worst_case_cost_micro_zar), 0);
  process.stdout.write("PER_ROLE_RESERVATION_MICRO_ZAR=" + (perRole ?? "FAIL") + "\n");
  process.stdout.write("THREE_ROLE_RESERVATION_MICRO_ZAR=" + (combined ?? "FAIL") + "\n");
  if (report.results.some(item => item.status === "FAIL") || combined !== 112965) process.exitCode = 1;
}
if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  main().catch(() => { process.stdout.write("FAIL verification reason=read_error\n"); process.exitCode = 1; });
}
