import test from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";

const script = new URL("../scripts/check-required-secrets.js", import.meta.url);

test("required secret check passes and reports names only", () => {
  const result = spawnSync(process.execPath, [script.pathname, "ALPHA_SECRET", "BETA_SECRET"], {
    encoding: "utf8",
    env: { PATH: process.env.PATH, ALPHA_SECRET: "alpha-sensitive-value", BETA_SECRET: "beta-sensitive-value" }
  });
  assert.equal(result.status, 0);
  assert.match(result.stdout, /ALPHA_SECRET: PASS/);
  assert.match(result.stdout, /BETA_SECRET: PASS/);
  assert.doesNotMatch(result.stdout + result.stderr, /alpha-sensitive-value|beta-sensitive-value/);
});

test("required secret check fails closed for missing and empty values", () => {
  const result = spawnSync(process.execPath, [script.pathname, "MISSING_SECRET", "EMPTY_SECRET"], {
    encoding: "utf8",
    env: { PATH: process.env.PATH, EMPTY_SECRET: "" }
  });
  assert.equal(result.status, 1);
  assert.match(result.stdout, /MISSING_SECRET: FAIL/);
  assert.match(result.stdout, /EMPTY_SECRET: FAIL/);
  assert.match(result.stderr, /Missing required secrets: MISSING_SECRET, EMPTY_SECRET/);
  assert.doesNotMatch(result.stdout + result.stderr, /undefined|null|length/i);
});

test("required secret check rejects invalid secret-name arguments", () => {
  const result = spawnSync(process.execPath, [script.pathname, "CLOUDFLARE_API_TOKEN;echo-bad"], {
    encoding: "utf8",
    env: { PATH: process.env.PATH }
  });
  assert.equal(result.status, 2);
  assert.match(result.stderr, /names are missing or invalid/);
});
