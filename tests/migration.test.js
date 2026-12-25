import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { DatabaseSync } from "node:sqlite";

test("core migration creates task and event tables with enforced relationships", async () => {
  const sql = await readFile(new URL("../migrations/0001_core_foundation.sql", import.meta.url), "utf8");
  const db = new DatabaseSync(":memory:");
  try {
    db.exec(sql);
    db.prepare("INSERT INTO core_tasks (task_id, status, created_at, updated_at) VALUES (?, ?, ?, ?)")
      .run("task-1", "received", "2026-12-25T00:00:00Z", "2026-12-25T00:00:00Z");
    db.prepare("INSERT INTO core_task_events (event_id, task_id, event_type, occurred_at) VALUES (?, ?, ?, ?)")
      .run("event-1", "task-1", "received", "2026-12-25T00:00:00Z");
    assert.throws(() => db.prepare(
      "INSERT INTO core_task_events (event_id, task_id, event_type, occurred_at) VALUES (?, ?, ?, ?)"
    ).run("event-2", "missing-task", "received", "2026-12-25T00:00:00Z"));
    assert.equal(db.prepare("SELECT COUNT(*) AS count FROM core_task_events").get().count, 1);
  } finally {
    db.close();
  }
});
