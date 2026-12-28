import test from "node:test";
import assert from "node:assert/strict";
import { runGreenApiWebhookCutover } from "../scripts/run-green-api-webhook-cutover.js";

const env = {
  CLOUDFLARE_ACCOUNT_ID: "a".repeat(32),
  CLOUDFLARE_API_TOKEN: "cloudflare-test-token",
  GREEN_API_INSTANCE_ID: "1234567890",
  GREEN_API_API_TOKEN: "green-api-test-token-value",
  GREEN_API_BASE_URL: "https://api.green-api.com"
};
const token = "T".repeat(48);
const json = (value, status = 200) => new Response(JSON.stringify(value), {
  status, headers: { "Content-Type": "application/json" }
});

test("cutover resolves subdomain, health-checks first, installs masked token and sends only approved settings", async () => {
  const calls = [];
  let installed = null;
  let masked = null;
  const fetchImpl = async (url, options = {}) => {
    calls.push({ url: String(url), options });
    if (String(url).includes("/workers/subdomain")) {
      return json({ success: true, result: { subdomain: "account-subdomain" } });
    }
    if (String(url) === "https://mrai-live-test.account-subdomain.workers.dev/health") {
      return new Response("ok", { status: 200 });
    }
    if (String(url).includes("/setSettings/")) return json({ saveSettings: true });
    if (String(url).includes("/getSettings/")) {
      return json({ webhookUrl: "https://mrai-live-test.account-subdomain.workers.dev/webhook/whatsapp",
        webhookUrlToken: "masked" });
    }
    throw new Error("unexpected request");
  };

  await runGreenApiWebhookCutover({
    env, fetchImpl, createToken: () => token,
    installSecret: value => { installed = value; },
    maskSecret: value => { masked = value; }
  });

  assert.equal(installed, token);
  assert.equal(masked, token);
  assert.match(calls[0].url, /\/workers\/subdomain$/);
  assert.equal(calls[1].url, "https://mrai-live-test.account-subdomain.workers.dev/health");
  assert.equal(calls[2].options.method, "POST");
  const body = JSON.parse(calls[2].options.body);
  assert.deepEqual(Object.keys(body).sort(), [
    "incomingWebhook", "outgoingWebhook", "webhookUrl", "webhookUrlToken"
  ]);
  assert.equal(body.webhookUrl, "https://mrai-live-test.account-subdomain.workers.dev/webhook/whatsapp");
  assert.equal(body.webhookUrlToken, "Bearer " + token);
  assert.equal(body.incomingWebhook, "yes");
  assert.equal(body.outgoingWebhook, "yes");
  assert.equal(calls[3].options.method, "GET");
});

test("subdomain permission failure stops before health, secret installation or Green API mutation", async () => {
  const calls = [];
  let installed = false;
  await assert.rejects(runGreenApiWebhookCutover({
    env,
    fetchImpl: async url => {
      calls.push(String(url));
      return json({ success: false, errors: [{ code: 9109 }] }, 403);
    },
    installSecret: () => { installed = true; },
    createToken: () => token,
    maskSecret: () => {}
  }));
  assert.equal(calls.length, 1);
  assert.match(calls[0], /\/workers\/subdomain$/);
  assert.equal(installed, false);
});

test("unhealthy public endpoint stops before installing a token or changing Green API settings", async () => {
  const calls = [];
  let installed = false;
  await assert.rejects(runGreenApiWebhookCutover({
    env,
    fetchImpl: async url => {
      calls.push(String(url));
      if (String(url).includes("/workers/subdomain")) {
        return json({ success: true, result: { subdomain: "account-subdomain" } });
      }
      return new Response("not healthy", { status: 404 });
    },
    installSecret: () => { installed = true; },
    createToken: () => token,
    maskSecret: () => {}
  }));
  assert.equal(calls.length, 2);
  assert.equal(installed, false);
});

test("cutover fails if GetSettings does not confirm the exact webhook host and path", async () => {
  const calls = [];
  await assert.rejects(runGreenApiWebhookCutover({
    env,
    fetchImpl: async (url, options = {}) => {
      calls.push(String(url));
      if (String(url).includes("/workers/subdomain")) {
        return json({ success: true, result: { subdomain: "account-subdomain" } });
      }
      if (String(url).endsWith("/health")) return new Response("ok", { status: 200 });
      if (String(url).includes("/setSettings/")) return json({ saveSettings: true });
      return json({ webhookUrl: "https://old.example.com/webhook/whatsapp" });
    },
    installSecret: () => {},
    createToken: () => token,
    maskSecret: () => {}
  }));
  assert.equal(calls.length, 4);
});


test("cutover exposes only safe stage labels for the protected runner", async () => {
  const stages = [];
  await runGreenApiWebhookCutover({
    env,
    fetchImpl: async url => {
      if (String(url).includes("/workers/subdomain")) return json({ success: true, result: { subdomain: "account-subdomain" } });
      if (String(url).endsWith("/health")) return new Response("ok", { status: 200 });
      if (String(url).includes("/setSettings/")) return json({ saveSettings: true });
      return json({ webhookUrl: "https://mrai-live-test.account-subdomain.workers.dev/webhook/whatsapp" });
    },
    installSecret: () => {},
    createToken: () => token,
    maskSecret: () => {},
    onStage: stage => stages.push(stage)
  });
  assert.deepEqual(stages, ["config", "subdomain", "health", "secret_install", "set_settings", "verify"]);
});

test("setSettings failure carries only its HTTP status for stage reporting", async () => {
  await assert.rejects(runGreenApiWebhookCutover({
    env,
    fetchImpl: async url => {
      if (String(url).includes("/workers/subdomain")) return json({ success: true, result: { subdomain: "account-subdomain" } });
      if (String(url).endsWith("/health")) return new Response("ok", { status: 200 });
      return json({ saveSettings: false }, 503);
    },
    installSecret: () => {},
    createToken: () => token,
    maskSecret: () => {}
  }), error => error.httpStatus === 503);
});
