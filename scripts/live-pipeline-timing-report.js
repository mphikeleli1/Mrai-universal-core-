import { createHash } from "node:crypto";

const JOB_STATUSES = new Set(["PENDING","RUNNING","DONE","FAILED_FINAL"]);
const ATTEMPT_OUTCOMES = new Set(["valid","invalid","timeout","transport","provider_5xx","provider_4xx","empty","local"]);
const OUTBOUND_STATUSES = new Set(["PENDING","SENDING","SENT_ACCEPTED","FAILED_FINAL","UNKNOWN"]);
const OUTBOUND_OUTCOMES = new Set(["accepted","rejected","unknown"]);
const PROVIDER_STATUSES = new Set(["sent","delivered","read","failed","noAccount","notSent","suspended","notInGroup"]);

export const LIVE_PIPELINE_TIMING_JOBS_QUERY = `
WITH recent_jobs AS (
  SELECT job_id, inbound_event_id, status, created_at
  FROM interpretation_jobs
  ORDER BY created_at DESC, job_id DESC
  LIMIT 5
)
SELECT j.job_id, j.status, j.created_at AS job_created_at,
  ie.received_at AS inbound_received_at,
  a.attempted_at AS first_attempted_at, a.duration_ms AS first_duration_ms,
  a.outcome AS first_outcome,
  i.created_at AS interpretation_created_at, h.handled_at,
  o.created_at AS outbound_created_at, o.updated_at AS outbound_updated_at,
  o.attempt_count AS outbound_attempt_count, o.status AS outbound_status
FROM recent_jobs j
JOIN inbound_events ie ON ie.event_id = j.inbound_event_id
LEFT JOIN interpretation_attempts a ON a.job_id = j.job_id AND a.attempt_number = 1
LEFT JOIN interpretations i ON i.job_id = j.job_id
LEFT JOIN interpretation_handling h ON h.interpretation_id = i.interpretation_id
LEFT JOIN outbound_messages o
  ON o.idempotency_key = 'intake:' || i.interpretation_id || ':reply'
ORDER BY j.created_at DESC, j.job_id DESC
`;

export const LIVE_PIPELINE_TIMING_OUTBOUND_ATTEMPTS_QUERY = `
SELECT j.job_id, a.attempt_number, a.attempted_at, a.outcome
FROM interpretation_jobs j
JOIN interpretations i ON i.job_id = j.job_id
JOIN outbound_messages o ON o.idempotency_key = 'intake:' || i.interpretation_id || ':reply'
JOIN outbound_attempts a ON a.outbound_message_id = o.outbound_message_id
WHERE j.job_id IN (?1,?2,?3,?4,?5)
ORDER BY j.job_id, a.attempt_number
LIMIT 51
`;

export const LIVE_PIPELINE_TIMING_DELIVERY_QUERY = `
SELECT j.job_id, d.provider_status, d.received_at,
  CASE WHEN d.outbound_message_id IS NULL THEN 0 ELSE 1 END AS matched
FROM interpretation_jobs j
JOIN interpretations i ON i.job_id = j.job_id
JOIN outbound_messages o ON o.idempotency_key = 'intake:' || i.interpretation_id || ':reply'
JOIN delivery_evidence d ON d.provider_message_id = o.provider_message_id
WHERE j.job_id IN (?1,?2,?3,?4,?5)
ORDER BY j.job_id, d.received_at
LIMIT 101
`;

export const LIVE_WORKPLACE_FAILURE_ATTEMPTS_QUERY = `
WITH latest_failure AS (
  SELECT job_id, attempt_count
  FROM interpretation_jobs
  WHERE status = 'FAILED_FINAL'
    AND created_at >= strftime('%Y-%m-%dT%H:%M:%fZ','now','-1 day')
  ORDER BY created_at DESC, job_id DESC
  LIMIT 1
)
SELECT j.job_id, j.attempt_count AS job_attempt_count,
  a.attempt_number, a.attempted_at, a.duration_ms, a.outcome
FROM latest_failure j
LEFT JOIN interpretation_attempts a ON a.job_id = j.job_id
ORDER BY a.attempt_number
LIMIT 11
`;

