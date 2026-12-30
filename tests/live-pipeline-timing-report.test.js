import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { runIsolatedTimingDiagnostic, buildTimingCohortParams } from "../scripts/report-live-pipeline-state.js";
import {
  LIVE_PIPELINE_TIMING_JOBS_QUERY,
  LIVE_PIPELINE_TIMING_OUTBOUND_ATTEMPTS_QUERY,
  LIVE_PIPELINE_TIMING_DELIVERY_QUERY,
  LIVE_LATEST_FAILED_JOB_ATTEMPTS_QUERY,
  formatPipelineTimingJobRows,
  formatOutboundTimingAttemptRows,
  formatDeliveryTimingRows,
  formatLatestFailedJobAttemptRows
} from "../scripts/live-pipeline-timing-report.js";

const privateJobId = "private-internal-job-id";
const iso = "2026-12-30T05:16:47.430Z";

test("pipeline timing queries are bounded SELECT-only diagnostics", () => {
  for (const sql of [
    LIVE_PIPELINE_TIMING_JOBS_QUERY,
    LIVE_PIPELINE_TIMING_OUTBOUND_ATTEMPTS_QUERY,
    LIVE_PIPELINE_TIMING_DELIVERY_QUERY,
    LIVE_LATEST_FAILED_JOB_ATTEMPTS_QUERY
  ]) {
    assert.match(sql, /^\s*(WITH|SELECT)/i);
    assert.doesNotMatch(sql, /\b(INSERT|UPDATE|DELETE|REPLACE|DROP|ALTER|CREATE)\b/i);
    assert.doesNotMatch(sql, /payload|ciphertext|message_text|body_text|phone_number|chat_id/i);
  }
  assert.match(LIVE_PIPELINE_TIMING_JOBS_QUERY, /LIMIT 5/);
  assert.match(LIVE_PIPELINE_TIMING_OUTBOUND_ATTEMPTS_QUERY, /LIMIT 51/);
  assert.match(LIVE_PIPELINE_TIMING_DELIVERY_QUERY, /LIMIT 101/);
  assert.match(LIVE_LATEST_FAILED_JOB_ATTEMPTS_QUERY, /LIMIT 11/);
  assert.doesNotMatch(LIVE_LATEST_FAILED_JOB_ATTEMPTS_QUERY, /41aa94f2e2d71808/);
  assert.match(LIVE_LATEST_FAILED_JOB_ATTEMPTS_QUERY, /status = 'FAILED_FINAL'/);
  assert.match(LIVE_PIPELINE_TIMING_DELIVERY_QUERY, /provider_message_id/);
  const deliverySelect = LIVE_PIPELINE_TIMING_DELIVERY_QUERY.match(/SELECT([\s\S]*?)FROM/i)?.[1] || "";
  assert.doesNotMatch(deliverySelect, /provider_message_id/i);
});

test("pipeline timing formatter emits timestamps and metadata with an opaque job ID", () => {
  const rows = [{
    job_id: privateJobId, status: "DONE",
    inbound_received_at: "2026-12-30T05:16:40Z",
    job_created_at: "2026-12-30T05:16:43Z",
    first_attempted_at: "2026-12-30T05:16:43Z",
    first_duration_ms: 3803, first_outcome: "valid",
    interpretation_created_at: "2026-12-30T05:16:47Z",
    handled_at: "2026-12-30T05:16:47Z",
    outbound_created_at: "2026-12-30T05:16:47Z",
    outbound_updated_at: "2026-12-30T05:17:01Z",
    outbound_attempt_count: 1, outbound_status: "SENT_ACCEPTED"
  }];
  const line = formatPipelineTimingJobRows(rows)[0];
  assert.match(line, /^PIPELINE_TIMING id=[a-f0-9]{16} job=DONE /);
  assert.match(line, /inbound_received_at=2026-12-30T05:16:40\.000Z/);
  assert.match(line, /first_attempt_started_at=2026-12-30T05:16:39.197Z first_attempt_recorded_at=2026-12-30T05:16:43.000Z first_duration_ms=3803 first_outcome=valid/);
  assert.match(line, /outbound_updated_at=2026-12-30T05:17:01\.000Z outbound_attempt_count=1 outbound_status=SENT_ACCEPTED/);
  assert.equal(line.includes(privateJobId), false);
  assert.throws(() => formatPipelineTimingJobRows([{...rows[0], status:"PRIVATE"}]), /Invalid pipeline timing job row/);
  assert.throws(() => formatPipelineTimingJobRows([{...rows[0], outbound_status:"PRIVATE"}]), /Invalid pipeline timing job row/);
  assert.throws(() => formatPipelineTimingJobRows([{...rows[0], handled_at:"not-a-date"}]), /Invalid timing timestamp/);
});

