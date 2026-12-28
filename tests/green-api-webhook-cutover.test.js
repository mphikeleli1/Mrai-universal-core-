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
const webhookUrl = "https://mrai-live-test.account-subdomain.workers.dev/webhook/whatsapp";
const appliedSettings = () => ({
  webhookUrl, webhookUrlToken: "Bearer " + token,
  incomingWebhook: "yes", outgoingWebhook: "yes"
});
const json = (value, status = 200) => new Response(JSON.stringify(value), {
  status, headers: { "Content-Type": "application/json" }
});
function baseFetch(calls, getSettings) {
  return async (url, options = {}) => {
    calls.push({ url: String(url), options });
    if (String(url).includes("/workers/subdomain")) {
      return json({ success: true, result: { subdomain: "account-subdomain" } });
    }
    if (String(url) === "https://mrai-live-test.account-subdomain.workers.dev/health") {
      return new Response("ok", { status: 200 });
    }
    if (String(url).includes("/setSettings/")) return json({ saveSettings: true });
    if (String(url).includes("/getSettings/")) return json(getSettings());
    throw new Error("unexpected request");
  };
}

test("cutover resolves subdomain, health-checks first, installs masked token and verifies applied settings", async () => {
  const calls = [];
  let installed = null;
  let masked = null;
  const fetchImpl = baseFetch(calls, appliedSettings);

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
  assert.equal(body.webhookUrl, webhookUrl);
  assert.equal(body.webhookUrlToken, "Bearer " + token);
  assert.equal(body.incomingWebhook, "yes");
  assert.equal(body.outgoingWebhook, "yes");
  assert.equal(calls[3].options.method, "GET");
});

test("cutover waits for Green API settings to finish applying before passing verification", async () => {
  const calls = [];
  let installed = null;
  let reads = 0;
  let clock = 0;
  const fetchImpl = baseFetch(calls, () => {
    reads++;
    return reads < 3 ? {
      webhookUrl: "https://old.example.com/webhook/whatsapp",
      webhookUrlToken: "", incomingWebhook: "no", outgoingWebhook: "no"
    } : appliedSettings();
  });
  await runGreenApiWebhookCutover({
    env, fetchImpl, createToken: () => token,
    installSecret: value => { installed = value; },
    maskSecret: () => {},
    now: () => clock,
    sleep: async milliseconds => { clock += milliseconds; }
  });
  assert.equal(installed, token);
  assert.equal(reads, 3);
  assert.equal(clock, 20000);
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

test("cutover fails closed when GetSettings never confirms the exact webhook configuration", async () => {
  const calls = [];
  let clock = 0;
  await assert.rejects(runGreenApiWebhookCutover({
    env,
    fetchImpl: baseFetch(calls, () => ({
      webhookUrl: "https://old.example.com/webhook/whatsapp",
      webhookUrlToken: "", incomingWebhook: "no", outgoingWebhook: "no"
    })),
    installSecret: () => {},
    createToken: () => token,
    maskSecret: () => {},
    now: () => clock,
    sleep: async milliseconds => { clock += milliseconds; }
  }));
  assert.equal(clock, 5 * 60 * 1000 + 30 * 1000);
  assert.equal(calls.filter(call => call.url.includes("/getSettings/")).length, 34);
});

test("setSettings must explicitly confirm that settings were saved", async () => {
  const calls = [];
  const fetchImpl = async (url, options = {}) => {
    calls.push(String(url));
    if (String(url).includes("/workers/subdomain")) return json({ success: true, result: { subdomain: "account-subdomain" } });
    if (String(url).endsWith("/health")) return new Response("ok", { status: 200 });
    if (String(url).includes("/setSettings/")) return json({ saveSettings: false });
    throw new Error("getSettings must not be called");
  };
  await assert.rejects(runGreenApiWebhookCutover({
    env, fetchImpl, installSecret: () => {}, createToken: () => token, maskSecret: () => {}
  }));
  assert.equal(calls.length, 3);
});

test("cutover exposes only safe stage labels for the protected runner", async () => {
  const stages = [];
  await runGreenApiWebhookCutover({
    env,
    fetchImpl: baseFetch([], appliedSettings),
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
