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
const previousSettings = () => ({
  webhookUrl: "",
  webhookUrlToken: "",
  incomingWebhook: "yes", outgoingWebhook: "no"
});
const desiredSettings = () => ({
  webhookUrl, webhookUrlToken: "Bearer " + token,
  incomingWebhook: "yes", outgoingWebhook: "no"
});
const json = (value, status = 200) => new Response(JSON.stringify(value), {
  status, headers: { "Content-Type": "application/json" }
});

function baseFetch(calls, options = {}) {
  let current = previousSettings();
  let initialRead = true;
  let desiredReads = 0;
  return async (url, request = {}) => {
    calls.push({ url: String(url), options: request });
    if (String(url).includes("/workers/subdomain")) {
      return json({ success: true, result: { subdomain: "account-subdomain" } });
    }
    if (String(url) === "https://mrai-live-test.account-subdomain.workers.dev/health") {
      return new Response("ok", { status: 200 });
    }
    if (String(url).includes("/getSettings/")) {
      if (initialRead) {
        initialRead = false;
        return json(previousSettings());
      }
      if (options.staleUntilRollback && current.webhookUrl === webhookUrl) {
        desiredReads++;
        return json(previousSettings());
      }
      if (options.delayDesired && current.webhookUrl === webhookUrl) {
        desiredReads++;
        if (desiredReads < 3) return json(previousSettings());
      }
      return json(current);
    }
    if (String(url).includes("/setSettings/")) {
      const body = JSON.parse(request.body);
      if (body.webhookUrl === webhookUrl) {
        if (options.rejectDesiredSave) return json({ saveSettings: false });
        if (!options.staleUntilRollback) current = body;
      } else {
        current = body;
      }
      return json({ saveSettings: true });
    }
    if (String(url) === webhookUrl && request.method === "POST") {
      if (options.failMissingProbe && !request.headers?.Authorization) return new Response("", { status: 200 });
      if (!request.headers?.Authorization) return new Response("", { status: 401 });
      if (request.headers.Authorization === "Bearer " + token) return new Response("", { status: 200 });
      return new Response("", { status: 401 });
    }
    throw new Error("unexpected request");
  };
}

test("cutover sets incoming only, requires outgoingWebhook=no, probes auth and snapshots previous settings", async () => {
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
  assert.equal(calls[2].options.method, "GET");
  assert.match(calls[2].url, /\/getSettings\//);
  const setCall = calls.find(call => call.url.includes("/setSettings/"));
  assert.equal(setCall.options.method, "POST");
  const body = JSON.parse(setCall.options.body);
  assert.deepEqual(Object.keys(body).sort(), [
    "incomingWebhook", "outgoingWebhook", "webhookUrl", "webhookUrlToken"
  ]);
  assert.equal(body.webhookUrl, webhookUrl);
  assert.equal(body.webhookUrlToken, "Bearer " + token);
  assert.equal(body.incomingWebhook, "yes");
  assert.equal(body.outgoingWebhook, "no");
  const probes = calls.filter(call => call.url === webhookUrl);
  assert.equal(probes.length, 3);
  assert.ok(probes.every(call => call.options.method === "POST"));
  assert.equal(probes[0].options.headers.Authorization, undefined);
  assert.equal(probes[1].options.headers.Authorization, "Bearer invalid-cutover-probe-token");
  assert.equal(probes[2].options.headers.Authorization, "Bearer " + token);
  assert.ok(probes.every(call => JSON.parse(call.options.body).typeWebhook === "mraiCutoverProbe"));
});

test("cutover waits until exact URL and incoming=yes/outgoing=no are applied", async () => {
  const calls = [];
  let clock = 0;
  const fetchImpl = baseFetch(calls, { delayDesired: true });
  await runGreenApiWebhookCutover({
    env, fetchImpl, createToken: () => token,
    installSecret: () => {}, maskSecret: () => {},
    now: () => clock, sleep: async ms => { clock += ms; }
  });
  assert.equal(clock, 20000);
});

test("preflight refuses an already-configured target instead of rotating its live token", async () => {
  const calls = [];
  let installed = false;
  const fetchImpl = async (url, request = {}) => {
    calls.push({ url: String(url), options: request });
    if (String(url).includes("/workers/subdomain")) return json({ success: true, result: { subdomain: "account-subdomain" } });
    if (String(url).endsWith("/health")) return new Response("ok", { status: 200 });
    if (String(url).includes("/getSettings/")) return json({
      webhookUrl, webhookUrlToken: "existing-token", incomingWebhook: "yes", outgoingWebhook: "no"
    });
    throw new Error("unexpected request");
  };
  await assert.rejects(runGreenApiWebhookCutover({
    env, fetchImpl, installSecret: () => { installed = true; },
    createToken: () => token, maskSecret: () => {}
  }), error => error.message === "existing_webhook_configured_manual_review_required");
  assert.equal(installed, false);
  assert.equal(calls.filter(call => call.options.method === "POST").length, 0);
});


test("preflight refuses any existing webhook target before rotating the Worker token", async () => {
  let installed = false;
  const fetchImpl = async url => {
    if (String(url).includes("/workers/subdomain")) return json({ success: true, result: { subdomain: "account-subdomain" } });
    if (String(url).endsWith("/health")) return new Response("ok", { status: 200 });
    return json({
      webhookUrl: "https://old-worker.example.com/webhook",
      webhookUrlToken: "previous-token-value", incomingWebhook: "yes", outgoingWebhook: "yes"
    });
  };
  await assert.rejects(runGreenApiWebhookCutover({
    env, fetchImpl, installSecret: () => { installed = true; },
    createToken: () => token, maskSecret: () => {}
  }), error => error.message === "existing_webhook_configured_manual_review_required");
  assert.equal(installed, false);
});

test("preflight refuses a masked prior token before changing anything", async () => {
  let installed = false;
  const fetchImpl = async url => {
    if (String(url).includes("/workers/subdomain")) return json({ success: true, result: { subdomain: "account-subdomain" } });
    if (String(url).endsWith("/health")) return new Response("ok", { status: 200 });
    return json({
      webhookUrl: "https://old-worker.example.com/webhook",
      webhookUrlToken: "********", incomingWebhook: "yes", outgoingWebhook: "no"
    });
  };
  await assert.rejects(runGreenApiWebhookCutover({
    env, fetchImpl, installSecret: () => { installed = true; },
    createToken: () => token, maskSecret: () => {}
  }), error => error.message === "previous_webhook_token_masked");
  assert.equal(installed, false);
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
    createToken: () => token, maskSecret: () => {}
  }));
  assert.equal(calls.length, 1);
  assert.equal(installed, false);
});