test("outbound attempt formatter emits only opaque job IDs, timestamps and allowlisted outcomes", () => {
  const rows = [{job_id:privateJobId,attempt_number:1,attempted_at:iso,outcome:"accepted"}];
  const line = formatOutboundTimingAttemptRows(rows,[{job_id:privateJobId}])[0];
  assert.match(line, /^OUTBOUND_ATTEMPT id=[a-f0-9]{16} attempt=1 outcome_recorded_at=2026-12-30T05:16:47\.430Z outcome=accepted$/);
  assert.equal(line.includes(privateJobId), false);
  assert.throws(() => formatOutboundTimingAttemptRows([{...rows[0], outcome:"private"}],[{job_id:privateJobId}]), /Invalid outbound timing attempt row/);
  assert.throws(() => formatOutboundTimingAttemptRows(rows,[{job_id:"different-job"}]), /Invalid outbound timing attempt row/);
});

test("delivery evidence formatter reports status, receipt timestamp and match without provider IDs", () => {
  const jobs = [{job_id:privateJobId}];
  const rows = [
    {job_id:privateJobId,provider_status:"sent",received_at:iso,matched:1},
    {job_id:privateJobId,provider_status:"delivered",received_at:"2026-12-30T05:22:00Z",matched:0}
  ];
  const lines = formatDeliveryTimingRows(rows,jobs);
  assert.equal(lines.length,2);
  assert.match(lines[0], /^DELIVERY_EVIDENCE id=[a-f0-9]{16} provider_status=sent received_at=/);
  assert.match(lines[0], /matched_at_report_time=yes$/);
  assert.match(lines[1], /provider_status=delivered .*matched_at_report_time=no$/);
  assert.equal(lines.join("\n").includes(privateJobId),false);
  assert.equal(formatDeliveryTimingRows([],jobs)[0], "DELIVERY_EVIDENCE id=" + lines[0].match(/id=([a-f0-9]{16})/)[1] + " none");
  const suspended = formatDeliveryTimingRows([{...rows[0],provider_status:"suspended"}],jobs)[0];
  assert.match(suspended, /provider_status=suspended/);
  const notInGroup = formatDeliveryTimingRows([{...rows[0],provider_status:"notInGroup"}],jobs)[0];
  assert.match(notInGroup, /provider_status=notInGroup/);
  const unknownStatus = formatDeliveryTimingRows([{...rows[0],provider_status:"unexpectedProviderState"}],jobs)[0];
  assert.match(unknownStatus, /provider_status=other/);
  assert.doesNotMatch(unknownStatus, /unexpectedProviderState/);
  assert.throws(() => formatDeliveryTimingRows([{...rows[0],matched:2}],jobs), /Invalid delivery timing row/);
});

