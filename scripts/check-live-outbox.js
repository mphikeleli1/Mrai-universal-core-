import { assertLiveDatabaseName } from "./guard-live-target.js";
import { OUTBOX_GUARD_SQL } from "./live-outbox-guard.js";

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
    body: JSON.stringify({ sql: OUTBOX_GUARD_SQL })
  }
);
const payload = await response.json().catch(() => null);
if (!response.ok || payload?.success !== true || !Array.isArray(payload.result)) {
  throw new Error("Unable to verify pending outbound queue; refusing to enable outbound");
}
const row = payload.result.flatMap(item => item.results ?? []).find(item => item && Object.hasOwn(item, "pending"));
const pending = typeof row?.pending === "number" ? row.pending : Number.NaN;
if (!Number.isSafeInteger(pending) || pending !== 0) {
  throw new Error("Outbound enable blocked: pending, sending or unknown outbound messages exist, or the queue could not be verified");
}
process.stdout.write("Pending outbound queue: 0. Enable check: PASS.\n");
