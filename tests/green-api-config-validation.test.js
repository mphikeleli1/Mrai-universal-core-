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

test("Green API deploy validation accepts universal and four-digit instance hosts", () => {
  for (const baseUrl of [
    "https://7107.api.greenapi.com",
    "https://7103.api.green-api.com",
    "https://api.greenapi.com"
  ]) {
    const result = run({ ...valid, GREEN_API_BASE_URL: baseUrl });
    assert.equal(result.status, 0, baseUrl + ": " + result.stderr);
  }
});

test("Green API deploy validation rejects malformed and lookalike hosts", () => {
  const rejected = [
    "https://7107.api.greenapi.com.evil.com",
    "https://evil7107.api.greenapi.com",
    "https://7107.api.greenapi.co",
    "https://api.greenapi.com.attacker.net",
    "http://7107.api.greenapi.com",
    "https://7107.api.greenapi.com:8443",
    "https://user@7107.api.greenapi.com",
    "https://7107.api.greenapi.com/path",
    "https://7107.api.greenapi.com?x=1",
    "https://7107.api.greenapi.com#fragment",
    "https://123.api.greenapi.com",
    "https://12345.api.greenapi.com"
  ];
  for (const baseUrl of rejected) {
    const result = run({ ...valid, GREEN_API_BASE_URL: baseUrl });
    assert.notEqual(result.status, 0, baseUrl);
  }
});

test("Green API deploy validation rejects malformed instance IDs", () => {
  assert.notEqual(run({ ...valid, GREEN_API_INSTANCE_ID: "not-numeric" }).status, 0);
});
