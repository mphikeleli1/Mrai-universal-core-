import { pathToFileURL } from "node:url";
import {
  LIVE_PIPELINE_TIMING_JOBS_QUERY,
  LIVE_PIPELINE_TIMING_OUTBOUND_ATTEMPTS_QUERY,
  LIVE_PIPELINE_TIMING_DELIVERY_QUERY,
  LIVE_LATEST_FAILED_JOB_ATTEMPTS_QUERY,
  formatPipelineTimingJobRows,
  formatOutboundTimingAttemptRows,
  formatDeliveryTimingRows,
  formatLatestFailedJobAttemptRows
} from "./live-pipeline-timing-report.js";
import { createHash } from "node:crypto";
const ACCOUNT_API = "https://api.cloudflare.com/client/v4";
const WORKER_NAME = "mrai-live-test";
const DATABASE_NAME = "mrai-live-test-db";
export const LIVE_PIPELINE_D1_QUERIES = [
  { name: "active_routes", sql: "SELECT 'active_routes' AS metric, 'active' AS status, COUNT(*) AS count FROM channel_routes WHERE status='active'" },
  { name: "inbound_events", sql: "SELECT 'inbound_events' AS metric, processing_status AS status, COUNT(*) AS count FROM inbound_events GROUP BY processing_status" },
  { name: "outbox", sql: "SELECT 'outbox' AS metric, status, COUNT(*) AS count FROM outbound_messages GROUP BY status" },
  { name: "interpretation_jobs", sql: "SELECT 'interpretation_jobs' AS metric, status, COUNT(*) AS count FROM interpretation_jobs GROUP BY status" },
  { name: "interpretation_attempts", sql: "SELECT 'interpretation_attempts' AS metric, outcome || ':' || COALESCE(reason_code,'none') AS status, COUNT(*) AS count FROM interpretation_attempts GROUP BY outcome, reason_code" },
  { name: "usage_reservations", sql: "SELECT 'usage_reservations' AS metric, status, COUNT(*) AS count FROM usage_reservations GROUP BY status" },
  { name: "runner_events_30d", sql: "SELECT 'runner_events_30d' AS metric, event_code AS status, SUM(event_count) AS count FROM interpretation_runner_daily WHERE day_utc >= date('now','-30 days') GROUP BY event_code" },
  { name: "platform_cost_windows", sql: "SELECT 'platform_cost_windows' AS metric, windows.kind AS status, COUNT(costs.kind) AS count, windows.window_start AS window_start, COALESCE(costs.actual_cost_micro_zar,0) AS actual_cost_micro_zar, COALESCE(costs.reserved_cost_micro_zar,0) AS reserved_cost_micro_zar FROM (SELECT 'day' AS kind, strftime('%Y-%m-%dT00:00:00.000Z','now') AS window_start UNION ALL SELECT 'month', strftime('%Y-%m-01T00:00:00.000Z','now')) AS windows LEFT JOIN platform_cost_windows AS costs ON costs.kind=windows.kind AND costs.window_start=windows.window_start GROUP BY windows.kind, windows.window_start, costs.actual_cost_micro_zar, costs.reserved_cost_micro_zar" },
  { name: "usage_periods", sql: "SELECT 'usage_periods' AS metric, 'current' AS status, COUNT(*) AS count, COALESCE(SUM(included_milli),0) AS included_milli, COALESCE(SUM(used_milli),0) AS used_milli, COALESCE(SUM(reserved_milli),0) AS reserved_milli FROM usage_periods WHERE period_start <= strftime('%Y-%m-%dT%H:%M:%fZ','now') AND period_end > strftime('%Y-%m-%dT%H:%M:%fZ','now')" },
  { name: "usage_configuration_counts", sql: "SELECT 'usage_policies' AS metric, 'rows' AS status, COUNT(*) AS count FROM usage_policies UNION ALL SELECT 'usage_policy_versions', 'rows', COUNT(*) FROM usage_policy_versions UNION ALL SELECT 'operation_weights', 'rows', COUNT(*) FROM operation_weights" },
  { name: "usage_cost_reconciliations", sql: "SELECT 'usage_cost_reconciliations' AS metric, 'reservation_' || reservations.status AS status, COUNT(*) AS count FROM usage_cost_reconciliations AS reconciliations JOIN usage_reservations AS reservations ON reservations.reservation_id=reconciliations.reservation_id GROUP BY reservations.status" },
  { name: "usage_ledger", sql: "SELECT 'usage_ledger' AS metric, kind AS status, COUNT(*) AS count FROM usage_ledger GROUP BY kind" }
];

export const LIVE_PIPELINE_RECENT_JOBS_QUERY = `
  SELECT j.job_id, j.status, COUNT(a.attempt_id) AS attempt_count,
    r.status AS reservation_status,
    COALESCE((
      SELECT GROUP_CONCAT(DISTINCT o.status)
      FROM interpretations AS i
      JOIN outbound_messages AS o
        ON o.idempotency_key = 'intake:' || i.interpretation_id || ':reply'
      WHERE i.job_id = j.job_id
    ), 'NONE') AS outbox_status,
    COALESCE((SELECT i.kind FROM interpretations AS i WHERE i.job_id = j.job_id ORDER BY i.created_at DESC, i.interpretation_id DESC LIMIT 1), 'none') AS interpretation_kind,
    j.created_at
  FROM interpretation_jobs AS j
  LEFT JOIN interpretation_attempts AS a ON a.job_id = j.job_id
  LEFT JOIN usage_reservations AS r ON r.reservation_id = j.current_reservation_id
  GROUP BY j.job_id, j.status, r.status, j.created_at
  ORDER BY j.created_at DESC, j.job_id DESC
  LIMIT 10
`;


