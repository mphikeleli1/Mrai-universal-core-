import { LIVE_DATABASE_NAME, LIVE_WORKER_NAME } from "./guard-live-target.js";

const REFUSED_CLOUDFLARE_ACCOUNT_ID = "afaaee91a3dc92ff6240c7f3a6643308";

function assertExactResources(databases, workers, allowMissingDatabase = false) {
  const databaseNames = databases.map(item => item?.name).sort();
  const workerNames = workers.map(item => item?.id ?? item?.name).sort();
  const validDatabaseInventory = databaseNames.length === 1 && databaseNames[0] === LIVE_DATABASE_NAME ||
    allowMissingDatabase && databaseNames.length === 0;
  if (!validDatabaseInventory) {
    throw new Error("Cloudflare account contains an unexpected D1 resource; refusing remote operation");
  }
  if (workerNames.length !== 1 || workerNames[0] !== LIVE_WORKER_NAME) {
    throw new Error("Cloudflare account contains an unexpected Worker; refusing remote operation");
  }
}

async function listAll({ accountId, token, path, fetchImpl }) {
  const all = [];
  for (let page = 1; page <= 100; page++) {
    const url = new URL(`https://api.cloudflare.com/client/v4/accounts/${accountId}/${path}`);
    url.searchParams.set("page", String(page));
    url.searchParams.set("per_page", "100");
    const response = await fetchImpl(url, {
      method: "GET",
      headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json" }
    });
    if (!response.ok) throw new Error("Cloudflare account resource check failed; refusing remote operation");
    const body = await response.json();
    if (body?.success !== true || !Array.isArray(body.result)) {
      throw new Error("Cloudflare account resource check returned an invalid response; refusing remote operation");
    }
    all.push(...body.result);
    const totalPages = body.result_info?.total_pages;
    if (totalPages !== undefined && (!Number.isInteger(totalPages) || totalPages < 1 || totalPages > 100)) {
      throw new Error("Cloudflare account pagination metadata is invalid; refusing remote operation");
    }
    if (totalPages !== undefined && page >= totalPages) return all;
    if (totalPages === undefined && body.result.length < 100) return all;
  }
  throw new Error("Cloudflare account resource listing exceeded its safety limit");
}

export function assertDedicatedAccountResources({ databases, workers, allowMissingDatabase = false }) {
  if (!Array.isArray(databases) || !Array.isArray(workers)) {
    throw new TypeError("Cloudflare resource lists are required");
  }
  assertExactResources(databases, workers, allowMissingDatabase);
  return true;
}

export function validateCloudflareCredentials({ accountId, token }) {
  const missing = [];
  const malformed = [];

  if (typeof accountId !== "string" || accountId.length === 0) missing.push("CLOUDFLARE_ACCOUNT_ID");
  else if (accountId === REFUSED_CLOUDFLARE_ACCOUNT_ID) {
    throw new TypeError("CLOUDFLARE_ACCOUNT_ID is a refused legacy account; refusing remote operation.");
  } else if (!/^[a-f0-9]{32}$/i.test(accountId)) malformed.push("CLOUDFLARE_ACCOUNT_ID");

  if (typeof token !== "string" || token.length === 0) missing.push("CLOUDFLARE_API_TOKEN");
  else if (token.length < 20 || token.trim() !== token) malformed.push("CLOUDFLARE_API_TOKEN");

  if (missing.length > 0 || malformed.length > 0) {
    const details = [];
    if (missing.length > 0) details.push("missing: " + missing.join(", "));
    if (malformed.length > 0) details.push("malformed: " + malformed.join(", "));
    throw new TypeError("Cloudflare credentials " + details.join("; ") + ". Refusing remote operation.");
  }
  return true;
}

export async function guardLiveAccount({ accountId, token, fetchImpl = fetch }) {
  validateCloudflareCredentials({ accountId, token });
  if (typeof fetchImpl !== "function") {
    throw new TypeError("Cloudflare resource fetcher is invalid; refusing remote operation");
  }
  const [databases, workers] = await Promise.all([
    listAll({ accountId, token, path: "d1/database", fetchImpl }),
    listAll({ accountId, token, path: "workers/scripts", fetchImpl })
  ]);
  assertDedicatedAccountResources({ databases, workers, allowMissingDatabase: process.env.MRAI_ALLOW_MISSING_LIVE_D1 === "on" });
  process.stdout.write("Dedicated Cloudflare account isolation check: PASS.\n");
}

if (import.meta.url === `file://${process.argv[1]}`) {
  await guardLiveAccount({
    accountId: process.env.CLOUDFLARE_ACCOUNT_ID,
    token: process.env.CLOUDFLARE_API_TOKEN
  });
}
