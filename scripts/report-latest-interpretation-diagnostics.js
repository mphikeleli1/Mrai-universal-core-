import { pathToFileURL } from "node:url";

const API = "https://api.cloudflare.com/client/v4";
const DATABASE_NAME = "mrai-live-test-db";
const SAFE_TOKEN = /^[A-Za-z0-9@_.:/-]{1,160}$/u;

export const LATEST_JOB_ATTEMPTS_SQL = `
SELECT j.status AS job_status, j.attempt_count, j.generation,
       a.attempt_number, a.model_role, a.model_id, a.prompt_version,
       a.outcome, a.reason_code,
       CAST((julianday(a.attempted_at) - julianday(j.created_at)) * 86400 AS INTEGER)
         AS elapsed_seconds
FROM (
  SELECT job_id, status, attempt_count, generation, created_at
  FROM interpretation_jobs
  ORDER BY created_at DESC, job_id DESC
  LIMIT 1
) j
LEFT JOIN interpretation_attempts a ON a.job_id = j.job_id
ORDER BY a.attempt_number
`;

export const TODAY_RUNNER_EVENTS_SQL = `
SELECT event_code, event_count
FROM interpretation_runner_daily
WHERE day_utc = date('now')
ORDER BY event_code
`;

function safe(value, pattern = SAFE_TOKEN) {
  return typeof value === "string" && pattern.test(value) ? value : "invalid_or_missing";
}

function safeInteger(value) {
  if (value === null || value === undefined || value === "") return "invalid_or_missing";
  return Number.isSafeInteger(Number(value)) && Number(value) >= 0
    ? String(Number(value)) : "invalid_or_missing";
}

export function formatLatestJobRows(rows) {
  if (!Array.isArray(rows)) throw new TypeError("Latest-job rows must be an array");
  if (rows.length === 0) return ["NO_JOBS_FOUND"];

  const first = rows[0];
  const lines = [
    "LATEST_JOB status=" + safe(first.job_status) +
    " attempt_count=" + safeInteger(first.attempt_count) +
    " generation=" + safeInteger(first.generation)
  ];
  const attempts = rows.filter(row => row.attempt_number !== null &&
    row.attempt_number !== undefined);

  if (attempts.length === 0) {
    lines.push("NO_ATTEMPTS_FOUND");
    return lines;
  }

  for (const row of attempts) {
    lines.push([
      "ATTEMPT",
      "attempt_number=" + safeInteger(row.attempt_number),
      "elapsed_seconds=" + safeInteger(row.elapsed_seconds),
      "model_role=" + safe(row.model_role),
      "model_id=" + safe(row.model_id),
      "prompt_version=" + safe(row.prompt_version),
      "outcome=" + safe(row.outcome),
      "reason_code=" + (row.reason_code == null ? "none" : safe(row.reason_code))
    ].join(" "));
  }
  return lines;
}

export function formatRunnerEventRow(row) {
  return "RUNNER_EVENT event_code=" + safe(row.event_code) +
    " event_count=" + safeInteger(row.event_count);
}

async function cloudflareJson(path, token, options = {}) {
  const response = await fetch(API + path, {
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
  try { body = await response.json(); }
  catch { throw new Error("Cloudflare returned invalid JSON"); }
  if (!response.ok || body?.success !== true) {
    throw new Error("Cloudflare read request failed");
  }
  return body.result;
}

async function main() {
  const accountId = process.env.CLOUDFLARE_ACCOUNT_ID;
  const inventoryToken = process.env.CLOUDFLARE_API_TOKEN;
  const d1ReadOnlyToken = process.env.CLOUDFLARE_D1_READONLY_API_TOKEN;
  if (!/^[a-f0-9]{32}$/i.test(accountId || "") ||
      typeof inventoryToken !== "string" || inventoryToken.length < 20 ||
      typeof d1ReadOnlyToken !== "string" || d1ReadOnlyToken.length < 20) {
    throw new Error("Cloudflare credentials are unavailable");
  }

  const databases = await cloudflareJson(
    "/accounts/" + encodeURIComponent(accountId) + "/d1/database", inventoryToken
  );
  const matches = Array.isArray(databases)
    ? databases.filter(item => item?.name === DATABASE_NAME) : [];
  if (matches.length !== 1 || !/^[0-9a-f-]{36}$/i.test(matches[0]?.uuid || "")) {
    throw new Error("Isolated test database was not uniquely identified");
  }

  const queryPath = "/accounts/" + encodeURIComponent(accountId) +
    "/d1/database/" + encodeURIComponent(matches[0].uuid) + "/query";
  async function read(sql) {
    const result = await cloudflareJson(queryPath, d1ReadOnlyToken, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ sql })
    });
    if (!Array.isArray(result) || result.length !== 1 ||
        !Array.isArray(result[0]?.results)) {
      throw new Error("Unexpected D1 read response");
    }
    return result[0].results;
  }

  const latestJobRows = await read(LATEST_JOB_ATTEMPTS_SQL);
  for (const line of formatLatestJobRows(latestJobRows)) {
    process.stdout.write(line + "\n");
  }

  const events = await read(TODAY_RUNNER_EVENTS_SQL);
  process.stdout.write("TODAY_RUNNER_EVENTS rows=" + events.length + "\n");
  for (const row of events) process.stdout.write(formatRunnerEventRow(row) + "\n");
  process.stdout.write("PASS read_only_diagnostics_complete\n");
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  main().catch(() => {
    process.stderr.write("FAIL read_only_diagnostics; no query result was emitted\n");
    process.exitCode = 1;
  });
}