export const LIVE_FIRST_ATTEMPTS_QUERY = `
  WITH recent_jobs AS (
    SELECT j.job_id, j.status, j.created_at,
      (SELECT COUNT(*) FROM interpretation_attempts AS all_attempts WHERE all_attempts.job_id = j.job_id) AS attempt_count
    FROM interpretation_jobs AS j
    ORDER BY j.created_at DESC, j.job_id DESC
    LIMIT 20
  )
  SELECT j.job_id, j.status, j.created_at, j.attempt_count,
    a.attempt_number, a.model_role, a.model_id, a.prompt_version,
    a.outcome, a.reason_code, a.attempted_at
  FROM recent_jobs AS j
  LEFT JOIN interpretation_attempts AS a
    ON a.job_id = j.job_id AND a.attempt_number = 1
  ORDER BY j.created_at DESC, j.job_id DESC
`;

export const LIVE_RECENT_ATTEMPTS_QUERY = `
  WITH recent_jobs AS (
    SELECT j.job_id, j.created_at
    FROM interpretation_jobs AS j
    ORDER BY j.created_at DESC, j.job_id DESC
    LIMIT 20
  )
  SELECT j.job_id, a.attempt_number, a.model_role, a.model_id,
    a.prompt_version, a.outcome, a.reason_code, a.attempted_at,
    a.invalid_class, a.invalid_detail, a.invalid_sub, a.duration_ms
  FROM recent_jobs AS j
  JOIN interpretation_attempts AS a ON a.job_id = j.job_id
  ORDER BY j.created_at DESC, j.job_id DESC, a.attempt_number ASC
  LIMIT 80
`;

const AI_JOB_STATUSES = new Set(["PENDING","RUNNING","DONE","FAILED_FINAL"]);
const AI_ATTEMPT_OUTCOMES = new Set(["valid","invalid","timeout","transport","provider_5xx","provider_4xx","empty","local"]);
const AI_INVALID_CLASSES = new Set(["empty","finish_length","fenced","not_json","key_mismatch","enum_invalid","length_exceeded","other"]);
const AI_INVALID_DETAILS = new Set(["V_OBJECT","V_KEYS","V_VERSION","V_KIND","V_LANGUAGE","V_SUMMARY","V_CAPABILITY_TYPE","V_CLARIFICATION","V_CONFIDENCE","V_FLAGS"]);
const AI_INVALID_SUBS = new Set(["unclosed","text_outside","multiple_fences","non_json_inside","empty_inside","empty","no_brace","parse_error","text_before_json","text_after_json","multiple_objects","not_object","reasoning_only","other_unknown"]);
const SAFE_AI_TOKEN = /^[A-Za-z0-9_.:@/-]{1,160}$/;
const SAFE_AI_MODEL = /^[@A-Za-z0-9._:/-]{1,128}$/u;

function validateAiJobRow(row) {
  if (!row || typeof row.job_id !== "string" || !row.job_id ||
      !AI_JOB_STATUSES.has(row.status) ||
      !Number.isSafeInteger(Number(row.attempt_count)) || Number(row.attempt_count) < 0 ||
      typeof row.created_at !== "string" || !Number.isFinite(Date.parse(row.created_at))) {
    const error = new Error("Invalid AI first-attempt diagnostic row"); error.code = "D1_ROW_INVALID"; throw error;
  }
  if (row.attempt_number == null) {
    if (row.model_role != null || row.model_id != null || row.prompt_version != null ||
        row.outcome != null || row.reason_code != null || row.attempted_at != null) {
      const error = new Error("Inconsistent missing AI attempt row"); error.code = "D1_ROW_INVALID"; throw error;
    }
    return { jobId: row.job_id, status: row.status, attemptCount: Number(row.attempt_count), outcome: "no_attempt" };
  }
  if (Number(row.attempt_number) !== 1 || Number(row.attempt_count) < 1 || typeof row.model_role !== "string" ||
      !SAFE_AI_TOKEN.test(row.model_role) || typeof row.model_id !== "string" ||
      !SAFE_AI_MODEL.test(row.model_id) || typeof row.prompt_version !== "string" ||
      !SAFE_AI_TOKEN.test(row.prompt_version) || !AI_ATTEMPT_OUTCOMES.has(row.outcome) ||
      (row.reason_code != null && (typeof row.reason_code !== "string" || !SAFE_AI_TOKEN.test(row.reason_code))) ||
      typeof row.attempted_at !== "string" || !Number.isFinite(Date.parse(row.attempted_at))) {
    const error = new Error("Invalid AI first-attempt fields"); error.code = "D1_ROW_INVALID"; throw error;
  }
  return { jobId: row.job_id, status: row.status, attemptCount: Number(row.attempt_count),
    outcome: row.outcome, modelRole: row.model_role, modelId: row.model_id,
    promptVersion: row.prompt_version, reasonCode: row.reason_code || "none" };
}

