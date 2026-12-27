import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

const deploy = readFileSync(new URL("../.github/workflows/live-deploy-worker.yml", import.meta.url), "utf8");
const check = readFileSync(new URL("../.github/workflows/live-check-green-api.yml", import.meta.url), "utf8");
const checker = readFileSync(new URL("../scripts/check-green-api-credentials.js", import.meta.url), "utf8");
const flagWorkflow = readFileSync(new URL("../.github/workflows/live-set-flags.yml", import.meta.url), "utf8");
const validator = readFileSync(new URL("../scripts/validate-green-api-config.js", import.meta.url), "utf8");

test("isolated Worker deployment requires only the three Green API connection secrets", () => {
  for (const name of ["GREEN_API_INSTANCE_ID", "GREEN_API_API_TOKEN", "GREEN_API_BASE_URL"]) {
    assert.ok(deploy.includes(name + ": $" + "{{ secrets." + name + " }}"));
    assert.ok(deploy.includes("secret put " + name + " --config"));
  }
  assert.doesNotMatch(deploy, /GREEN_API_WEBHOOK_TOKEN:\s*\$\{\{\s*secrets\./);
  assert.match(deploy, /randomBytes\(36\)\.toString\("base64url"\)/);
  assert.match(deploy, /test "\$\{#token\}" -eq 48/);
  assert.match(deploy, /::add-mask::/);
  assert.ok(deploy.includes("printf '::add-mask::%s\\n' \"$token\""), "mask command must use a real newline escape");
  assert.match(deploy, /npx wrangler secret list --format json --config/);
  assert.match(deploy, /secrets\.some\(\(entry\) => entry\.name === "GREEN_API_WEBHOOK_TOKEN"\)/);
  assert.match(deploy, /if \[ "\$token_status" = "present" \]; then[\s\S]*?preserving it\./);
  assert.match(deploy, /elif \[ "\$token_status" = "absent" \]; then[\s\S]*?randomBytes\(36\)/);
  assert.match(deploy, /printf '%s' "\$token" \| npx wrangler secret put GREEN_API_WEBHOOK_TOKEN/);
  assert.ok(deploy.indexOf("npx wrangler secret list") < deploy.indexOf("randomBytes(36)"), "existing secret must be checked before generating a token");
  assert.doesNotMatch(deploy, /check-required-secrets\.js[^\n]*GREEN_API_WEBHOOK_TOKEN/);
});

test("read-only Green API credential workflow is dispatch-only and protected", () => {
  assert.match(check, /^on:\n  workflow_dispatch:\s*$/m);
  assert.match(check, /^permissions:\n  contents: read\s*$/m);
  assert.match(check, /^    environment: mrai-live\s*$/m);
  assert.match(check, /if: github\.ref == 'refs\/heads\/main'/);
  assert.match(check, /Verify required environment secrets are present/);
  assert.match(check, /check-required-secrets\.js GREEN_API_INSTANCE_ID GREEN_API_API_TOKEN GREEN_API_BASE_URL/);
  assert.match(check, /check-green-api-credentials\.js/);
  assert.doesNotMatch(check, /GREEN_API_WEBHOOK_TOKEN|wrangler|SetSettings/);
});

test("credential checker uses only GET GetSettings, rejects redirects and suppresses credential-bearing output", () => {
  assert.match(checker, /"GET"/);
  assert.match(checker, /redirect: "error"/);
  assert.match(checker, /\/getSettings\//);
  assert.doesNotMatch(checker, /setSettings|console\.log|process\.stdout\.write\([^\n]*(apiToken|instanceId)/i);
});

test("flag changes preserve the generated Worker webhook token and no longer require a GitHub token secret", () => {
  assert.doesNotMatch(flagWorkflow, /GREEN_API_WEBHOOK_TOKEN/);
  assert.doesNotMatch(validator, /GREEN_API_WEBHOOK_TOKEN|webhook token/);
});
