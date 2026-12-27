import { assertLiveDatabaseName } from "./guard-live-target.js";

const accountId = process.env.CLOUDFLARE_ACCOUNT_ID;
const token = process.env.CLOUDFLARE_API_TOKEN;
const databaseId = process.env.MRAI_LIVE_D1_DATABASE_ID;
assertLiveDatabaseName(process.env.MRAI_LIVE_D1_DATABASE_NAME);
if (!accountId || !token || !/^[0-9a-f-]{36}$/i.test(databaseId ?? "")) {
  throw new TypeError("Live D1 route-capacity configuration is incomplete");
}
const response = await fetch(
  "https://api.cloudflare.com/client/v4/accounts/" + encodeURIComponent(accountId) + "/d1/database/" + encodeURIComponent(databaseId) + "/query",
  {
    method: "POST",
    headers: { Authorization: "Bearer " + token, "Content-Type": "application/json" },
    body: JSON.stringify({ sql: "SELECT COUNT(*) AS active FROM channel_routes WHERE status='active'" })
  }
);
const payload = await response.json().catch(() => null);
if (!response.ok || payload?.success !== true || !Array.isArray(payload.result)) {
  throw new Error("Unable to verify active route count; refusing to provision routes");
}
const row = payload.result.flatMap(item => item.results ?? []).find(item => item && Object.hasOwn(item, "active"));
const active = Number(row?.active);
if (!Number.isSafeInteger(active) || active < 0 || active > 3) {
  throw new Error("Active route count is invalid or already exceeds the hard cap");
}
const mode = process.env.MRAI_ROUTE_CAPACITY_MODE ?? "preflight";
if (mode === "verify") {
  process.stdout.write("Active test routes: " + active + "; hard cap: 3. Verification: PASS.\n");
} else {
  const proposed = [1, 2, 3].filter(index => Boolean(process.env["MRAI_TEST_CHAT_ID_" + index])).length;
  if (proposed < 1 || active + proposed > 3) {
    throw new Error("Route provisioning blocked: proposed active routes would exceed the hard cap of 3");
  }
  process.stdout.write("Active test routes: " + active + "; proposed: " + proposed + "; hard cap: 3. Capacity: PASS.\n");
}