export function formatAiReliabilityReport(firstAttemptRows, attemptRows) {
  if (!Array.isArray(firstAttemptRows) || firstAttemptRows.length > 20 ||
      !Array.isArray(attemptRows) || attemptRows.length > 80) {
    const error = new Error("Invalid AI reliability report shape"); error.code = "D1_ROW_INVALID"; throw error;
  }
  const jobs = firstAttemptRows.map(validateAiJobRow);
  const jobIds = new Set();
  for (const job of jobs) {
    if (jobIds.has(job.jobId)) { const error = new Error("Duplicate AI first-attempt job row"); error.code = "D1_ROW_INVALID"; throw error; }
    jobIds.add(job.jobId);
  }
  const outcomes = new Map();
  for (const job of jobs) outcomes.set(job.outcome, (outcomes.get(job.outcome) || 0) + 1);
  const lines = ["FIRST_ATTEMPT_VALID valid=" + (outcomes.get("valid") || 0) + " jobs=" + jobs.length];
  for (const outcome of [...outcomes.keys()].filter(value => value !== "valid").sort()) {
    lines.push("FIRST_ATTEMPT_OUTCOME outcome=" + outcome + " jobs=" + outcomes.get(outcome));
  }
  const buckets = new Map([["0",0],["1",0],["2",0],["3_PLUS",0]]);
  const failed = new Map([["0",0],["1",0],["2",0],["3_PLUS",0]]);
  for (const job of jobs) {
    const bucket = job.attemptCount === 0 ? "0" : job.attemptCount === 1 ? "1" : job.attemptCount === 2 ? "2" : "3_PLUS";
    buckets.set(bucket,buckets.get(bucket)+1);
    if (job.status === "FAILED_FINAL") failed.set(bucket,failed.get(bucket)+1);
  }
  for (const bucket of buckets.keys()) {
    lines.push("ATTEMPTS_BUCKET bucket=" + bucket + " jobs=" + buckets.get(bucket) +
      " failed_final=" + failed.get(bucket));
  }
  const splits = new Map();
  for (const job of jobs) {
    if (job.outcome === "no_attempt") continue;
    const key = job.promptVersion + "|" + job.modelId;
    if (!splits.has(key)) splits.set(key,{promptVersion:job.promptVersion,modelId:job.modelId,jobs:0,valid:0});
    const split=splits.get(key); split.jobs++; if (job.outcome === "valid") split.valid++;
  }
  for (const split of [...splits.values()].sort((a,b) =>
    (a.promptVersion+"|"+a.modelId).localeCompare(b.promptVersion+"|"+b.modelId))) {
    lines.push("PROMPT_MODEL_SPLIT prompt_version=" + split.promptVersion + " model_id=" + split.modelId +
      " first_valid=" + split.valid + " jobs=" + split.jobs);
  }
  const outcomeSplits = new Map();
  for (const job of jobs) {
    if (job.outcome === "no_attempt") continue;
    const key = job.promptVersion + "|" + job.modelId + "|" + job.outcome;
    if (!outcomeSplits.has(key)) outcomeSplits.set(key, {
      promptVersion: job.promptVersion, modelId: job.modelId, outcome: job.outcome, jobs: 0
    });
    outcomeSplits.get(key).jobs++;
  }
  for (const split of [...outcomeSplits.values()].sort((a,b) =>
    (a.promptVersion + "|" + a.modelId + "|" + a.outcome).localeCompare(
      b.promptVersion + "|" + b.modelId + "|" + b.outcome))) {
    lines.push("FIRST_ATTEMPT_MODEL_OUTCOME prompt_version=" + split.promptVersion +
      " model_id=" + split.modelId + " outcome=" + split.outcome + " jobs=" + split.jobs);
  }
  const expectedByJob = new Map(jobs.map(job => [job.jobId, job.attemptCount]));
  const actualByJob = new Map();
  const seen = new Set();
  for (const row of attemptRows) {
    if (!row || typeof row.job_id !== "string" || !row.job_id ||
        !Number.isSafeInteger(Number(row.attempt_number)) || Number(row.attempt_number) < 1 ||
        Number(row.attempt_number) > 80 || typeof row.model_role !== "string" || !SAFE_AI_TOKEN.test(row.model_role) ||
        typeof row.model_id !== "string" || !SAFE_AI_MODEL.test(row.model_id) ||
        typeof row.prompt_version !== "string" || !SAFE_AI_TOKEN.test(row.prompt_version) ||
        !AI_ATTEMPT_OUTCOMES.has(row.outcome) ||
        (row.reason_code != null && (typeof row.reason_code !== "string" || !SAFE_AI_TOKEN.test(row.reason_code))) ||
        (row.invalid_class != null && !AI_INVALID_CLASSES.has(row.invalid_class)) ||
        (row.invalid_detail != null && !AI_INVALID_DETAILS.has(row.invalid_detail)) ||
        (row.invalid_sub != null && !AI_INVALID_SUBS.has(row.invalid_sub)) ||
        (row.duration_ms != null && (!Number.isSafeInteger(Number(row.duration_ms)) || Number(row.duration_ms) < 0 || Number(row.duration_ms) > 600000)) ||
        typeof row.attempted_at !== "string" || !Number.isFinite(Date.parse(row.attempted_at))) {
      const error = new Error("Invalid AI per-attempt diagnostic row"); error.code = "D1_ROW_INVALID"; throw error;
    }
    const opaqueId=createHash("sha256").update(row.job_id).digest("hex").slice(0,16);
    const key=opaqueId+":"+Number(row.attempt_number);
    if (seen.has(key)) { const error = new Error("Duplicate AI attempt diagnostic row"); error.code = "D1_ROW_INVALID"; throw error; }
    seen.add(key);
    if (!expectedByJob.has(row.job_id)) {
      const error = new Error("AI attempt cohort mismatch"); error.code = "D1_ROW_INVALID"; throw error;
    }
    actualByJob.set(row.job_id, (actualByJob.get(row.job_id) || 0) + 1);
    lines.push("AI_ATTEMPT id=" + opaqueId + " attempt=" + Number(row.attempt_number) +
      " model_role=" + row.model_role + " outcome=" + row.outcome +
      " reason_code=" + (row.reason_code || "none") +
      " duration_ms=" + (row.duration_ms == null ? "unknown" : Number(row.duration_ms)) +
      " attempted_at=" + new Date(row.attempted_at).toISOString());
  }
  const expectedTotal = jobs.reduce((sum, job) => sum + job.attemptCount, 0);
  if (expectedTotal !== attemptRows.length ||
      jobs.some(job => (actualByJob.get(job.jobId) || 0) !== job.attemptCount)) {
    const error = new Error("AI attempt rows do not match the selected job cohort"); error.code = "D1_ROW_INVALID"; throw error;
  }
  const glmAttempts = attemptRows.filter(row => /glm/iu.test(row.model_id));
  const dimensions = [
    ["CLASS","invalid_class",AI_INVALID_CLASSES],
    ["DETAIL","invalid_detail",AI_INVALID_DETAILS],
    ["SUB","invalid_sub",AI_INVALID_SUBS]
  ];
  for (const [label,field,allowed] of dimensions) {
    const counts = new Map([...allowed].map(value => [value,0]));
    counts.set("unknown",0);
    for (const row of glmAttempts) {
      if (row.invalid_class == null) continue;
      const value = row[field] == null ? "unknown" : row[field];
      counts.set(value,(counts.get(value) || 0)+1);
    }
    for (const [value,count] of [...counts.entries()].sort((a,b)=>a[0].localeCompare(b[0]))) {
      if (count) lines.push("GLM_INVALID_" + label + " " + label.toLowerCase() + "=" + value + " count=" + count);
    }
  }
  const durationCounts = new Map([["under_5s",0],["5_to_10s",0],["10_to_20s",0],["over_20s",0],["timeout",0],["unknown",0]]);
  for (const row of glmAttempts) {
    const bucket = row.outcome === "timeout" ? "timeout" : row.duration_ms == null ? "unknown"
      : Number(row.duration_ms) < 5000 ? "under_5s" : Number(row.duration_ms) < 10000 ? "5_to_10s"
      : Number(row.duration_ms) <= 20000 ? "10_to_20s" : "over_20s";
    durationCounts.set(bucket,durationCounts.get(bucket)+1);
  }
  for (const [bucket,count] of durationCounts) lines.push("GLM_DURATION bucket=" + bucket + " count=" + count);
  lines.push("LIMITATION pre_0008_attempts_have_null_diagnostics");
  return lines;
}

