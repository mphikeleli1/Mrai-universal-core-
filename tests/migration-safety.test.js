import test from "node:test";
import assert from "node:assert/strict";
import { readdir, readFile } from "node:fs/promises";

test("migration history is ordered, uniquely numbered, and reviewed rebuilds preserve both tables", async () => {
  const directory = new URL("../migrations/", import.meta.url);
  const names = (await readdir(directory)).filter(name => name.endsWith(".sql")).sort();
  assert.deepEqual(names, ["0001_core_foundation.sql","0002_core_batch_a.sql"]);
  assert.equal(new Set(names.map(name => name.slice(0,4))).size,names.length);
  for (const name of names) {
    const sql = await readFile(new URL(name,directory),"utf8");
    assert.ok(sql.trim().length>0,name);
    if (/\bDROP\s+TABLE\b/i.test(sql)) {
      const dropEvents=sql.indexOf("DROP TABLE core_task_events;");
      const dropTasks=sql.indexOf("DROP TABLE core_tasks;");
      assert.match(sql,/-- SAFE_TABLE_REBUILD:/);
      assert.ok(sql.indexOf("INSERT INTO core_tasks_new")<dropTasks);
      assert.ok(sql.indexOf("INSERT INTO core_task_events_new")<dropEvents);
      assert.ok(dropEvents>=0 && dropTasks>dropEvents);
      assert.ok(dropTasks<sql.indexOf("ALTER TABLE core_tasks_new RENAME TO core_tasks"));
    }
  }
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