test("latest failed job formatter reports every stored attempt and validates count", () => {
  const rows = [1,2,3,4].map((attempt_number) => ({
    job_id:privateJobId,job_attempt_count:4,attempt_number,
    attempted_at:iso,duration_ms:attempt_number===4?null:20000,
    outcome:attempt_number===4?"local":"timeout"
  }));
  const lines = formatLatestFailedJobAttemptRows(rows);
  assert.equal(lines.length,5);
  assert.match(lines[0], /^LATEST_FAILED_JOB scope=any_kind id=[a-f0-9]{16} job_attempt_count=4$/);
  assert.match(lines[1], /attempt=1 attempt_started_at=2026-12-30T05:16:27\.430Z attempt_recorded_at=2026-12-30T05:16:47\.430Z duration_ms=20000 outcome=timeout$/);
  assert.match(lines[4], /attempt=4 attempt_started_at=unknown attempt_recorded_at=2026-12-30T05:16:47\.430Z duration_ms=unknown outcome=local$/);
  assert.equal(lines.join("\n").includes(privateJobId),false);
  assert.match(formatLatestFailedJobAttemptRows([])[0], /^LATEST_FAILED_JOB none$/);
  assert.match(formatLatestFailedJobAttemptRows(rows.slice(0,3))[0], /unavailable reason=attempt_count_mismatch/);
  const invalidOutcomeRows = rows.map((row,index) => index === 0 ? {...row,outcome:"private"} : row);
  assert.throws(() => formatLatestFailedJobAttemptRows(invalidOutcomeRows), /Invalid latest failed job attempt row/);
});

test("timing diagnostic failure is labelled but does not fail the main report", async () => {
  const output = [];
  const passed = [];
  const ok = await runIsolatedTimingDiagnostic(async () => {
    const error = new Error("injected diagnostic failure");
    error.code = "D1_ROW_INVALID";
    throw error;
  }, { write: value => output.push(value), pass: value => passed.push(value) });
  assert.equal(ok, false);
  assert.deepEqual(output, ["FAIL TIMING_DIAGNOSTIC unavailable reason=D1_ROW_INVALID"]);
  assert.deepEqual(passed, []);
});


test("timing cohort binds exactly five parameters for one and four jobs and skips queries for zero", () => {
  const sentinel = "__no_matching_job__";
  assert.deepEqual(buildTimingCohortParams([]), []);
  assert.deepEqual(buildTimingCohortParams([{job_id:"job-one"}]),
    ["job-one",sentinel,sentinel,sentinel,sentinel]);
  assert.deepEqual(buildTimingCohortParams([
    {job_id:"job-one"},{job_id:"job-two"},{job_id:"job-three"},{job_id:"job-four"}
  ]), ["job-one","job-two","job-three","job-four",sentinel]);
  for (const sql of [LIVE_PIPELINE_TIMING_OUTBOUND_ATTEMPTS_QUERY,LIVE_PIPELINE_TIMING_DELIVERY_QUERY]) {
    assert.match(sql, /IN \(\?1,\?2,\?3,\?4,\?5\)/);
  }
  assert.deepEqual(formatPipelineTimingJobRows([]), ["PIPELINE_TIMING none"]);
});

test("latest failed job naming replaces the old workplace-specific labels", async () => {
  const source = await readFile(new URL("../scripts/live-pipeline-timing-report.js", import.meta.url), "utf8");
  assert.doesNotMatch(source, /WORKPLACE_FAILURE|WORKPLACE_ATTEMPT|workplace failure/i);
  assert.match(source, /LATEST_FAILED_JOB scope=any_kind/);
});

test("timing report uses one bound cohort and has no hard-coded workplace job ID", async () => {
  const source = await readFile(new URL("../scripts/report-live-pipeline-state.js", import.meta.url), "utf8");
  assert.match(source, /runD1Query\(LIVE_PIPELINE_TIMING_OUTBOUND_ATTEMPTS_QUERY, cohortParams\)/);
  assert.match(source, /runD1Query\(LIVE_PIPELINE_TIMING_DELIVERY_QUERY, cohortParams\)/);
  assert.match(source, /JSON\.stringify\(params\.length \? \{ sql, params \} : \{ sql \}\)/);
  assert.match(source, /pass\("d1_read=complete"\)/);
  assert.doesNotMatch(source, /41aa94f2e2d71808/);
});