const RECENT_JOB_STATUSES = new Set(["PENDING","RUNNING","DONE","FAILED_FINAL"]);
const RESERVATION_STATUSES = new Set(["HELD","COMMITTED","RELEASED","EXPIRED","UNCERTAIN","UNCERTAIN_SETTLED"]);
const OUTBOX_STATUSES = new Set(["PENDING","SENDING","SENT_ACCEPTED","FAILED_FINAL","UNKNOWN"]);
const INTERPRETATION_KINDS = new Set(["propose","clarify","informational","unsupported","refuse","none"]);

export function formatRecentJobRow(row) {
  if (!row || typeof row.job_id !== "string" || !row.job_id || !RECENT_JOB_STATUSES.has(row.status) ||
      !Number.isSafeInteger(Number(row.attempt_count)) || Number(row.attempt_count) < 0 ||
      (row.reservation_status != null && !RESERVATION_STATUSES.has(row.reservation_status)) ||
      !INTERPRETATION_KINDS.has(row.interpretation_kind) ||
      typeof row.created_at !== "string" || !Number.isFinite(Date.parse(row.created_at))) {
    const error = new Error("Invalid recent job diagnostic row"); error.code = "D1_ROW_INVALID"; throw error;
  }
  const statuses = row.outbox_status == null || row.outbox_status === "NONE"
    ? ["NONE"] : String(row.outbox_status).split(",").filter(value => OUTBOX_STATUSES.has(value));
  if (!statuses.length) { const error = new Error("Invalid recent job outbox status"); error.code = "D1_ROW_INVALID"; throw error; }
  const opaqueId = createHash("sha256").update(row.job_id).digest("hex").slice(0,16);
  return "RECENT_JOB id=" + opaqueId + " job=" + row.status + " kind=" + row.interpretation_kind + " attempts=" + Number(row.attempt_count) +
    " reservation=" + (row.reservation_status || "NONE") + " outbox=" + [...new Set(statuses)].sort().join(",") +
    " created_at=" + new Date(row.created_at).toISOString();
}

export function formatUsageDiagnosticRow(queryName, row) {
  if (queryName === "platform_cost_windows") {
    return "COST_WINDOW kind=" + row.status + " window_start=" + row.window_start +
      " actual_cost_micro_zar=" + Number(row.actual_cost_micro_zar) +
      " reserved_cost_micro_zar=" + Number(row.reserved_cost_micro_zar);
  }
  if (queryName === "usage_periods") {
    return "USAGE_PERIOD included_milli=" + Number(row.included_milli) +
      " used_milli=" + Number(row.used_milli) +
      " reserved_milli=" + Number(row.reserved_milli);
  }
  if (queryName === "usage_cost_reconciliations") {
    return "RECONCILIATION_COUNT " + row.status + "=" + Number(row.count);
  }
  return "COUNT " + row.metric + "." + row.status + "=" + Number(row.count);
}