function invalid(message) {
  const error = new Error(message);
  error.code = "D1_ROW_INVALID";
  throw error;
}
function opaqueId(value) {
  return createHash("sha256").update(value).digest("hex").slice(0,16);
}
function iso(value, field) {
  if (value == null) return "none";
  if (typeof value !== "string" || !Number.isFinite(Date.parse(value))) invalid("Invalid timing timestamp: " + field);
  return new Date(value).toISOString();
}
function optionalDuration(value, field) {
  if (value == null) return "unknown";
  const number = Number(value);
  if (!Number.isSafeInteger(number) || number < 0 || number > 600000) invalid("Invalid timing duration: " + field);
  return String(number);
}
function optionalCount(value, field) {
  if (value == null) return "none";
  const number = Number(value);
  if (!Number.isSafeInteger(number) || number < 0 || number > 10000) invalid("Invalid timing count: " + field);
  return String(number);
}
function derivedStart(value, duration, field) {
  if (value == null || duration == null) return "unknown";
  const recorded = iso(value, field);
  const elapsed = Number(duration);
  if (!Number.isSafeInteger(elapsed) || elapsed < 0 || elapsed > 600000) invalid("Invalid timing duration: " + field);
  return new Date(Date.parse(recorded) - elapsed).toISOString();
}

export function formatPipelineTimingJobRows(rows) {
  if (!Array.isArray(rows) || rows.length > 5) invalid("Invalid pipeline timing job cohort");
  if (rows.length === 0) return ["PIPELINE_TIMING none"];
  const seen = new Set();
  return rows.map(row => {
    if (!row || typeof row.job_id !== "string" || !row.job_id || seen.has(row.job_id) ||
        !JOB_STATUSES.has(row.status) ||
        (row.first_outcome != null && !ATTEMPT_OUTCOMES.has(row.first_outcome)) ||
        (row.outbound_status != null && !OUTBOUND_STATUSES.has(row.outbound_status))) {
      invalid("Invalid pipeline timing job row");
    }
    seen.add(row.job_id);
    return "PIPELINE_TIMING id=" + opaqueId(row.job_id) +
      " job=" + row.status +
      " inbound_received_at=" + iso(row.inbound_received_at, "inbound_received_at") +
      " job_created_at=" + iso(row.job_created_at, "job_created_at") +
      " first_attempt_started_at=" + derivedStart(row.first_attempted_at, row.first_duration_ms, "first_attempted_at") +
      " first_attempt_recorded_at=" + iso(row.first_attempted_at, "first_attempted_at") +
      " first_duration_ms=" + optionalDuration(row.first_duration_ms, "first_duration_ms") +
      " first_outcome=" + (row.first_outcome || "none") +
      " interpretation_created_at=" + iso(row.interpretation_created_at, "interpretation_created_at") +
      " handled_at=" + iso(row.handled_at, "handled_at") +
      " outbound_created_at=" + iso(row.outbound_created_at, "outbound_created_at") +
      " outbound_updated_at=" + iso(row.outbound_updated_at, "outbound_updated_at") +
      " outbound_attempt_count=" + optionalCount(row.outbound_attempt_count, "outbound_attempt_count") +
      " outbound_status=" + (row.outbound_status || "none");
  });
}

export function formatOutboundTimingAttemptRows(rows, jobRows = []) {
  if (!Array.isArray(rows) || rows.length > 50 || !Array.isArray(jobRows) || jobRows.length > 5) invalid("Invalid outbound timing attempt cohort");
  const known = new Set(jobRows.map(row => row.job_id));
  const seen = new Set();
  return rows.map(row => {
    if (!row || typeof row.job_id !== "string" || !row.job_id || (jobRows.length && !known.has(row.job_id)) ||
        !Number.isSafeInteger(Number(row.attempt_number)) || Number(row.attempt_number) < 1 ||
        Number(row.attempt_number) > 10000 || !OUTBOUND_OUTCOMES.has(row.outcome)) {
      invalid("Invalid outbound timing attempt row");
    }
    const key = row.job_id + ":" + row.attempt_number;
    if (seen.has(key)) invalid("Duplicate outbound timing attempt row");
    seen.add(key);
    return "OUTBOUND_ATTEMPT id=" + opaqueId(row.job_id) +
      " attempt=" + Number(row.attempt_number) +
      " outcome_recorded_at=" + iso(row.attempted_at, "outbound_attempted_at") +
      " outcome=" + row.outcome;
  });
}

