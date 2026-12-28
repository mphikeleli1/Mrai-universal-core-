import { randomBytes } from "node:crypto";
import { spawnSync } from "node:child_process";
import { pathToFileURL } from "node:url";
import { GREEN_API_ALLOWED_HOST } from "./green-api-host.js";

const WORKER_NAME = "mrai-live-test";
const CLOUDFLARE_API = "https://api.cloudflare.com/client/v4";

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

export async function runGreenApiWebhookCutover({
  env = process.env, fetchImpl = fetch, installSecret = installWorkerSecret,
  createToken = () => randomBytes(36).toString("base64url"),
  maskSecret = value => process.stdout.write("::add-mask::" + value + "\n"),
  onStage = () => {}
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
  onStage("health");
  const health = await fetchImpl(origin + "/health", {
    method: "GET", redirect: "error", cache: "no-store", signal: AbortSignal.timeout(10000)
  });
  if (!health?.ok || (await health.text()).trim() !== "ok") throw new Error("worker health check failed");

  onStage("secret_install");
  const token = createToken();
  if (typeof token !== "string" || !/^[A-Za-z0-9_-]{48}$/.test(token)) throw new Error("generated token invalid");
  maskSecret(token);
  installSecret(token);

  onStage("set_settings");
  const webhookUrl = origin + "/webhook/whatsapp";
  const settingsUrl = method => config.apiBase + "/waInstance" + encodeURIComponent(config.instanceId) +
    "/" + method + "/" + encodeURIComponent(config.apiToken);
  const setResponse = await fetchImpl(settingsUrl("setSettings"), {
    method: "POST", headers: { "Content-Type": "application/json", Accept: "application/json" },
    body: JSON.stringify({
      webhookUrl, webhookUrlToken: "Bearer " + token,
      incomingWebhook: "yes", outgoingWebhook: "yes"
    }),
    redirect: "error", cache: "no-store", signal: AbortSignal.timeout(15000)
  });
  if (!setResponse?.ok) { const error = new Error("Green API setSettings failed"); error.httpStatus = setResponse.status; throw error; }

  onStage("verify");
  const getResponse = await fetchImpl(settingsUrl("getSettings"), {
    method: "GET", headers: { Accept: "application/json" },
    redirect: "error", cache: "no-store", signal: AbortSignal.timeout(15000)
  });
  const settings = await readJson(getResponse);
  if (typeof settings.webhookUrl !== "string") throw new Error("settings missing webhook URL");
  const actual = new URL(settings.webhookUrl);
  const expected = new URL(webhookUrl);
  if (actual.protocol !== "https:" || actual.hostname !== expected.hostname ||
      actual.pathname !== expected.pathname) throw new Error("webhook host verification failed");
}

async function main() {
  let stage = "config";
  try {
    await runGreenApiWebhookCutover({ onStage: value => { stage = value; } });
    process.stdout.write("PASS\n");
  } catch (error) {
    const status = Number.isInteger(error?.httpStatus) ? " status=" + error.httpStatus : "";
    process.stdout.write("FAIL stage=" + stage + status + "\n");
    process.exitCode = 1;
  }
}
if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) await main();
