import test from "node:test";
import assert from "node:assert/strict";
import { readdir, readFile } from "node:fs/promises";

test("new Core starts from one clean immutable foundation migration", async () => {
  const directory = new URL("../migrations/", import.meta.url);
  const names = (await readdir(directory)).filter(name => name.endsWith(".sql")).sort();
  assert.deepEqual(names, ["0001_core_foundation.sql", "0002_channel_ingress.sql"]);
  const sql = await readFile(new URL(names[0], directory), "utf8");
  const channelSql = await readFile(new URL(names[1], directory), "utf8");
  assert.ok(sql.trim().length > 0);
  for (const table of ["identities","core_tasks","core_task_events","allowed_transitions",
    "protected_payloads","approvals","idempotency_records","assurance_grants","reconciliation_records"]) {
    assert.match(sql, new RegExp("CREATE TABLE " + table + "\\b"), table);
  }
  assert.doesNotMatch(sql, /DROP\s+TABLE|DROP\s+COLUMN|TRUNCATE/i);
  assert.match(sql, /CREATE UNIQUE INDEX idx_core_task_events_transition/);
  assert.match(sql, /CREATE TRIGGER core_task_events_no_update/);
  assert.match(sql, /CREATE TRIGGER protected_payloads_no_delete/);
  assert.match(channelSql, /CREATE TABLE inbound_events/);
  assert.match(channelSql, /CREATE UNIQUE INDEX idx_delivery_evidence_matched_dedupe/);
});

test("local Wrangler configuration cannot target a remote or production worker", async () => {
  const config=JSON.parse(await readFile(new URL("../wrangler.jsonc",import.meta.url),"utf8"));
  assert.equal(config.workers_dev,false);
  assert.equal(config.preview_urls,false);
  assert.equal(config.d1_databases.length,1);
  assert.equal(config.d1_databases[0].binding,"DB");
  assert.equal(config.d1_databases[0].database_id,"00000000-0000-0000-0000-000000000001");
  assert.equal(config.d1_databases[0].migrations_dir,"migrations");
  assert.equal(config.env,undefined);
});
