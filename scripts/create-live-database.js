import { assertLiveDatabaseName } from "./guard-live-target.js";

const accountId = process.env.CLOUDFLARE_ACCOUNT_ID;
const token = process.env.CLOUDFLARE_API_TOKEN;
const name = assertLiveDatabaseName(process.env.MRAI_LIVE_D1_DATABASE_NAME);
if (!accountId || !token) throw new TypeError("Cloudflare account credentials are missing");
const base = "https://api.cloudflare.com/client/v4/accounts/" + encodeURIComponent(accountId) + "/d1/database";
const headers = { Authorization: "Bearer " + token, "Content-Type": "application/json" };
const listed = await fetch(base, { headers });
const listPayload = await listed.json().catch(() => null);
if (!listed.ok || listPayload?.success !== true || !Array.isArray(listPayload.result)) {
  throw new Error("Unable to check for an existing approved D1 database");
}
const matches = listPayload.result.filter(database => database.name === name);
if (matches.length > 1) throw new Error("Multiple D1 databases match the approved name; refusing to continue");
let database = matches[0];
if (!database) {
  const created = await fetch(base, { method: "POST", headers, body: JSON.stringify({ name }) });
  const createPayload = await created.json().catch(() => null);
  if (!created.ok || createPayload?.success !== true || !createPayload?.result?.uuid) {
    throw new Error("D1 creation failed; no database ID was accepted");
  }
  database = createPayload.result;
}
if (!/^[0-9a-f-]{36}$/i.test(database.uuid ?? "")) throw new Error("The approved D1 database ID is invalid");
process.stdout.write("Approved new D1 database resolved: " + name + "\n");
process.stdout.write("database_id=" + database.uuid + "\n");