export function formatDeliveryTimingRows(rows, jobRows = []) {
  if (!Array.isArray(rows) || rows.length > 100 || !Array.isArray(jobRows) || jobRows.length > 5) {
    invalid("Invalid delivery timing cohort");
  }
  const known = new Map(jobRows.map(row => [row.job_id, opaqueId(row.job_id)]));
  const seen = new Set();
  const lines = rows.map(row => {
    if (!row || !known.has(row.job_id) || (typeof row.provider_status !== "string" || !/^[A-Za-z][A-Za-z0-9_-]{0,31}$/.test(row.provider_status)) ||
        ![0,1].includes(Number(row.matched))) invalid("Invalid delivery timing row");
    const timestamp = iso(row.received_at, "delivery_received_at");
    const key = row.job_id + ":" + row.provider_status + ":" + timestamp + ":" + Number(row.matched);
    if (seen.has(key)) invalid("Duplicate delivery timing row");
    seen.add(key);
    return "DELIVERY_EVIDENCE id=" + known.get(row.job_id) +
      " provider_status=" + (PROVIDER_STATUSES.has(row.provider_status) ? row.provider_status : "other") +
      " received_at=" + timestamp +
      " matched_at_report_time=" + (Number(row.matched) === 1 ? "yes" : "no");
  });
  const withEvidence = new Set(rows.map(row => row.job_id));
  for (const row of jobRows) {
    if (!withEvidence.has(row.job_id)) lines.push("DELIVERY_EVIDENCE id=" + known.get(row.job_id) + " none");
  }
  return lines;
}

export function formatLatestFailedJobAttemptRows(rows) {
  if (!Array.isArray(rows)) invalid("Invalid latest failed job attempt cohort");
  if (rows.length > 10) return ["LATEST_FAILED_JOB unavailable reason=row_limit"];
  if (!rows.length) return ["LATEST_FAILED_JOB none"];
  if (rows.length > 1 && rows.some(row => row.job_id !== rows[0].job_id)) invalid("Multiple latest failed jobs returned");
  const jobId = rows[0].job_id;
  const jobAttemptCount = Number(rows[0].job_attempt_count);
  if (typeof jobId !== "string" || !jobId ||
      !Number.isSafeInteger(jobAttemptCount) || jobAttemptCount < 0 || jobAttemptCount > 10000 ||
      rows.some(row => row.job_id !== jobId || Number(row.job_attempt_count) !== jobAttemptCount)) {
    invalid("Invalid latest failed job row");
  }
  const id = opaqueId(jobId);
  const attempts = rows.filter(row => row.attempt_number != null);
  if (attempts.length !== jobAttemptCount) return ["LATEST_FAILED_JOB unavailable reason=attempt_count_mismatch"];
  const lines = ["LATEST_FAILED_JOB scope=any_kind id=" + id + " job_attempt_count=" + jobAttemptCount];
  const seen = new Set();
  for (const row of attempts) {
    const number = Number(row.attempt_number);
    if (!Number.isSafeInteger(number) || number < 1 || number > 10000 || seen.has(number) ||
        !ATTEMPT_OUTCOMES.has(row.outcome)) invalid("Invalid latest failed job attempt row");
    seen.add(number);
    lines.push("LATEST_FAILED_JOB_ATTEMPT id=" + id + " attempt=" + number +
      " attempt_started_at=" + derivedStart(row.attempted_at, row.duration_ms, "latest_failed_job_attempted_at") +
      " attempt_recorded_at=" + iso(row.attempted_at, "latest_failed_job_attempted_at") +
      " duration_ms=" + optionalDuration(row.duration_ms, "latest_failed_job_duration_ms") +
      " outcome=" + row.outcome);
  }
  return lines;
}