test("unhealthy public endpoint stops before installing a token or changing Green API settings", async () => {
  const calls = [];
  let installed = false;
  await assert.rejects(runGreenApiWebhookCutover({
    env,
    fetchImpl: async url => {
      calls.push(String(url));
      if (String(url).includes("/workers/subdomain")) return json({ success: true, result: { subdomain: "account-subdomain" } });
      return new Response("not healthy", { status: 404 });
    },
    installSecret: () => { installed = true; },
    createToken: () => token, maskSecret: () => {}
  }));
  assert.equal(calls.length, 2);
  assert.equal(installed, false);
});

test("cutover fails closed with settings_not_applied after 34 reads and restores prior settings", async () => {
  const calls = [];
  let clock = 0;
  const fetchImpl = baseFetch(calls, { staleUntilRollback: true });
  await assert.rejects(runGreenApiWebhookCutover({
    env, fetchImpl, installSecret: () => {}, createToken: () => token, maskSecret: () => {},
    now: () => clock, sleep: async ms => { clock += ms; }
  }), error => error.message === "settings_not_applied");
  assert.equal(clock, 5 * 60 * 1000 + 30 * 1000);
  assert.equal(calls.filter(call => call.url.includes("/getSettings/")).length, 36);
  const setCalls = calls.filter(call => call.url.includes("/setSettings/"));
  assert.equal(setCalls.length, 2);
  assert.equal(JSON.parse(setCalls[1].options.body).webhookUrl, "");
});

test("setSettings rejected save triggers restoration of prior settings", async () => {
  const calls = [];
  const fetchImpl = baseFetch(calls, { rejectDesiredSave: true });
  await assert.rejects(runGreenApiWebhookCutover({
    env, fetchImpl, installSecret: () => {}, createToken: () => token, maskSecret: () => {}
  }), error => error.message === "Green API did not confirm settings save");
  const setCalls = calls.filter(call => call.url.includes("/setSettings/"));
  assert.equal(setCalls.length, 2);
  assert.equal(JSON.parse(setCalls[1].options.body).webhookUrl, previousSettings().webhookUrl);
});

test("failed missing-token probe restores the previous Green API settings", async () => {
  const calls = [];
  const fetchImpl = baseFetch(calls, { failMissingProbe: true });
  await assert.rejects(runGreenApiWebhookCutover({
    env, fetchImpl, installSecret: () => {}, createToken: () => token, maskSecret: () => {}
  }), error => error.message === "webhook_missing_token_probe_failed");
  const setCalls = calls.filter(call => call.url.includes("/setSettings/"));
  assert.equal(setCalls.length, 2);
  assert.equal(JSON.parse(setCalls[1].options.body).webhookUrl, previousSettings().webhookUrl);
});

test("cutover exposes safe stage labels including snapshot, probes and rollback", async () => {
  const stages = [];
  await runGreenApiWebhookCutover({
    env, fetchImpl: baseFetch([]), installSecret: () => {}, createToken: () => token,
    maskSecret: () => {}, onStage: stage => stages.push(stage)
  });
  assert.deepEqual(stages, [
    "config", "subdomain", "health", "preflight_snapshot", "secret_install",
    "set_settings", "verify", "webhook_auth_probes"
  ]);
});