export const LIVE_SCHEMA_OBJECTS_QUERY = `
  SELECT type, name, sql
  FROM sqlite_master
  WHERE name IN (
    'd1_migrations',
    'interpretation_runner_daily',
    'idx_interpretation_runner_daily_day',
    'interpretation_handling',
    'idx_interpretation_handling_owner_time',
    'interpretation_handling_no_update',
    'interpretation_handling_no_delete'
  )
  ORDER BY type, name
`;

export const LIVE_MIGRATION_LEDGER_QUERY = `
  SELECT name, applied_at
  FROM d1_migrations
  ORDER BY id
`;

export const LIVE_HANDLING_COUNTS_QUERY = `
  SELECT reply_kind, COUNT(*) AS count
  FROM interpretation_handling
  GROUP BY reply_kind
  ORDER BY reply_kind
`;

export const LIVE_UNHANDLED_DONE_COUNT_QUERY = `
  SELECT COUNT(*) AS count
  FROM interpretations AS i
  JOIN interpretation_jobs AS j ON j.job_id = i.job_id
  LEFT JOIN interpretation_handling AS h ON h.interpretation_id = i.interpretation_id
  WHERE j.status = 'DONE' AND h.interpretation_id IS NULL
`;

export const LIVE_UNHANDLED_DONE_QUERY = `
  SELECT i.interpretation_id, j.job_id, j.status, j.created_at,
    COALESCE(h.reply_kind, 'NONE') AS handling_status,
    CASE WHEN h.task_id IS NULL THEN 'NONE' ELSE 'PRESENT' END AS task_status,
    COALESCE((
      SELECT GROUP_CONCAT(DISTINCT o.status)
      FROM outbound_messages AS o
      WHERE o.idempotency_key = 'intake:' || i.interpretation_id || ':reply'
    ), 'NONE') AS outbox_status
  FROM interpretations AS i
  JOIN interpretation_jobs AS j ON j.job_id = i.job_id
  LEFT JOIN interpretation_handling AS h ON h.interpretation_id = i.interpretation_id
  WHERE j.status = 'DONE'
  ORDER BY j.created_at DESC, i.interpretation_id DESC
  LIMIT 10
`;

const SAFE_OUTBOX_STATUSES = new Set(["PENDING","SENDING","SENT_ACCEPTED","FAILED_FINAL","UNKNOWN"]);
export function formatSchemaObjectRow(row) {
  const allowed = new Set([
    "d1_migrations", "interpretation_runner_daily", "idx_interpretation_runner_daily_day",
    "interpretation_handling", "idx_interpretation_handling_owner_time",
    "interpretation_handling_no_update", "interpretation_handling_no_delete"
  ]);
  if (!row || !["table","index","trigger"].includes(row.type) || !allowed.has(row.name) ||
      typeof row.sql !== "string" || !row.sql.length || row.sql.length > 12000) {
    const error = new Error("Invalid schema diagnostic row"); error.code = "D1_ROW_INVALID"; throw error;
  }
  return "SCHEMA_OBJECT type=" + row.type + " name=" + row.name + " sql=" + row.sql.trim();
}
export function formatMigrationLedgerRow(row) {
  if (!row || typeof row.name !== "string" || !/^[A-Za-z0-9_.-]{1,160}$/.test(row.name) ||
      typeof row.applied_at !== "string" || row.applied_at.length > 80) {
    const error = new Error("Invalid migration ledger row"); error.code = "D1_ROW_INVALID"; throw error;
  }
  return "MIGRATION name=" + row.name + " applied_at=" + row.applied_at;
}
export function formatHandlingCountRow(row) {
  if (!row || typeof row.reply_kind !== "string" || !/^[a-z_]{1,64}$/.test(row.reply_kind) ||
      !Number.isSafeInteger(Number(row.count)) || Number(row.count) < 0) {
    const error = new Error("Invalid handling count row"); error.code = "D1_ROW_INVALID"; throw error;
  }
  return "HANDLING_COUNT reply_kind=" + row.reply_kind + " count=" + Number(row.count);
}
export function formatUnhandledDoneRow(row) {
  const statuses = row && typeof row.outbox_status === "string" && row.outbox_status !== "NONE"
    ? row.outbox_status.split(",") : ["NONE"];
  if (!row || typeof row.interpretation_id !== "string" || !row.interpretation_id ||
      typeof row.job_id !== "string" || !row.job_id || row.status !== "DONE" ||
      typeof row.handling_status !== "string" || !/^(NONE|[a-z_]{1,64})$/.test(row.handling_status) ||
      !["NONE","PRESENT"].includes(row.task_status) || typeof row.created_at !== "string" ||
      !Number.isFinite(Date.parse(row.created_at)) ||
      statuses.some(status => status !== "NONE" && !SAFE_OUTBOX_STATUSES.has(status))) {
    const error = new Error("Invalid unhandled interpretation diagnostic row"); error.code = "D1_ROW_INVALID"; throw error;
  }
  const opaqueInterpretation = createHash("sha256").update(row.interpretation_id).digest("hex").slice(0,16);
  const opaqueJob = createHash("sha256").update(row.job_id).digest("hex").slice(0,16);
  return "UNHANDLED_DONE interpretation=" + opaqueInterpretation + " job_id=" + opaqueJob +
    " job=" + row.status + " handling=" + row.handling_status + " task=" + row.task_status + " outbox=" + [...new Set(statuses)].sort().join(",") +
    " created_at=" + new Date(row.created_at).toISOString();
}

