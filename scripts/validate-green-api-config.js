const instanceId = process.env.GREEN_API_INSTANCE_ID;
const apiToken = process.env.GREEN_API_API_TOKEN;
const baseUrl = process.env.GREEN_API_BASE_URL;

if (typeof instanceId !== "string" || !/^\d{6,20}$/.test(instanceId)) {
  throw new TypeError("Green API instance ID is missing or invalid");
}
if (typeof apiToken !== "string" || apiToken.length < 20 || apiToken.trim() !== apiToken) {
  throw new TypeError("Green API API token is missing or invalid");
}
let parsed;
try {
  parsed = new URL(baseUrl);
} catch {
  throw new TypeError("Green API base URL is missing or invalid");
}
const documentedHost = parsed.hostname === "api.greenapi.com" || parsed.hostname === "api.green-api.com" ||
  /^[a-z0-9-]+\.api\.green-api\.com$/i.test(parsed.hostname);
if (parsed.protocol !== "https:" || parsed.username || parsed.password ||
    parsed.port || parsed.pathname !== "/" || parsed.search || parsed.hash || !documentedHost) {
  throw new TypeError("Green API base URL must be a documented HTTPS API host without credentials or extra URL components");
}
process.stdout.write("Green API configuration validation: PASS.\n");
