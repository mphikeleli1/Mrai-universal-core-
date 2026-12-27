import { assertLiveDatabaseName } from "./guard-live-target.js";

const accountId = process.env.CLOUDFLARE_ACCOUNT_ID;
const token = process.env.CLOUDFLARE_API_TOKEN;
const databaseId = process.env.MRAI_LIVE_D1_DATABASE_ID;
assertLiveDatabaseName(process.env.MRAI_LIVE_D1_DATABASE_NAME);
if (!accountId || !token || !/^[0-9a-f-]{36}$/i.test(databaseId ?? "")) {
  throw new TypeError("Live D1 query configuration is incomplete");
}
const response = await fetch(
  "https://api.cloudflare.com/client/v4/accounts/" + encodeURIComponent(accountId) + "/d1/database/" + encodeURIComponent(databaseId) + "/query",
  {
    method: "POST",
    headers: { Authorization: "Bearer " + token, "Content-Type": "application/json" },
    body: JSON.stringify({ sql: "SELECT COUNT(*) AS pending FROM outbound_messages WHERE status IN ('PENDING','SENDING')" })
  }
);
const payload = await response.json().catch(() => null);
if (!response.ok || payload?.success !== true || !Array.isArray(payload.result)) {
  throw new Error("Unable to verify pending outbound queue; refusing to enable outbound");
}
const row = payload.result.flatMap(item => item.results ?? []).find(item => item && Object.hasOwn(item, "pending"));
const pending = Number(row?.pending);
if (!Number.isSafeInteger(pending) || pending !== 0) {
  throw new Error("Outbound enable blocked: pending queue is non-empty or could not be verified");
}
process.stdout.write("Pending outbound queue: 0. Enable check: PASS.\n");
