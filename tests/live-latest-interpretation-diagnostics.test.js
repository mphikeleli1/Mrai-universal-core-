import test from "node:test";
import assert from "node:assert/strict";
import {
  LATEST_JOB_ATTEMPTS_SQL,
  TODAY_RUNNER_EVENTS_SQL,
  formatLatestJobRows,
  formatRunnerEventRow
} from "../scripts/report-latest-interpretation-diagnostics.js";

test("latest-job query preserves a job with no attempts", () => {
  assert.match(LATEST_JOB_ATTEMPTS_SQL, /LEFT JOIN interpretation_attempts/u);
  assert.doesNotMatch(LATEST_JOB_ATTEMPTS_SQL, /\\bINNER\\s+JOIN\\b/u);
});

test("no jobs and a job with no attempts are reported distinctly without identifiers", () => {
  assert.deepEqual(formatLatestJobRows([]), ["NO_JOBS_FOUND"]);

  const lines = formatLatestJobRows([{
    job_id: "private-job-id",
    job_status: "FAILED_FINAL",
    attempt_count: 0,
    generation: 1,
    attempt_number: null
  }]);

  assert.equal(lines.length, 2);
  assert.match(lines[0], /^LATEST_JOB status=FAILED_FINAL/u);
  assert.equal(lines[1], "NO_ATTEMPTS_FOUND");
  assert.doesNotMatch(lines.join(" "), /private-job-id/u);
});

test("attempt output retains diagnostic fields but exposes no identifiers or wall-clock times", () => {
  const lines = formatLatestJobRows([{
    job_id: "private-job-id",
    job_status: "FAILED_FINAL",
    attempt_count: 2,
    generation: 1,
    attempt_number: 1,
    elapsed_seconds: 14,
    model_role: "primary",
    model_id: "@cf/google/gemma-4-26b-a4b-it",
    prompt_version: "v2",
    outcome: "SCHEMA_INVALID",
    reason_code: "INVALID_JSON",
    created_at: "2026-12-28T21:05:00.000Z",
    attempted_at: "2026-12-28T21:05:14.000Z"
  }]);

  assert.equal(lines.length, 2);
  assert.match(lines[1], /attempt_number=1/u);
  assert.match(lines[1], /elapsed_seconds=14/u);
  assert.match(lines[1], /model_role=primary/u);
  assert.match(lines[1], /outcome=SCHEMA_INVALID/u);
  assert.match(lines[1], /reason_code=INVALID_JSON/u);
  assert.doesNotMatch(lines.join(" "), /private-job-id|2026-12-28|created_at|attempted_at/u);
});

test("daily runner event output omits update timestamps", () => {
  const line = formatRunnerEventRow({
    event_code: "GATE_DENIED",
    event_count: 12,
    updated_at: "2026-12-28T21:05:00.000Z"
  });

  assert.equal(line, "RUNNER_EVENT event_code=GATE_DENIED event_count=12");
  assert.doesNotMatch(TODAY_RUNNER_EVENTS_SQL, /updated_at/u);
  assert.doesNotMatch(line, /2026-12-28|updated_at/u);
});
