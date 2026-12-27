import { readFile, writeFile } from "node:fs/promises";
import { resolve, dirname } from "node:path";
import { fileURLToPath } from "node:url";
import { assertLiveDatabaseName, assertLiveWorkerName } from "./guard-live-target.js";

const databaseId = process.env.MRAI_LIVE_D1_DATABASE_ID;
if (typeof databaseId !== "string" || !/^[0-9a-f-]{36}$/i.test(databaseId)) {
  throw new TypeError("A valid new D1 database ID is required");
}
const databaseName = assertLiveDatabaseName(process.env.MRAI_LIVE_D1_DATABASE_NAME);
const workerName = assertLiveWorkerName(process.env.MRAI_LIVE_WORKER_NAME);
const root = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const source = JSON.parse(await readFile(new URL("../wrangler.jsonc", import.meta.url), "utf8"));
const flag = name => {
  const value = process.env[name] ?? "off";
  if (value !== "on" && value !== "off") throw new TypeError("Invalid execution flag");
  return value;
};
const interpreterEnabled = flag("INTERPRETER_ENABLED");
const coreReplies = flag("CORE_REPLIES");
const channelTestAck = flag("CHANNEL_TEST_ACK");
const outboundEnabled = flag("OUTBOUND_ENABLED");
const publicEndpoint = flag("PUBLIC_ENDPOINT");
if (coreReplies === "on" && interpreterEnabled !== "on") throw new TypeError("Core replies require the interpreter gate");
if (coreReplies === "on" && channelTestAck === "on") throw new TypeError("Core replies and test acknowledgements are mutually exclusive");
if (outboundEnabled === "on" && coreReplies !== "on" && channelTestAck !== "on") {
  throw new TypeError("Outbound requires an explicitly enabled reply or test-ack path");
}
source.name = workerName;
source.workers_dev = publicEndpoint === "on";
source.preview_urls = false;
source.main = resolve(root, "src/worker.js");
source.d1_databases = source.d1_databases.map(binding => {
  if (binding.binding !== "DB") throw new TypeError("Unexpected D1 binding");
  return { ...binding, database_name: databaseName, database_id: databaseId, migrations_dir: resolve(root, "migrations") };
});
source.vars = {
  APP_ENV: "preview",
  USAGE_ENFORCEMENT: "enforce",
  INTERPRETER_ENABLED: interpreterEnabled,
  CORE_REPLIES: coreReplies,
  CHANNEL_TEST_ACK: channelTestAck,
  OUTBOUND_ENABLED: outboundEnabled,
  USAGE_WARNINGS: "off",
  AI_PRIMARY_MODEL: "@cf/meta/llama-3.3-70b-instruct-fp8-fast",
  AI_FALLBACK_MODEL: "@cf/meta/llama-3.3-70b-instruct-fp8-fast",
  MRAI_ACTIVE_SEAL_KEY_ID: process.env.MRAI_ACTIVE_SEAL_KEY_ID ?? "seal-v1",
  MRAI_ACTIVE_HMAC_KEY_ID: process.env.MRAI_ACTIVE_HMAC_KEY_ID ?? "hmac-v1"
};
const output = process.env.MRAI_WRANGLER_CONFIG;
if (!output) throw new TypeError("Temporary config output path is required");
await writeFile(output, JSON.stringify(source, null, 2), { mode: 0o600, flag: "wx" });
process.stdout.write("Prepared isolated live Worker config. All requested flags validated. Outbound: " + outboundEnabled + ".\n");
