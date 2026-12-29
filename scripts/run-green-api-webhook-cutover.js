import { randomBytes } from "node:crypto";
import { spawnSync } from "node:child_process";
import { pathToFileURL } from "node:url";
import { GREEN_API_ALLOWED_HOST } from "./green-api-host.js";

const WORKER_NAME = "mrai-live-test";
const CLOUDFLARE_API = "https://api.cloudflare.com/client/v4";
const SETTINGS_APPLY_TIMEOUT_MS = 5 * 60 * 1000 + 30 * 1000;
const SETTINGS_POLL_INTERVAL_MS = 10 * 1000;

function readConfig(env) {
  if (typeof env.CLOUDFLARE_ACCOUNT_ID !== "string" ||
      !/^[a-f0-9]{32}$/i.test(env.CLOUDFLARE_ACCOUNT_ID) ||
      typeof env.CLOUDFLARE_API_TOKEN !== "string" || !env.CLOUDFLARE_API_TOKEN ||
      typeof env.GREEN_API_INSTANCE_ID !== "string" || !/^\d{6,20}$/.test(env.GREEN_API_INSTANCE_ID) ||
      typeof env.GREEN_API_API_TOKEN !== "string" || env.GREEN_API_API_TOKEN.length < 20 ||
      env.GREEN_API_API_TOKEN.trim() !== env.GREEN_API_API_TOKEN) throw new Error("invalid credentials");
  let base;
  try { base = new URL(env.GREEN_API_BASE_URL); } catch { throw new Error("invalid provider URL"); }
  if (base.protocol !== "https:" || base.username || base.password || base.port ||
      base.pathname !== "/" || base.search || base.hash ||
      !GREEN_API_ALLOWED_HOST.test(base.hostname)) throw new Error("invalid provider URL");
  return {
    accountId: env.CLOUDFLARE_ACCOUNT_ID, cloudflareToken: env.CLOUDFLARE_API_TOKEN,
    instanceId: env.GREEN_API_INSTANCE_ID, apiToken: env.GREEN_API_API_TOKEN, apiBase: base.origin
  };
}

async function readJson(response) {
  if (!response?.ok) throw new Error("request failed");
  const value = await response.json();
  if (!value || typeof value !== "object" || Array.isArray(value)) throw new Error("invalid response");
  return value;
}

function installWorkerSecret(token) {
  const result = spawnSync("npx", ["wrangler", "secret", "put", "GREEN_API_WEBHOOK_TOKEN", "--name", WORKER_NAME], {
    input: token, encoding: "utf8", env: process.env,
    stdio: ["pipe", "ignore", "ignore"], shell: false
  });
  if (result.error || result.status !== 0) throw new Error("secret installation failed");
}

function settingsMatch(settings, expected) {
  return settings?.webhookUrl === expected.webhookUrl &&
    settings?.incomingWebhook === expected.incomingWebhook &&
    settings?.outgoingWebhook === expected.outgoingWebhook;
}

async function verifySettingsApplied({ fetchImpl, settingsUrl, expected, now, sleep }) {
  const deadline = now() + SETTINGS_APPLY_TIMEOUT_MS;
  let lastFailure = "settings_not_applied";
  while (true) {
    try {
      const response = await fetchImpl(settingsUrl, {
        method: "GET", headers: { Accept: "application/json" },
        redirect: "error", cache: "no-store", signal: AbortSignal.timeout(5000)
      });
      const settings = await readJson(response);
      if (settingsMatch(settings, expected)) return;
      lastFailure = "settings_not_applied";
    } catch {
      lastFailure = "settings_unavailable";
    }
    const remaining = deadline - now();
    if (remaining <= 0) throw new Error(lastFailure);
    await sleep(Math.min(SETTINGS_POLL_INTERVAL_MS, remaining));
  }
}

async function applySettings({ fetchImpl, settingsUrl, settings }) {
  const response = await fetchImpl(settingsUrl, {
    method: "POST", headers: { "Content-Type": "application/json", Accept: "application/json" },
    body: JSON.stringify(settings), redirect: "error", cache: "no-store",
    signal: AbortSignal.timeout(15000)
  });
  if (!response?.ok) {
    const error = new Error("Green API setSettings failed");
    error.httpStatus = response.status;
    throw error;
  }
  const result = await readJson(response);
  if (result.saveSettings !== true) throw new Error("Green API did not confirm settings save");
}

async function verifyWebhookAuthentication({ fetchImpl, webhookUrl, token }) {
  const body = JSON.stringify({ typeWebhook: "mraiCutoverProbe" });
  const common = {
    method: "POST",
    headers: { "Content-Type": "application/json", Accept: "application/json" },
    body, redirect: "error", cache: "no-store", signal: AbortSignal.timeout(10000)
  };
  const missing = await fetchImpl(webhookUrl, common);
  if (missing.status !== 401) throw new Error("webhook_missing_token_probe_failed");
  const wrong = await fetchImpl(webhookUrl, {
    ...common, headers: { ...common.headers, Authorization: "Bearer invalid-cutover-probe-token" }
  });
  if (wrong.status !== 401) throw new Error("webhook_wrong_token_probe_failed");
  const accepted = await fetchImpl(webhookUrl, {
    ...common, headers: { ...common.headers, Authorization: "Bearer " + token }
  });
  if (accepted.status !== 200) throw new Error("webhook_valid_token_probe_failed");
}

