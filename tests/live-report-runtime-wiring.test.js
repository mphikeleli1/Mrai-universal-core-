import test from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { resolve } from "node:path";

const helperPath = resolve("tests/live-report-fake-cloudflare.js");
const reportPath = resolve("scripts/report-live-pipeline-state.js");
const fakeCredentials = {
  CLOUDFLARE_ACCOUNT_ID: "0123456789abcdef0123456789abcdef",
  CLOUDFLARE_API_TOKEN: "fake-cloudflare-token-with-more-than-twenty-characters"
};

function runReport(extraEnv = {}) {
  const result = spawnSync(process.execPath, [
    "--experimental-sqlite",
    "--import", helperPath,
    reportPath
  ], {
    cwd: process.cwd(),
    encoding: "utf8",
    timeout: 20000,
    env: {
      ...process.env,
      ...fakeCredentials,
      ...extraEnv
    }
  });
  assert.equal(result.error, undefined, result.error?.message);
  assert.equal(result.signal, null, result.stderr);
  return { stdout: result.stdout || "", stderr: result.stderr || "", status: result.status };
}

test("real report subprocess wires and prints all timing diagnostics using SELECT-only D1", () => {
  const { stdout, stderr, status } = runReport();
  assert.equal(status, 0, stdout + stderr);
  assert.match(stdout, /PIPELINE_TIMING id=/);
  // The current formatter's public line prefix is OUTBOUND_ATTEMPT.
  assert.match(stdout, /OUTBOUND_ATTEMPT id=/);
  assert.match(stdout, /DELIVERY_EVIDENCE id=/);
  assert.match(stdout, /LATEST_FAILED_JOB none/);
  assert.match(stdout, /PASS d1_read=complete/);
  assert.match(stderr, /FAKE_REQUEST_ASSERTIONS older_params_absent=[1-9][0-9]* cohort_params_five=2/);
  assert.doesNotMatch(stdout + stderr, /ReferenceError|TypeError/);
  for (const privateValue of [
    "private-seed-job",
    "private-seed-interpretation",
    "PRIVATE_PROVIDER_INBOUND_ID",
    "PRIVATE_PROVIDER_OUTBOUND_ID",
    "PRIVATE_MESSAGE_BODY_SENTINEL",
    "PRIVATE_REPLY_BODY_SENTINEL",
    "PRIVATE_RESULT_BODY_SENTINEL",
    "15551234567"
  ]) {
    assert.equal((stdout + stderr).includes(privateValue), false, "private value leaked: " + privateValue);
  }
});

test("timing-query failure is isolated and the main D1 report still completes", () => {
  const { stdout, stderr, status } = runReport({ FAKE_FAIL_TIMING_QUERY: "1" });
  assert.equal(status, 0, stdout + stderr);
  assert.match(stdout, /TIMING_DIAGNOSTIC unavailable reason=HTTP_503/);
  assert.match(stderr, /FAKE_REQUEST_ASSERTIONS older_params_absent=[1-9][0-9]* cohort_params_five=0/);
  assert.match(stdout, /PASS d1_read=complete/);
  assert.doesNotMatch(stdout, /d1_read=failed/);
  assert.doesNotMatch(stdout + stderr, /ReferenceError|TypeError/);
});
