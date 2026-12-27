import test from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";

const script = new URL("../scripts/validate-green-api-config.js", import.meta.url);

function run(env) {
  return spawnSync(process.execPath, [script.pathname], {
    encoding: "utf8",
    env: { PATH: process.env.PATH, ...env }
  });
}

const valid = {
  GREEN_API_INSTANCE_ID: "1234567890",
  GREEN_API_API_TOKEN: "api-token-value-that-is-long-enough",
  GREEN_API_BASE_URL: "https://api.green-api.com"
};

test("Green API deploy validation needs only the three connection credentials", () => {
  const result = run(valid);
  assert.equal(result.status, 0);
  assert.match(result.stdout, /Green API configuration validation: PASS/);
});

test("Green API deploy validation does not require a manually supplied webhook token", () => {
  const result = run(valid);
  assert.equal(result.status, 0);
  assert.doesNotMatch(result.stdout + result.stderr, /WEBHOOK_TOKEN|webhook token/);
});

test("Green API deploy validation still rejects malformed instance IDs and API URLs", () => {
  assert.notEqual(run({ ...valid, GREEN_API_INSTANCE_ID: "not-numeric" }).status, 0);
  assert.notEqual(run({ ...valid, GREEN_API_BASE_URL: "http://api.green-api.com" }).status, 0);
});
