import { assertLiveDatabaseName } from "./guard-live-target.js";

const accountId = process.env.CLOUDFLARE_ACCOUNT_ID;
const token = process.env.CLOUDFLARE_API_TOKEN;
const name = assertLiveDatabaseName(process.env.MRAI_LIVE_D1_DATABASE_NAME);
if (!accountId || !token) throw new TypeError("Cloudflare account credentials are missing");
const response = await fetch("https://api.cloudflare.com/client/v4/accounts/" + encodeURIComponent(accountId) + "/d1/database", {
  headers: { Authorization: "Bearer " + token }
});
const result = await response.json().catch(() => null);
if (!response.ok || result?.success !== true || !Array.isArray(result.result)) {
  throw new Error("Unable to resolve the approved D1 database");
}
const matches = result.result.filter(database => database.name === name);
if (matches.length !== 1 || !/^[0-9a-f-]{36}$/i.test(matches[0].uuid)) {
  throw new Error("Expected exactly one approved D1 database; refusing to continue");
}
process.stdout.write("database_id=" + matches[0].uuid + "\n");
