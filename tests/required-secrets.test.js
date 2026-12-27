import test from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { readFileSync } from "node:fs";

const script = new URL("../scripts/check-required-secrets.js", import.meta.url);

function runCheck(names, env) {
  return spawnSync(process.execPath, [script.pathname, ...names], {
    encoding: "utf8",
    env: { PATH: process.env.PATH, ...env }
  });
}

test("required secret check passes and reports names only", () => {
  const result = runCheck(
    ["CLOUDFLARE_ACCOUNT_ID", "CLOUDFLARE_API_TOKEN", "ALPHA_SECRET"],
    {
      CLOUDFLARE_ACCOUNT_ID: "0123456789abcdef0123456789abcdef",
      CLOUDFLARE_API_TOKEN: "a-valid-token-value-over-twenty",
      ALPHA_SECRET: "alpha-sensitive-value"
    }
  );
  assert.equal(result.status, 0);
  assert.match(result.stdout, /CLOUDFLARE_ACCOUNT_ID: PASS/);
  assert.match(result.stdout, /CLOUDFLARE_API_TOKEN: PASS/);
  assert.match(result.stdout, /ALPHA_SECRET: PASS/);
  assert.doesNotMatch(result.stdout + result.stderr, /alpha-sensitive-value|a-valid-token-value/);
});

test("required secret check distinguishes missing values", () => {
  const result = runCheck(["MISSING_SECRET", "EMPTY_SECRET"], { EMPTY_SECRET: "" });
  assert.equal(result.status, 1);
  assert.match(result.stdout, /MISSING_SECRET: MISSING/);
  assert.match(result.stdout, /EMPTY_SECRET: MISSING/);
  assert.match(result.stderr, /Missing secrets: MISSING_SECRET, EMPTY_SECRET/);
  assert.match(result.stderr, /environment name is exactly mrai-live/);
});

test("required secret check rejects malformed Cloudflare credentials without exposing values", () => {
  const badAccount = "not-a-32-character-account-id";
  const shortToken = "too-short-token";
  const result = runCheck(
    ["CLOUDFLARE_ACCOUNT_ID", "CLOUDFLARE_API_TOKEN"],
    { CLOUDFLARE_ACCOUNT_ID: badAccount, CLOUDFLARE_API_TOKEN: shortToken }
  );
  assert.equal(result.status, 1);
  assert.match(result.stdout, /CLOUDFLARE_ACCOUNT_ID: MALFORMED/);
  assert.match(result.stdout, /CLOUDFLARE_API_TOKEN: MALFORMED/);
  assert.match(result.stderr, /Malformed secrets: CLOUDFLARE_ACCOUNT_ID, CLOUDFLARE_API_TOKEN/);
  assert.doesNotMatch(result.stdout + result.stderr, new RegExp(badAccount));
  assert.doesNotMatch(result.stdout + result.stderr, new RegExp(shortToken));
});

test("required secret check refuses the legacy Zweepee Cloudflare account ID", () => {
  const result = runCheck(
    ["CLOUDFLARE_ACCOUNT_ID"],
    { CLOUDFLARE_ACCOUNT_ID: "afaaee91a3dc92ff6240c7f3a6643308" }
  );
  assert.equal(result.status, 1);
  assert.match(result.stdout, /CLOUDFLARE_ACCOUNT_ID: REFUSED/);
  assert.match(result.stderr, /Refused legacy account: CLOUDFLARE_ACCOUNT_ID/);
  assert.doesNotMatch(result.stdout + result.stderr, /afaaee91a3dc92ff6240c7f3a6643308/);
});

test("required secret check rejects invalid secret-name arguments", () => {
  const result = runCheck(["CLOUDFLARE_API_TOKEN;echo-bad"], {});
  assert.equal(result.status, 2);
  assert.match(result.stderr, /names are missing or invalid/);
});

test("all live workflow jobs bind secret access to the protected environment", () => {
  const workflowPaths = [
    "../.github/workflows/live-apply-reviewed-sql.yml",
    "../.github/workflows/live-create-database.yml",
    "../.github/workflows/live-deploy-worker.yml",
    "../.github/workflows/live-emergency-stop.yml",
    "../.github/workflows/live-provision-test-routes.yml",
    "../.github/workflows/live-set-flags.yml"
  ];

  for (const relativePath of workflowPaths) {
    const workflow = readFileSync(new URL(relativePath, import.meta.url), "utf8");
    const jobsStart = workflow.indexOf("\njobs:\n");
    assert.notEqual(jobsStart, -1, relativePath + " must declare jobs");
    const jobsSection = workflow.slice(jobsStart + 7);
    const starts = [...jobsSection.matchAll(/^  ([A-Za-z0-9_-]+):\s*$/gm)];
    assert.ok(starts.length > 0, relativePath + " must contain jobs");

    for (let index = 0; index < starts.length; index++) {
      const start = starts[index].index;
      const end = index + 1 < starts.length ? starts[index + 1].index : jobsSection.length;
      const block = jobsSection.slice(start, end);
      const jobName = starts[index][1];
      const hasEnvironment = /^    environment:\s*\S+/m.test(block);

      if (!hasEnvironment) {
        assert.doesNotMatch(block, /\$\{\{\s*secrets\./, relativePath + " job " + jobName + " must not reference secrets without an environment");
        continue;
      }

      const stepStarts = block.split("\n").filter(line => /^      - /.test(line));
      const checkoutIndex = stepStarts.findIndex(line => line.includes("actions/checkout@"));
      assert.notEqual(checkoutIndex, -1, relativePath + " job " + jobName + " must checkout first");
      assert.equal(
        stepStarts[checkoutIndex + 1],
        "      - name: Verify required environment secrets are present",
        relativePath + " job " + jobName + " must check secrets immediately after checkout"
      );
    }
  }
});

test("isolated live secret diagnostic is dispatch-only, protected, and performs no external calls", () => {
  const workflow = readFileSync(
    new URL("../.github/workflows/live-check-secrets.yml", import.meta.url),
    "utf8"
  );

  assert.match(workflow, /^on:\n  workflow_dispatch:\s*$/m);
  assert.match(workflow, /^permissions:\n  contents: read\s*$/m);
  assert.match(workflow, /^    environment: mrai-live\s*$/m);
  assert.match(workflow, /actions\/checkout@/);
  assert.match(workflow, /actions\/setup-node@/);
  assert.match(workflow, /node scripts\/check-required-secrets\.js/);
  assert.doesNotMatch(workflow, /wrangler|curl |wget |fetch\(/i);
  for (const name of [
    "MRAI_TEST_CHAT_ID_1",
    "MRAI_MASTER_SECRET_V1",
    "MRAI_MASTER_SECRET_V2",
    "MRAI_MASTER_SECRET_V3",
    "CLOUDFLARE_ACCOUNT_ID",
    "CLOUDFLARE_API_TOKEN"
  ]) {
    assert.ok(workflow.includes(name + ": ${{ secrets." + name + " }}"));
  }
});