export const LIVE_FLAG_NAMES = [
  "INTERPRETER_ENABLED",
  "CORE_REPLIES",
  "CHANNEL_TEST_ACK",
  "OUTBOUND_ENABLED"
];
const MODEL_ID = /^[@A-Za-z0-9._:/-]{1,128}$/u;

export function inspectAiConfiguration(bindings) {
  const aiBinding = bindings.some(binding => binding?.type === "ai" && binding?.name === "AI");
  const vars = Object.fromEntries(bindings
    .filter(binding => binding?.type === "plain_text")
    .map(binding => [binding.name, binding.text]));
  const primary = typeof vars.AI_PRIMARY_MODEL === "string" && MODEL_ID.test(vars.AI_PRIMARY_MODEL);
  const fallback = typeof vars.AI_FALLBACK_MODEL === "string" && MODEL_ID.test(vars.AI_FALLBACK_MODEL);
  return Object.freeze({
    aiBinding,
    primaryModel: primary,
    fallbackModel: fallback,
    modelsMatch: primary && fallback && vars.AI_PRIMARY_MODEL === vars.AI_FALLBACK_MODEL
  });
}

export function buildTimingCohortParams(timingJobs) {
  if (!Array.isArray(timingJobs) || timingJobs.length > 5) {
    const error = new Error("Invalid pipeline timing cohort"); error.code = "D1_ROW_INVALID"; throw error;
  }
  const cohort = timingJobs.map(row => row?.job_id);
  if (cohort.some(id => typeof id !== "string" || !id || id === "__no_matching_job__") ||
      new Set(cohort).size !== cohort.length) {
    const error = new Error("Invalid pipeline timing cohort IDs"); error.code = "D1_ROW_INVALID"; throw error;
  }
  return cohort.length
    ? [...cohort, ...Array(5 - cohort.length).fill("__no_matching_job__")]
    : [];
}

export async function runIsolatedTimingDiagnostic(run, { write, pass: markPass }) {
  try {
    await run();
    markPass("d1_query=pipeline_timing");
    return true;
  } catch (error) {
    const category = safeD1FailureCategory(error);
    const providerCode = safeD1ProviderCode(error);
    write("FAIL TIMING_DIAGNOSTIC unavailable reason=" + category +
      (providerCode === null ? "" : " provider_code=" + providerCode));
    return false;
  }
}
function fail(label) {
  process.stdout.write("FAIL " + label + "\n");
  process.exitCode = 1;
}
function pass(label) {
  process.stdout.write("PASS " + label + "\n");
}
async function cloudflareJson(path, token, options = {}) {
  const response = await fetch(ACCOUNT_API + path, {
    ...options,
    headers: {
      Authorization: "Bearer " + token,
      Accept: "application/json",
      ...(options.headers || {})
    },
    redirect: "error",
    cache: "no-store",
    signal: AbortSignal.timeout(15000)
  });
  let body;
  try {
    body = await response.json();
  } catch {
    const error = new Error("Cloudflare returned invalid JSON");
    error.code = "INVALID_JSON";
    throw error;
  }
  const providerCode = Array.isArray(body?.errors)
    ? body.errors.map(item => item?.code).find(code =>
        (Number.isSafeInteger(code) && code >= 0) ||
        (typeof code === "string" && /^[0-9]{1,10}$/.test(code)))
    : undefined;
  if (!response.ok) {
    const error = new Error("Cloudflare HTTP request failed");
    error.code = "HTTP_" + response.status;
    if (providerCode !== undefined) error.providerCode = Number(providerCode);
    throw error;
  }
  if (body?.success !== true) {
    const error = new Error("Cloudflare API rejected the request");
    error.code = "API_REJECTED";
    if (providerCode !== undefined) error.providerCode = Number(providerCode);
    throw error;
  }
  return body.result;
}
function extractBindings(result) {
  const candidates = [
    result?.bindings,
    result?.settings?.bindings,
    result?.script?.bindings
  ];
  return candidates.find(Array.isArray) || [];
}
function extractVars(bindings) {
  const values = {};
  for (const binding of bindings) {
    if (binding?.type === "plain_text" && LIVE_FLAG_NAMES.includes(binding.name) &&
        (binding.text === "on" || binding.text === "off")) values[binding.name] = binding.text;
  }
  return values;
}
export function resolveWorkersDevEnabled(settings, subdomainSettings) {
  const configured = settings?.workers_dev ?? settings?.settings?.workers_dev;
  if (typeof configured === "boolean") return configured;
  return typeof subdomainSettings?.enabled === "boolean" ? subdomainSettings.enabled : null;
}

function rowsFromD1(result) {
  if (!Array.isArray(result) || result.length !== 1 || !Array.isArray(result[0]?.results)) {
    const error = new Error("Unexpected D1 read response");
    error.code = "D1_RESPONSE_SHAPE";
    throw error;
  }
  return result[0].results;
}

export function safeD1FailureCategory(error) {
  const code = typeof error?.code === "string" ? error.code : "";
  if (/^HTTP_[0-9]{3}$/.test(code)) return code;
  if (["INVALID_JSON", "API_REJECTED", "D1_RESPONSE_SHAPE", "DATABASE_NOT_UNIQUE",
       "D1_ROW_INVALID", "ACTIVE_ROUTE_COUNT_MISSING"].includes(code)) return code;
  return "NETWORK_OR_UNEXPECTED";
}

