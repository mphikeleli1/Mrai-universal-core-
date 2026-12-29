import { pathToFileURL } from "node:url";

const CLOUDFLARE_API = "https://api.cloudflare.com/client/v4";
const WORKER_NAME = "mrai-live-test";
const WEBHOOK_FLAGS = [
  "incomingWebhook",
  "outgoingWebhook",
  "outgoingMessageWebhook",
  "outgoingAPIMessageWebhook",
  "deviceWebhook",
  "statusInstanceWebhook",
  "stateWebhook",
  "pollMessageWebhook",
  "incomingBlockWebhook",
  "incomingCallWebhook",
  "outgoingCallWebhook",
  "editedMessageWebhook",
  "deletedMessageWebhook",
  "catalogWebhook",
  "incomingMessageStatusWebhook",
  "statusInstanceChangedWebhook"
];

function readConfig(env) {
  if (typeof env.CLOUDFLARE_ACCOUNT_ID !== "string" ||
      !/^[a-f0-9]{32}$/i.test(env.CLOUDFLARE_ACCOUNT_ID) ||
      typeof env.CLOUDFLARE_API_TOKEN !== "string" || !env.CLOUDFLARE_API_TOKEN ||
      typeof env.GREEN_API_INSTANCE_ID !== "string" || !/^\\d{6,20}$/.test(env.GREEN_API_INSTANCE_ID) ||
      typeof env.GREEN_API_API_TOKEN !== "string" || env.GREEN_API_API_TOKEN.length < 20 ||
      env.GREEN_API_API_TOKEN.trim() !== env.GREEN_API_API_TOKEN) throw new Error("invalid credentials");
  let base;
  try { base = new URL(env.GREEN_API_BASE_URL); } catch { throw new Error("invalid provider URL"); }
  if (base.protocol !== "https:" || base.username || base.password || base.port ||
      base.pathname !== "/" || base.search || base.hash ||
      !/^([a-z0-9-]+\\.)*green-api\\.com$/i.test(base.hostname)) throw new Error("invalid provider URL");
  return {
    accountId: env.CLOUDFLARE_ACCOUNT_ID,
    cloudflareToken: env.CLOUDFLARE_API_TOKEN,
    instanceId: env.GREEN_API_INSTANCE_ID,
    apiToken: env.GREEN_API_API_TOKEN,
    apiBase: base.origin
  };
}

async function readJson(response) {
  if (!response?.ok) throw new Error("request failed");
  const value = await response.json();
  if (!value || typeof value !== "object" || Array.isArray(value)) throw new Error("invalid response");
  return value;
}

function safeWebhookUrl(value) {
  if (typeof value !== "string" || value.length === 0) return { host: "unset", path: "unset" };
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
    "webhook_protocol=" + (url.protocol ?? "unset"),
    "webhook_token_configured=" + (typeof settings?.webhookUrlToken === "string" && settings.webhookUrlToken.length > 0 ? "yes" : "no")
  ];
  for (const name of WEBHOOK_FLAGS) {
    const value = settings?.[name];
    if (value === "yes" || value === "no") lines.push(name + "=" + value);
    else lines.push(name + "=unknown");
  }
  lines.push("CLOUDFLARE_WORKER_SECRET_NAMES");
  for (const name of [...new Set(secretNames)].sort()) {
    if (typeof name === "string" && /^[A-Za-z_][A-Za-z0-9_]*$/.test(name)) lines.push(name);
  }
  return lines.join("\\n") + "\\n";
}

export async function runReadOnlyWebhookSnapshot({ env = process.env, fetchImpl = fetch, write = value => process.stdout.write(value) } = {}) {
  const config = readConfig(env);
  const headers = { Authorization: "Bearer " + config.cloudflareToken, Accept: "application/json" };
  const settingsUrl = config.apiBase + "/waInstance" + encodeURIComponent(config.instanceId) +
    "/getSettings/" + encodeURIComponent(config.apiToken);
  const [settingsResponse, secretsResponse] = await Promise.all([
    fetchImpl(settingsUrl, { method: "GET", headers: { Accept: "application/json" }, redirect: "error", cache: "no-store", signal: AbortSignal.timeout(15000) }),
    fetchImpl(CLOUDFLARE_API + "/accounts/" + encodeURIComponent(config.accountId) +
      "/workers/scripts/" + encodeURIComponent(WORKER_NAME) + "/secrets",
      { method: "GET", headers, redirect: "error", cache: "no-store", signal: AbortSignal.timeout(15000) })
  ]);
  const [settings, secrets] = await Promise.all([readJson(settingsResponse), readJson(secretsResponse)]);
  if (secrets.success !== true || !Array.isArray(secrets.result)) throw new Error("secret inventory unavailable");
  const names = secrets.result.map(item => item?.name).filter(name => typeof name === "string");
  write(formatSafeSnapshot(settings, names));
}

async function main() {
  try {
    await runReadOnlyWebhookSnapshot();
  } catch {
    process.stdout.write("FAIL stage=read_only_snapshot\\n");
    process.exitCode = 1;
  }
}
if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) await main();
