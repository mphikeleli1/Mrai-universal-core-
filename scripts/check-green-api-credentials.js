import { pathToFileURL } from "node:url";

const MIN_API_TOKEN_LENGTH = 20;
const ALLOWED_HOST = /^(?:api\.greenapi\.com|api\.green-api\.com|[a-z0-9-]+\.api\.green-api\.com)$/i;

function readConfig(env) {
  const instanceId = env.GREEN_API_INSTANCE_ID;
  const apiToken = env.GREEN_API_API_TOKEN;
  const baseUrl = env.GREEN_API_BASE_URL;
  if (typeof instanceId !== "string" || !/^\d{6,20}$/.test(instanceId)) {
    throw new TypeError("Green API instance ID is missing or invalid");
  }
  if (typeof apiToken !== "string" || apiToken.length < MIN_API_TOKEN_LENGTH || apiToken.trim() !== apiToken) {
    throw new TypeError("Green API API token is missing or invalid");
  }
  let parsed;
  try {
    parsed = new URL(baseUrl);
  } catch {
    throw new TypeError("Green API base URL is missing or invalid");
  }
  if (parsed.protocol !== "https:" || parsed.username || parsed.password || parsed.port ||
      parsed.pathname !== "/" || parsed.search || parsed.hash || !ALLOWED_HOST.test(parsed.hostname)) {
    throw new TypeError("Green API base URL is not an approved HTTPS API host");
  }
  return Object.freeze({ instanceId, apiToken, baseUrl: parsed.origin, hostname: parsed.hostname });
}

export async function checkGreenApiCredentials({ env = process.env, fetchImpl = fetch } = {}) {
  const config = readConfig(env);
  const url = new URL(
    "/waInstance" + encodeURIComponent(config.instanceId) +
      "/getSettings/" + encodeURIComponent(config.apiToken),
    config.baseUrl
  );
  let response;
  try {
    response = await fetchImpl(url.toString(), {
      method: "GET",
      headers: { Accept: "application/json" },
      redirect: "error",
      cache: "no-store",
      signal: AbortSignal.timeout(10000)
    });
  } catch {
    throw new Error("Green API read-only request failed");
  }
  if (!response?.ok) throw new Error("Green API returned a non-success status");
  let settings;
  try {
    settings = await response.json();
  } catch {
    throw new Error("Green API returned an invalid settings response");
  }
  if (settings === null || typeof settings !== "object" || Array.isArray(settings) ||
      !(typeof settings.wid === "string" || Object.hasOwn(settings, "webhookUrl"))) {
    throw new Error("Green API settings response did not match the documented shape");
  }
  return Object.freeze({ hostname: config.hostname });
}

async function main() {
  let hostname = "unverified";
  try {
    const result = await checkGreenApiCredentials();
    hostname = result.hostname;
    process.stdout.write("Green API credential check: PASS (host=" + hostname + ").\n");
  } catch (error) {
    try {
      const config = readConfig(process.env);
      hostname = config.hostname;
    } catch {}
    process.stderr.write("Green API credential check: FAIL (host=" + hostname + ").\n");
    process.exitCode = 1;
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  await main();
}
