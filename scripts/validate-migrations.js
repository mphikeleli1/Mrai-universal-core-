import { readdir, readFile } from "node:fs/promises";
import { join } from "node:path";

const directory = new URL("../migrations/", import.meta.url);
const names = (await readdir(directory)).filter(name => name.endsWith(".sql")).sort();
const seen = new Set();
if (names.length === 0) throw new Error("No SQL migrations found");
for (const name of names) {
  if (!/^\d{4}_[a-z0-9_]+\.sql$/.test(name)) throw new Error(`Invalid migration filename: ${name}`);
  const sequence = name.slice(0,4);
  if (seen.has(sequence)) throw new Error(`Duplicate migration sequence: ${sequence}`);
  seen.add(sequence);
  const sql = await readFile(join(directory.pathname,name),"utf8");
  if (!sql.trim()) throw new Error(`Migration is empty: ${name}`);
  if (/\b(DROP\s+TABLE|DROP\s+COLUMN|TRUNCATE)\b/i.test(sql)) {
    const dropEvents = sql.indexOf("DROP TABLE core_task_events;");
    const dropTasks = sql.indexOf("DROP TABLE core_tasks;");
    const reviewedCoreRebuild = sql.includes("-- SAFE_TABLE_REBUILD:") &&
      sql.includes("CREATE TABLE core_tasks_new") &&
      sql.includes("CREATE TABLE core_task_events_new") &&
      sql.includes("INSERT INTO core_tasks_new") &&
      sql.includes("INSERT INTO core_task_events_new") &&
      sql.indexOf("INSERT INTO core_tasks_new") < dropTasks &&
      sql.indexOf("INSERT INTO core_task_events_new") < dropEvents &&
      dropEvents >= 0 && dropTasks > dropEvents &&
      dropTasks < sql.indexOf("ALTER TABLE core_tasks_new RENAME TO core_tasks") &&
      sql.includes("ALTER TABLE core_task_events_new RENAME TO core_task_events");
    const copyStart = sql.indexOf("INSERT INTO interpretation_handling\n");
    const dropHandling = sql.indexOf("DROP TABLE interpretation_handling_v1;");
    const reviewedHandlingRebuild =
      name === "0007_interpretation_handling_reply_kinds.sql" &&
      sql.includes("ALTER TABLE interpretation_handling RENAME TO interpretation_handling_v1;") &&
      sql.includes("CREATE TABLE interpretation_handling (") &&
      copyStart >= 0 &&
      sql.includes("FROM interpretation_handling_v1;") &&
      dropHandling > copyStart &&
      sql.includes("CREATE INDEX idx_interpretation_handling_owner_time") &&
      sql.includes("CREATE TRIGGER interpretation_handling_no_update") &&
      sql.includes("CREATE TRIGGER interpretation_handling_no_delete");
    if (!reviewedCoreRebuild && !reviewedHandlingRebuild) {
      throw new Error(`Destructive SQL requires an explicit reviewed row-preserving rebuild: ${name}`);
    }
  }
}
process.stdout.write(`Validated ${names.length} migration file(s).\n`);
