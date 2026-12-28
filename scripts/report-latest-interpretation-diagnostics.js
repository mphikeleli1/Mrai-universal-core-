import { pathToFileURL } from "node:url";

const API = "https://api.cloudflare.com/client/v4";
const DATABASE_NAME = "mrai-live-test-db";
const SAFE_TOKEN = /^[A-Za-z0-9_.:/-]{1,160}$/u;

export const LATEST_JOB_ATTEMPTS_SQL = `
SELECT j.job_id, j.status, j.attempt_count, j.generation, j.created_at,
       a.attempt_number, a.model_role, a.model_id, a.prompt_version,
       a.outcome, a.reason_code, a.attempted_at
FROM interpretation_jobs j
JOIN interpretation_attempts a ON a.job_id = j.job_id
WHERE j.job_id = (
  SELECT job_id FROM interpretation_jobs
  ORDER BY created_at DESC, job_id DESC LIMIT 1
)
ORDER BY a.attempt_number
`;

export const TODAY_RUNNER_EVENTS_SQL = `
SELECT event_code, event_count, updated_at
FROM interpretation_runner_daily
WHERE day_utc = date('now')
ORDER BY event_code
`;

function safe(value, pattern = SAFE_TOKEN) {
  return typeof value === "string" && pattern.test(value) ? value : "invalid_or_missing";
}

function safeInteger(value) {
  return Number.isSafeInteger(Number(value)) && Number(value) >= 0
    ? String(Number(value)) : "invalid_or_missing";
}

export function formatAttemptRow(row) {
  return [
    "ATTEMPT",
    "job_id=" + safe(row.job_id),
    "job_status=" + safe(row.status),
    "job_attempt_count=" + safeInteger(row.attempt_count),
    "generation=" + safeInteger(row.generation),
    "created_at=" + safe(row.created_at, /^[0-9T:.+Z-]{10,40}$/u),
    "attempt_number=" + safeInteger(row.attempt_number),
    "model_role=" + safe(row.model_role),
    "model_id=" + safe(row.model_id),
    "prompt_version=" + safe(row.prompt_version),
    "outcome=" + safe(row.outcome),
    "reason_code=" + (row.reason_code == null ? "none" : safe(row.reason_code)),
    "attempted_at=" + safe(row.attempted_at, /^[0-9T:.+Z-]{10,40}$/u)
  ].join(" ");
}

export function formatRunnerEventRow(row) {
  return "RUNNER_EVENT event_code=" + safe(row.event_code) +
    " event_count=" + safeInteger(row.event_count) +
    " updated_at=" + safe(row.updated_at, /^[0-9T:.+Z-]{10,40}$/u);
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
  const token = process.env.CLOUDFLARE_API_TOKEN;
  if (!/^[a-f0-9]{32}$/i.test(accountId || "") ||
      typeof token !== "string" || token.length < 20) {
    throw new Error("Cloudflare credentials are unavailable");
  }

  const databases = await cloudflareJson(
    "/accounts/" + encodeURIComponent(accountId) + "/d1/database", token
  );
  const matches = Array.isArray(databases)
    ? databases.filter(item => item?.name === DATABASE_NAME) : [];
  if (matches.length !== 1 || !/^[0-9a-f-]{36}$/i.test(matches[0]?.uuid || "")) {
    throw new Error("Isolated test database was not uniquely identified");
  }

  const queryPath = "/accounts/" + encodeURIComponent(accountId) +
    "/d1/database/" + encodeURIComponent(matches[0].uuid) + "/query";
  async function read(sql) {
    const result = await cloudflareJson(queryPath, token, {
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

  const attempts = await read(LATEST_JOB_ATTEMPTS_SQL);
  process.stdout.write("LATEST_JOB_ATTEMPTS rows=" + attempts.length + "\n");
  for (const row of attempts) process.stdout.write(formatAttemptRow(row) + "\n");
  if (attempts.length === 0) {
    process.stdout.write("NOTE newest interpretation job has no recorded attempts\n");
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
