import { pathToFileURL } from "node:url";
import { GREEN_API_ALLOWED_HOST } from "./green-api-host.js";

const CLOUDFLARE_API = "https://api.cloudflare.com/client/v4";
const WORKER_NAME = "mrai-live-test";
const WEBHOOK_FLAGS = [
  "incomingWebhook", "outgoingWebhook", "outgoingMessageWebhook",
  "outgoingAPIMessageWebhook", "deviceWebhook", "statusInstanceWebhook",
  "stateWebhook", "pollMessageWebhook", "incomingBlockWebhook",
  "incomingCallWebhook", "outgoingCallWebhook", "editedMessageWebhook",
  "deletedMessageWebhook", "catalogWebhook", "incomingMessageStatusWebhook",
  "statusInstanceChangedWebhook"
];

class SnapshotConfigurationError extends Error {
  constructor(setting) {
    super("invalid configuration");
    this.setting = setting;
  }
}

export function readConfig(env) {
  if (typeof env.CLOUDFLARE_ACCOUNT_ID !== "string" ||
      !/^[a-f0-9]{32}$/i.test(env.CLOUDFLARE_ACCOUNT_ID)) {
    throw new SnapshotConfigurationError("CLOUDFLARE_ACCOUNT_ID");
  }
  if (typeof env.CLOUDFLARE_API_TOKEN !== "string" ||
      !env.CLOUDFLARE_API_TOKEN || env.CLOUDFLARE_API_TOKEN.trim() !== env.CLOUDFLARE_API_TOKEN) {
    throw new SnapshotConfigurationError("CLOUDFLARE_API_TOKEN");
  }
  if (typeof env.GREEN_API_INSTANCE_ID !== "string" ||
      !/^\\d{6,20}$/.test(env.GREEN_API_INSTANCE_ID)) {
    throw new SnapshotConfigurationError("GREEN_API_INSTANCE_ID");
  }
  if (typeof env.GREEN_API_API_TOKEN !== "string" || env.GREEN_API_API_TOKEN.length < 20 ||
      env.GREEN_API_API_TOKEN.trim() !== env.GREEN_API_API_TOKEN) {
    throw new SnapshotConfigurationError("GREEN_API_API_TOKEN");
  }
  if (typeof env.GREEN_API_BASE_URL !== "string" ||
      env.GREEN_API_BASE_URL.trim() !== env.GREEN_API_BASE_URL) {
    throw new SnapshotConfigurationError("GREEN_API_BASE_URL");
  }
  let base;
  try { base = new URL(env.GREEN_API_BASE_URL); } catch {
    throw new SnapshotConfigurationError("GREEN_API_BASE_URL");
  }
  if (base.protocol !== "https:" || base.username || base.password || base.port ||
      base.pathname !== "/" || base.search || base.hash ||
      !GREEN_API_ALLOWED_HOST.test(base.hostname)) {
    throw new SnapshotConfigurationError("GREEN_API_BASE_URL");
  }
  return {
    accountId: env.CLOUDFLARE_ACCOUNT_ID, cloudflareToken: env.CLOUDFLARE_API_TOKEN,
    instanceId: env.GREEN_API_INSTANCE_ID, apiToken: env.GREEN_API_API_TOKEN, apiBase: base.origin
  };
}

class SnapshotReadError extends Error {
  constructor(stage, status = null) {
    super("snapshot read failed");
    this.stage = stage;
    this.httpStatus = Number.isInteger(status) ? status : null;
  }
}

async function readEndpoint(fetchImpl, url, options, stage) {
  let response;
  try {
    response = await fetchImpl(url, options);
  } catch {
    throw new SnapshotReadError(stage);
  }
  const status = Number.isInteger(response?.status) ? response.status : null;
  if (!response?.ok) throw new SnapshotReadError(stage, status);
  let value;
  try {
    value = await response.json();
  } catch {
    throw new SnapshotReadError(stage, status);
  }
  if (!value || typeof value !== "object" || Array.isArray(value)) {
    throw new SnapshotReadError(stage, status);
  }
  return { value, status };
}

