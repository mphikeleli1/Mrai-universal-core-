import test from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { formatSafeSnapshot, readConfig, runReadOnlyWebhookSnapshot } from "../scripts/report-green-api-webhook-snapshot.js";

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
  assert.ok(output.includes("webhook_host=old.example.com"));
  assert.ok(output.includes("webhook_path=/wa/hook"));
  assert.ok(output.includes("webhook_token_configured=yes"));
  assert.ok(output.includes("incomingWebhook=yes"));
  assert.ok(output.includes("outgoingWebhook=no"));
  assert.ok(output.includes("outgoingMessageWebhook=yes"));
  assert.ok(output.includes("stateWebhook=no"));
  assert.ok(output.includes("GREEN_API_WEBHOOK_TOKEN"));
  assert.ok(output.includes("DB_SECRET"));
  assert.ok(!output.includes("DO_NOT_PRINT_WEBHOOK_TOKEN"));
  assert.ok(!output.includes("do-not-print"));
  assert.ok(!output.includes("bad name"));
  assert.ok(!output.includes('"webhookUrl"'));
  assert.ok(!output.includes("{"));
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
  assert.ok(output.includes("webhook_host=old.example.com"));
  assert.ok(output.includes("webhook_path=/old-hook"));
  assert.ok(output.includes("GREEN_API_WEBHOOK_TOKEN"));
  assert.ok(output.includes("OTHER_SECRET"));
  assert.ok(!output.includes("SENSITIVE_TOKEN_VALUE"));
  assert.ok(!output.includes("MUST_NOT_BE_PRINTED"));
  assert.ok(!output.includes("ALSO_PRIVATE"));
  assert.ok(!output.includes("green-api-api-secret-value"));
  assert.ok(!output.includes('"webhookUrl"'));
  assert.ok(!output.includes("{"));
});


test("labels a failed WhatsApp settings read and exposes only its HTTP status", async () => {
  let output = "";
  await assert.rejects(
    runReadOnlyWebhookSnapshot({
      env,
      fetchImpl: async () => new Response("PRIVATE RESPONSE BODY", { status: 403 }),
      write: value => { output += value; }
    }),
    error => error.stage === "whatsapp_settings" && error.httpStatus === 403
  );
  assert.equal(output, "");
});

test("labels a failed Cloudflare secrets read and exposes only its HTTP status", async () => {
  let calls = 0;
  let output = "";
  await assert.rejects(
    runReadOnlyWebhookSnapshot({
      env,
      fetchImpl: async () => {
        calls += 1;
        if (calls === 1) return json({ webhookUrl: "", incomingWebhook: "no", outgoingWebhook: "no" });
        return new Response("PRIVATE RESPONSE BODY", { status: 401 });
      },
      write: value => { output += value; }
    }),
    error => error.stage === "cloudflare_worker_secrets" && error.httpStatus === 401
  );
  assert.equal(calls, 2);
  assert.equal(output, "");
});

test("network failures are labelled without inventing an HTTP status", async () => {
  await assert.rejects(
    runReadOnlyWebhookSnapshot({ env, fetchImpl: async () => { throw new Error("PRIVATE"); } }),
    error => error.stage === "whatsapp_settings" && error.httpStatus === null
  );
});


test("snapshot accepts the shared Green API universal host", () => {
  for (const baseUrl of ["https://api.greenapi.com", "https://7103.api.greenapi.com"]) {
    const config = readConfig({ ...env, GREEN_API_BASE_URL: baseUrl });
    assert.equal(config.apiBase, new URL(baseUrl).origin);
  }
});

test("snapshot reports only the rejected setting name for invalid stored URL values", () => {
  for (const baseUrl of [
    " https://api.greenapi.com",
    "https://api.greenapi.com.evil.example"
  ]) {
    assert.throws(
      () => readConfig({ ...env, GREEN_API_BASE_URL: baseUrl }),
      error => error.setting === "GREEN_API_BASE_URL" &&
        !error.message.includes(baseUrl)
    );
  }
});

test("snapshot identifies other invalid stored configuration by setting name only", () => {
  assert.throws(
    () => readConfig({ ...env, GREEN_API_API_TOKEN: "short" }),
    error => error.setting === "GREEN_API_API_TOKEN" &&
      !error.message.includes("short")
  );
});

test("configuration failure output names the rejected setting without printing its value", () => {
  const script = new URL("../scripts/report-green-api-webhook-snapshot.js", import.meta.url);
  const rejectedValue = "https://api.greenapi.com.evil.example";
  const result = spawnSync(process.execPath, [script.pathname], {
    encoding: "utf8",
    env: {
      PATH: process.env.PATH,
      CLOUDFLARE_ACCOUNT_ID: env.CLOUDFLARE_ACCOUNT_ID,
      CLOUDFLARE_API_TOKEN: env.CLOUDFLARE_API_TOKEN,
      GREEN_API_INSTANCE_ID: env.GREEN_API_INSTANCE_ID,
      GREEN_API_API_TOKEN: env.GREEN_API_API_TOKEN,
      GREEN_API_BASE_URL: rejectedValue
    }
  });
  assert.equal(result.status, 1);
  assert.equal(result.stdout, "FAIL stage=configuration setting=GREEN_API_BASE_URL\\n");
  assert.ok(!result.stdout.includes(rejectedValue));
  assert.ok(!result.stderr.includes(rejectedValue));
});