export function safeD1ProviderCode(error) {
  const code = error?.providerCode;
  if (Number.isSafeInteger(code) && code >= 0 && code <= 9999999999) return String(code);
  return null;
}

async function main() {
  const accountId = process.env.CLOUDFLARE_ACCOUNT_ID;
  const token = process.env.CLOUDFLARE_API_TOKEN;
  if (!/^[a-f0-9]{32}$/i.test(accountId || "") || typeof token !== "string" || token.length < 20) {
    throw new Error("Cloudflare credentials are unavailable");
  }

  let subdomain;
  try {
    const body = await cloudflareJson("/accounts/" + encodeURIComponent(accountId) + "/workers/subdomain", token);
    subdomain = body?.subdomain;
    if (typeof subdomain !== "string" || !/^[a-z0-9-]{1,63}$/i.test(subdomain)) throw new Error();
    pass("workers_dev_subdomain=available");
  } catch {
    fail("workers_dev_subdomain=unavailable");
  }

  let settings = null;
  try {
    settings = await cloudflareJson("/accounts/" + encodeURIComponent(accountId) +
      "/workers/scripts/" + encodeURIComponent(WORKER_NAME) + "/settings", token);
  } catch {
    fail("worker_settings=unavailable");
  }

  let subdomainSettings = null;
  const configuredWorkersDev = settings?.workers_dev ?? settings?.settings?.workers_dev;
  if (typeof configuredWorkersDev !== "boolean") {
    try {
      subdomainSettings = await cloudflareJson("/accounts/" + encodeURIComponent(accountId) +
        "/workers/scripts/" + encodeURIComponent(WORKER_NAME) + "/subdomain", token);
    } catch {
      subdomainSettings = null;
    }
  }
  const workersDev = resolveWorkersDevEnabled(settings, subdomainSettings);
  if (workersDev === true) pass("workers_dev=on");
  else if (workersDev === false) fail("workers_dev=off");
  else fail("workers_dev=unknown");

  const bindings = extractBindings(settings);
  const flags = extractVars(bindings);
  const aiConfig = inspectAiConfiguration(bindings);
  process.stdout.write("AI_BINDING=" + (aiConfig.aiBinding ? "present" : "missing") + "\\n");
  process.stdout.write("AI_PRIMARY_MODEL=" + (aiConfig.primaryModel ? "present" : "missing") + "\\n");
  process.stdout.write("AI_FALLBACK_MODEL=" + (aiConfig.fallbackModel ? "present" : "missing") + "\\n");
  process.stdout.write("AI_MODEL_SLOTS=" + (aiConfig.modelsMatch ? "same" : "different_or_missing") + "\\n");
  for (const name of LIVE_FLAG_NAMES) {
    const value = flags[name];
    if (value === "on" || value === "off") process.stdout.write("FLAG " + name + "=" + value + "\n");
    else fail("flag_" + name.toLowerCase() + "=unknown");
  }

  if (typeof subdomain === "string") {
    try {
      const response = await fetch("https://" + WORKER_NAME + "." + subdomain + ".workers.dev/health", {
        method: "GET", redirect: "error", cache: "no-store", signal: AbortSignal.timeout(10000)
      });
      const body = (await response.text()).trim();
      if (response.ok && body === "ok") pass("health=ok");
      else fail("health=failed");
    } catch {
      fail("health=failed");
    }
  } else {
    fail("health=not_checked");
  }

  try {
    const databases = await cloudflareJson("/accounts/" + encodeURIComponent(accountId) + "/d1/database", token);
    const matches = Array.isArray(databases) ? databases.filter(item => item?.name === DATABASE_NAME) : [];
    if (matches.length !== 1 || !/^[0-9a-f-]{36}$/i.test(matches[0]?.uuid || "")) {
      const error = new Error("Database not uniquely identified");
      error.code = "DATABASE_NOT_UNIQUE";
      throw error;
    }
    const queryPath = "/accounts/" + encodeURIComponent(accountId) +
      "/d1/database/" + encodeURIComponent(matches[0].uuid) + "/query";
    const runD1Query = async (sql, params = []) => {
      const result = await cloudflareJson(queryPath, token, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(params.length ? { sql, params } : { sql })
      });
      return rowsFromD1(result);
    };

    try {
      const probeRows = await runD1Query("SELECT 1 AS probe");
      if (probeRows.length !== 1 || Number(probeRows[0]?.probe) !== 1) {
        const error = new Error("D1 probe response invalid");
        error.code = "D1_RESPONSE_SHAPE";
        throw error;
      }
      pass("d1_probe=ok");
    } catch (error) {
      const category = safeD1FailureCategory(error);
      const providerCode = safeD1ProviderCode(error);
      fail("d1_probe=failed reason=" + category +
        (providerCode === null ? "" : " provider_code=" + providerCode));
      throw error;
    }

    for (const query of LIVE_PIPELINE_D1_QUERIES) {
      try {
        const rows = await runD1Query(query.sql);
        for (const row of rows) {
          if (typeof row?.metric !== "string" || typeof row?.status !== "string" ||
              !Number.isSafeInteger(Number(row?.count)) || Number(row.count) < 0) {
            const error = new Error("Invalid D1 count row");
            error.code = "D1_ROW_INVALID";
            throw error;
          }
          process.stdout.write(formatUsageDiagnosticRow(query.name, row) + "\n");
        }
        if (query.name === "active_routes" && !rows.some(row => row.metric === "active_routes")) {
          const error = new Error("Active route count missing");
          error.code = "ACTIVE_ROUTE_COUNT_MISSING";
          throw error;
        }
        pass("d1_query=" + query.name);
      } catch (error) {
        const category = safeD1FailureCategory(error);
        const providerCode = safeD1ProviderCode(error);
        fail("d1_query=" + query.name + " reason=" + category +
          (providerCode === null ? "" : " provider_code=" + providerCode));
        throw error;
      }
    }
    try {
      const recentJobs = await runD1Query(LIVE_PIPELINE_RECENT_JOBS_QUERY);
      if (!Array.isArray(recentJobs) || recentJobs.length > 10) { const error = new Error("Invalid recent job report shape"); error.code = "D1_ROW_INVALID"; throw error; }
      process.stdout.write("RECENT_JOBS count=" + recentJobs.length + "\\n");
      for (const row of recentJobs) process.stdout.write(formatRecentJobRow(row) + "\\n");
      pass("d1_query=recent_jobs");
    } catch (error) {
      const category = safeD1FailureCategory(error);
      const providerCode = safeD1ProviderCode(error);
      fail("d1_query=recent_jobs reason=" + category + (providerCode === null ? "" : " provider_code=" + providerCode));
      throw error;
    }
    const diagnosticQueries = [
      ["schema_objects", LIVE_SCHEMA_OBJECTS_QUERY, formatSchemaObjectRow],
      ["migration_ledger", LIVE_MIGRATION_LEDGER_QUERY, formatMigrationLedgerRow],
      ["handling_counts", LIVE_HANDLING_COUNTS_QUERY, formatHandlingCountRow],
      ["unhandled_done_count", LIVE_UNHANDLED_DONE_COUNT_QUERY, row => { if (!Number.isSafeInteger(Number(row.count)) || Number(row.count) < 0) { const error = new Error("Invalid unhandled count row"); error.code = "D1_ROW_INVALID"; throw error; } return "UNHANDLED_DONE_COUNT count=" + Number(row.count); }],
      ["unhandled_done", LIVE_UNHANDLED_DONE_QUERY, formatUnhandledDoneRow]
    ];
    for (const [name, sql, format] of diagnosticQueries) {
      try {
        const rows = await runD1Query(sql);
        process.stdout.write("DIAGNOSTIC " + name + " count=" + rows.length + "\n");
        for (const row of rows) process.stdout.write(format(row) + "\n");
        pass("d1_query=" + name);
      } catch (error) {
        const category = safeD1FailureCategory(error);
        const providerCode = safeD1ProviderCode(error);
        fail("d1_query=" + name + " reason=" + category +
          (providerCode === null ? "" : " provider_code=" + providerCode));
        throw error;
      }
    }
    try {
      const firstRows = await runD1Query(LIVE_FIRST_ATTEMPTS_QUERY);
      const attemptRows = await runD1Query(LIVE_RECENT_ATTEMPTS_QUERY);
      for (const line of formatAiReliabilityReport(firstRows, attemptRows)) process.stdout.write(line + "\n");
      pass("d1_query=ai_reliability");
    } catch (error) {
      const category = safeD1FailureCategory(error);
      const providerCode = safeD1ProviderCode(error);
      fail("d1_query=ai_reliability reason=" + category +
        (providerCode === null ? "" : " provider_code=" + providerCode));
      throw error;
    }
    await runIsolatedTimingDiagnostic(async () => {
      const timingJobs = await runD1Query(LIVE_PIPELINE_TIMING_JOBS_QUERY);
      const cohortParams = buildTimingCohortParams(timingJobs);
      const outboundAttempts = cohortParams.length
        ? await runD1Query(LIVE_PIPELINE_TIMING_OUTBOUND_ATTEMPTS_QUERY, cohortParams) : [];
      const deliveryRows = cohortParams.length
        ? await runD1Query(LIVE_PIPELINE_TIMING_DELIVERY_QUERY, cohortParams) : [];
      const latestFailedJobAttempts = await runD1Query(LIVE_LATEST_FAILED_JOB_ATTEMPTS_QUERY);
      if (outboundAttempts.length > 50 || deliveryRows.length > 100) {
        const error = new Error("Pipeline timing row cap exceeded"); error.code = "D1_ROW_INVALID"; throw error;
      }
      for (const line of formatPipelineTimingJobRows(timingJobs)) process.stdout.write(line + "\n");
      for (const line of formatOutboundTimingAttemptRows(outboundAttempts, timingJobs)) process.stdout.write(line + "\n");
      for (const line of formatDeliveryTimingRows(deliveryRows, timingJobs)) process.stdout.write(line + "\n");
      for (const line of formatLatestFailedJobAttemptRows(latestFailedJobAttempts)) process.stdout.write(line + "\n");
      process.stdout.write("TIMING_NOTE unmatched can be historical until reconciliation runs\n");
    }, { write: value => process.stdout.write(value + "\n"), pass }); 
    pass("d1_read=complete");
  } catch (error) {
    const category = safeD1FailureCategory(error);
    const providerCode = safeD1ProviderCode(error);
    const providerCodeLabel = providerCode === null ? "" : " provider_code=" + providerCode;
    fail("d1_read=failed reason=" + category + providerCodeLabel);
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  main().catch(() => {
    fail("pipeline_report=failed");
  });
}
