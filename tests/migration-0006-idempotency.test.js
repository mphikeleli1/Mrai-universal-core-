import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { DatabaseSync } from "node:sqlite";

const migrationDirectory = new URL("../migrations/", import.meta.url);
const migrationNames = [
  "0001_core_foundation.sql",
  "0002_channel_ingress.sql",
  "0003_interpretation.sql",
  "0004_intake.sql",
  "0005_usage_metering.sql",
  "0006_interpretation_runner_diagnostics.sql",
  "0007_interpretation_handling_reply_kinds.sql"
];

async function apply(db, names) {
  for (const name of names) {
    db.exec(await readFile(new URL(name, migrationDirectory), "utf8"));
  }
}

function runnerSchema(db) {
  return db.prepare(`
    SELECT type, name, tbl_name, sql
    FROM sqlite_master
    WHERE name IN (
      'interpretation_runner_daily',
      'idx_interpretation_runner_daily_day'
    )
    ORDER BY type, name
  `).all();
}

function fullSchema(db) {
  return db.prepare(`
    SELECT type, name, tbl_name, sql
    FROM sqlite_master
    WHERE name NOT LIKE 'sqlite_%'
    ORDER BY type, name
  `).all();
}

test("migration 0006 can be applied twice without changing its schema", async () => {
  const db = new DatabaseSync(":memory:");
  try {
    await apply(db, migrationNames.slice(0, 5));
    const migration = await readFile(new URL(migrationNames[5], migrationDirectory), "utf8");
    db.exec(migration);
    const afterFirst = runnerSchema(db);
    assert.equal(afterFirst.length, 2);
    db.exec(migration);
    assert.deepEqual(runnerSchema(db), afterFirst);
    assert.deepEqual(db.prepare("PRAGMA foreign_key_check").all(), []);
  } finally {
    db.close();
  }
});

test("migration 0006 is a no-op after a clean 0001-to-0007 migration", async () => {
  const db = new DatabaseSync(":memory:");
  try {
    await apply(db, migrationNames);
    const before = fullSchema(db);
    db.exec(await readFile(new URL(migrationNames[5], migrationDirectory), "utf8"));
    assert.deepEqual(fullSchema(db), before);
    assert.deepEqual(db.prepare("PRAGMA foreign_key_check").all(), []);
    assert.ok(db.prepare("SELECT 1 FROM sqlite_master WHERE type='trigger' AND name='interpretation_handling_no_update'").get());
    assert.ok(db.prepare("SELECT 1 FROM sqlite_master WHERE type='trigger' AND name='interpretation_handling_no_delete'").get());
  } finally {
    db.close();
  }
});
