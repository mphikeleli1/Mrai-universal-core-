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
  webhookUrl, webhookUrlToken: "",
  incomingWebhook: "yes", outgoingWebhook: "no"
});
const json = (value, status = 200) => new Response(JSON.stringify(value), {
  status, headers: { "Content-Type": "application/json" }
});
function baseFetch(calls, getSettings = appliedSettings) {
  return async (url, options = {}) => {
    calls.push({ url: String(url), options });
    if (String(url).includes("/workers/subdomain/")) {
      return json({ success: true, result: { subdomain: "account-subdomain" } });
    }
    if (String(url) === "https://mrai-live-test.account-subdomain.workers.dev/health") {
      return new Response("ok", { status: 200 });
    }
    if (String(url).includes("/setSettings/")) return json({ saveSettings: true });
    if (String(url).includes("/getSettings/")) return json(getSettings());
    if (String(url) === webhookUrl && options.method === "POST") {
      if (!options.headers?.Authorization) return new Response("", { status: 401 });
      if (options.headers.Authorization === "Bearer " + token) return new Response("", { status: 200 });
      return new Response("", { status: 401 });
    }
    throw new Error("unexpected request");
  };
}

test("cutover sets incoming only, requires outgoingWebhook=no, and runs three auth probes", async () => {
  const calls = [];
  let installed = null;
  let masked = null;
  const fetchImpl = baseFetch(calls);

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
  assert.equal(body.outgoingWebhook, "no");
  assert.equal(calls[3].options.method, "GET");
  const probes = calls.filter(call => call.url === webhookUrl);
  assert.equal(probes.length, 3);
  assert.ok(probes.every(call => call.options.method === "POST"));
  assert.equal(probes[0].options.headers.Authorization, undefined);
  assert.equal(probes[1].options.headers.Authorization, "Bearer invalid-cutover-probe-token");
  assert.equal(probes[2].options.headers.Authorization, "Bearer " + token);
  assert.ok(probes.every(call => JSON.parse(call.options.body).typeWebhook === "mraiCutoverProbe"));
});

test("cutover waits until exact URL, incomingWebhook=yes and outgoingWebhook=no are applied", async () => {
  const calls = [];
  let installed = null;
  let reads = 0;
  let clock = 0;
  const fetchImpl = baseFetch(calls, () => {
    reads++;
    return reads < 3 ? {
      webhookUrl: "https://old.example.com/webhook/whatsapp",
      webhookUrlToken: "", incomingWebhook: "no", outgoingWebhook: "yes"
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

test("cutover fails closed with settings_not_applied after 34 reads", async () => {
  const calls = [];
  let clock = 0;
  await assert.rejects(runGreenApiWebhookCutover({
    env,
    fetchImpl: baseFetch(calls, () => ({
      webhookUrl: "https://old.example.com/webhook/whatsapp",
      webhookUrlToken: "", incomingWebhook: "yes", outgoingWebhook: "yes"
    })),
    installSecret: () => {},
    createToken: () => token,
    maskSecret: () => {},
    now: () => clock,
    sleep: async milliseconds => { clock += milliseconds; }
  }), error => error.message === "settings_not_applied");
  assert.equal(clock, 5 * 60 * 1000 + 30 * 1000);
  assert.equal(calls.filter(call => call.url.includes("/getSettings/")).length, 34);
  assert.equal(calls.filter(call => call.url === webhookUrl).length, 0);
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

test("cutover exposes safe stage labels including webhook auth probes", async () => {
  const stages = [];
  await runGreenApiWebhookCutover({
    env, fetchImpl: baseFetch([]), installSecret: () => {}, createToken: () => token,
    maskSecret: () => {}, onStage: stage => stages.push(stage)
  });
  assert.deepEqual(stages, [
    "config", "subdomain", "health", "secret_install", "set_settings", "verify", "webhook_auth_probes"
  ]);
});

test("setSettings failure carries only its HTTP status for stage reporting", async () => {
  await assert.rejects(runGreenApiWebhookCutover({
    env,
    fetchImpl: async url => {
      if (String(url).includes("/workers/subdomain")) return json({ success: true, result: { subdomain: "account-subdomain" } });
      if (String(url).endsWith("/health")) return new Response("ok", { status: 200 });
      return json({ saveSettings: false }, 503);
    },
    installSecret: () => {}, createToken: () => token, maskSecret: () => {}
  }), error => error.httpStatus === 503);
});

test("a failed missing-token probe fails closed before other probes", async () => {
  const calls = [];
  await assert.rejects(runGreenApiWebhookCutover({
    env,
    fetchImpl: async (url, options = {}) => {
      if (String(url) === webhookUrl && options.method === "POST") {
        calls.push(options);
        return new Response("", { status: 200 });
      }
      return baseFetch([])(url, options);
    },
    installSecret: () => {}, createToken: () => token, maskSecret: () => {}
  }), error => error.message === "webhook_missing_token_probe_failed");
  assert.equal(calls.length, 1);
});