function safeWebhookUrl(value) {
  if (typeof value !== "string" || value.length === 0) return { host: "unset", path: "unset", protocol: "unset" };
  try {
    const parsed = new URL(value);
    return {
      host: parsed.hostname,
      path: parsed.pathname,
      protocol: parsed.protocol === "https:" ? "https" : "non_https"
    };
  } catch {
    return { host: "invalid", path: "invalid", protocol: "invalid" };
  }
}

export function formatSafeSnapshot(settings, secretNames) {
  const url = safeWebhookUrl(settings?.webhookUrl);
  const lines = [
    "GREEN_API_WEBHOOK_SNAPSHOT",
    "webhook_host=" + url.host,
    "webhook_path=" + url.path,
    "webhook_protocol=" + url.protocol,
    "webhook_token_configured=" + (typeof settings?.webhookUrlToken === "string" && settings.webhookUrlToken.length > 0 ? "yes" : "no")
  ];
  for (const name of WEBHOOK_FLAGS) {
    const value = settings?.[name];
    lines.push(name + "=" + (value === "yes" || value === "no" ? value : "unknown"));
  }
  lines.push("CLOUDFLARE_WORKER_SECRET_NAMES");
  for (const name of [...new Set(secretNames)].sort()) {
    if (typeof name === "string" && /^[A-Za-z_][A-Za-z0-9_]*$/.test(name)) lines.push(name);
  }
  return lines.join("\n") + "\n";
}

export async function runReadOnlyWebhookSnapshot({ env = process.env, fetchImpl = fetch, write = value => process.stdout.write(value) } = {}) {
  const config = readConfig(env);
  const headers = { Authorization: "Bearer " + config.cloudflareToken, Accept: "application/json" };
  const settingsUrl = config.apiBase + "/waInstance" + encodeURIComponent(config.instanceId) +
    "/getSettings/" + encodeURIComponent(config.apiToken);
  const settingsRead = await readEndpoint(fetchImpl, settingsUrl, {
    method: "GET", headers: { Accept: "application/json" }, redirect: "error",
    cache: "no-store", signal: AbortSignal.timeout(15000)
  }, "whatsapp_settings");
  const secretsRead = await readEndpoint(fetchImpl,
    CLOUDFLARE_API + "/accounts/" + encodeURIComponent(config.accountId) +
      "/workers/scripts/" + encodeURIComponent(WORKER_NAME) + "/secrets",
    { method: "GET", headers, redirect: "error", cache: "no-store",
      signal: AbortSignal.timeout(15000) },
    "cloudflare_worker_secrets"
  );
  const settings = settingsRead.value;
  const secrets = secretsRead.value;
  if (secrets.success !== true || !Array.isArray(secrets.result)) {
    throw new SnapshotReadError("cloudflare_worker_secrets", secretsRead.status);
  }
  const names = secrets.result.map(item => item?.name).filter(name => typeof name === "string");
  write(formatSafeSnapshot(settings, names));
}

async function main() {
  try {
    await runReadOnlyWebhookSnapshot();
  } catch (error) {
    const stage = ["whatsapp_settings", "cloudflare_worker_secrets"].includes(error?.stage)
      ? error.stage : "configuration";
    const setting = ["CLOUDFLARE_ACCOUNT_ID", "CLOUDFLARE_API_TOKEN", "GREEN_API_INSTANCE_ID",
      "GREEN_API_API_TOKEN", "GREEN_API_BASE_URL"].includes(error?.setting) ? " setting=" + error.setting : "";
    const status = Number.isInteger(error?.httpStatus) ? " status=" + error.httpStatus : "";
    process.stdout.write("FAIL stage=" + stage + setting + status + "\n");
    process.exitCode = 1;
  }
}
if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) await main();