function snapshotPreviousSettings(settings, targetWebhookUrl) {
  if (typeof settings?.webhookUrl !== "string" ||
      !["yes", "no"].includes(settings.incomingWebhook) ||
      !["yes", "no"].includes(settings.outgoingWebhook)) {
    throw new Error("previous_settings_incomplete");
  }
  const previousToken = settings.webhookUrlToken;
  if (settings.webhookUrl && typeof previousToken !== "string") {
    throw new Error("previous_webhook_token_unreadable");
  }
  if (typeof previousToken === "string" && /[*•…]/.test(previousToken)) {
    throw new Error("previous_webhook_token_masked");
  }
  if (settings.webhookUrl === targetWebhookUrl) {
    throw new Error("target_webhook_already_configured_do_not_rotate");
  }
  return {
    webhookUrl: settings.webhookUrl,
    webhookUrlToken: typeof previousToken === "string" ? previousToken : "",
    incomingWebhook: settings.incomingWebhook,
    outgoingWebhook: settings.outgoingWebhook
  };
}

export async function runGreenApiWebhookCutover({
  env = process.env, fetchImpl = fetch, installSecret = installWorkerSecret,
  createToken = () => randomBytes(36).toString("base64url"),
  maskSecret = value => process.stdout.write("::add-mask::" + value + "\n"),
  onStage = () => {},
  now = () => Date.now(),
  sleep = milliseconds => new Promise(resolve => setTimeout(resolve, milliseconds))
} = {}) {
  onStage("config");
  const config = readConfig(env);
  onStage("subdomain");
  const subdomainResponse = await fetchImpl(
    CLOUDFLARE_API + "/accounts/" + encodeURIComponent(config.accountId) + "/workers/subdomain",
    { method: "GET", headers: { Authorization: "Bearer " + config.cloudflareToken, Accept: "application/json" },
      redirect: "error", cache: "no-store", signal: AbortSignal.timeout(10000) }
  );
  const subdomainBody = await readJson(subdomainResponse);
  const subdomain = subdomainBody.success === true ? subdomainBody.result?.subdomain : null;
  if (typeof subdomain !== "string" || !/^[a-z0-9-]{1,63}$/i.test(subdomain)) {
    throw new Error("workers.dev subdomain unavailable");
  }

  const origin = "https://" + WORKER_NAME + "." + subdomain + ".workers.dev";
  const webhookUrl = origin + "/webhook/whatsapp";
  onStage("health");
  const health = await fetchImpl(origin + "/health", {
    method: "GET", redirect: "error", cache: "no-store", signal: AbortSignal.timeout(10000)
  });
  if (!health?.ok || (await health.text()).trim() !== "ok") throw new Error("worker health check failed");

  const settingsUrl = method => config.apiBase + "/waInstance" + encodeURIComponent(config.instanceId) +
    "/" + method + "/" + encodeURIComponent(config.apiToken);
  onStage("preflight_snapshot");
  const previousResponse = await fetchImpl(settingsUrl("getSettings"), {
    method: "GET", headers: { Accept: "application/json" },
    redirect: "error", cache: "no-store", signal: AbortSignal.timeout(15000)
  });
  const previousSettings = snapshotPreviousSettings(await readJson(previousResponse), webhookUrl);

  onStage("secret_install");
  const token = createToken();
  if (typeof token !== "string" || !/^[A-Za-z0-9_-]{48}$/.test(token)) throw new Error("generated token invalid");
  maskSecret(token);
  installSecret(token);

  const desiredSettings = {
    webhookUrl, webhookUrlToken: "Bearer " + token,
    incomingWebhook: "yes", outgoingWebhook: "no"
  };
  let settingsMutationAttempted = false;
  try {
    onStage("set_settings");
    settingsMutationAttempted = true;
    await applySettings({ fetchImpl, settingsUrl: settingsUrl("setSettings"), settings: desiredSettings });

    onStage("verify");
    await verifySettingsApplied({
      fetchImpl, settingsUrl: settingsUrl("getSettings"),
      expected: { webhookUrl, incomingWebhook: "yes", outgoingWebhook: "no" }, now, sleep
    });

    onStage("webhook_auth_probes");
    await verifyWebhookAuthentication({ fetchImpl, webhookUrl, token });
  } catch (error) {
    if (settingsMutationAttempted) {
      try {
        onStage("rollback");
        await applySettings({
          fetchImpl, settingsUrl: settingsUrl("setSettings"),
          settings: previousSettings
        });
        await verifySettingsApplied({
          fetchImpl, settingsUrl: settingsUrl("getSettings"),
          expected: {
            webhookUrl: previousSettings.webhookUrl,
            incomingWebhook: previousSettings.incomingWebhook,
            outgoingWebhook: previousSettings.outgoingWebhook
          }, now, sleep
        });
      } catch {
        const rollbackError = new Error("rollback_failed");
        rollbackError.cause = error;
        throw rollbackError;
      }
    }
    throw error;
  }
}

async function main() {
  let stage = "config";
  try {
    await runGreenApiWebhookCutover({ onStage: value => { stage = value; } });
    process.stdout.write("PASS\n");
  } catch (error) {
    const status = Number.isInteger(error?.httpStatus) ? " status=" + error.httpStatus : "";
    const safeReasons = [
      "webhook_missing_token_probe_failed", "webhook_wrong_token_probe_failed",
      "webhook_valid_token_probe_failed", "previous_settings_incomplete",
      "previous_webhook_token_unreadable", "previous_webhook_token_masked",
      "target_webhook_already_configured_do_not_rotate", "rollback_failed",
      "settings_not_applied", "settings_unavailable"
    ];
    const safeFailure = safeReasons.includes(error?.message) ? " reason=" + error.message : "";
    process.stdout.write("FAIL stage=" + stage + status + safeFailure + "\n");
    process.exitCode = 1;
  }
}
if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) await main();
