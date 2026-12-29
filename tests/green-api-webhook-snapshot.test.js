import test from "node:test";
import assert from "node:assert/strict";
import { formatSafeSnapshot, runReadOnlyWebhookSnapshot } from "../scripts/report-green-api-webhook-snapshot.js";

const env = {
  CLOUDFLARE_ACCOUNT_ID: "a".repeat(32),
  CLOUDFLARE_API_TOKEN: "cloudflare-secret-value",
  GREEN_API_INSTANCE_ID: "1234567890",
  GREEN_API_API_TOKEN: "green-api-api-secret-value",
  GREEN_API_BASE_URL: "https://api.green-api.com"
};
const json = value => new Response(JSON.stringify(value), {
  status: 200, headers: { "Content-Type": "application/json" }
});

test("safe snapshot prints only allow-listed URL metadata, webhook flags and secret names", () => {
  const output = formatSafeSnapshot({
    webhookUrl: "https://old.example.com/wa/hook?do-not-print=this",
    webhookUrlToken: "DO_NOT_PRINT_WEBHOOK_TOKEN",
    incomingWebhook: "yes", outgoingWebhook: "no",
    outgoingMessageWebhook: "yes", stateWebhook: "no"
  }, ["GREEN_API_WEBHOOK_TOKEN", "DB_SECRET", "bad name"]);
  assert.match(output, /webhook_host=old\\.example\\.com/);
  assert.match(output, /webhook_path=\\/wa\\/hook/);
  assert.match(output, /webhook_token_configured=yes/);
  assert.match(output, /incomingWebhook=yes/);
  assert.match(output, /outgoingWebhook=no/);
  assert.match(output, /outgoingMessageWebhook=yes/);
  assert.match(output, /stateWebhook=no/);
  assert.match(output, /GREEN_API_WEBHOOK_TOKEN/);
  assert.match(output, /DB_SECRET/);
  assert.doesNotMatch(output, /DO_NOT_PRINT_WEBHOOK_TOKEN|do-not-print|this/);
  assert.doesNotMatch(output, /bad name/);
  assert.doesNotMatch(output, /"webhookUrl"|\\{/);
});

test("read-only snapshot uses GET only and never writes raw provider responses", async () => {
  const calls = [];
  let output = "";
  await runReadOnlyWebhookSnapshot({
    env,
    fetchImpl: async (url, options = {}) => {
      calls.push({ url: String(url), options });
      if (String(url).includes("/getSettings/")) return json({
        webhookUrl: "https://old.example.com/old-hook",
        webhookUrlToken: "SENSITIVE_TOKEN_VALUE",
        incomingWebhook: "yes", outgoingWebhook: "yes",
        outgoingMessageWebhook: "no", stateWebhook: "no"
      });
      if (String(url).includes("/workers/scripts/mrai-live-test/secrets")) {
        return json({ success: true, result: [
          { name: "GREEN_API_WEBHOOK_TOKEN", type: "secret_text", text: "MUST_NOT_BE_PRINTED" },
          { name: "OTHER_SECRET", type: "secret_text", text: "ALSO_PRIVATE" }
        ] });
      }
      throw new Error("unexpected endpoint");
    },
    write: value => { output += value; }
  });
  assert.equal(calls.length, 2);
  assert.ok(calls.every(call => call.options.method === "GET"));
  assert.match(output, /webhook_host=old\\.example\\.com/);
  assert.match(output, /webhook_path=\\/old-hook/);
  assert.match(output, /GREEN_API_WEBHOOK_TOKEN/);
  assert.match(output, /OTHER_SECRET/);
  assert.doesNotMatch(output, /SENSITIVE_TOKEN_VALUE|MUST_NOT_BE_PRINTED|ALSO_PRIVATE|green-api-api-secret-value/);
  assert.doesNotMatch(output, /"webhookUrl"|\\{/);
});
