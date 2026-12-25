import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { DatabaseSync } from "node:sqlite";
import { TRANSITIONS, transitionRows } from "../src/core/tasks/task-state.js";

async function migrated() {
  const db = new DatabaseSync(":memory:");
  db.exec(await readFile(new URL("../migrations/0001_core_foundation.sql", import.meta.url), "utf8"));
  db.exec(await readFile(new URL("../migrations/0002_core_batch_a.sql", import.meta.url), "utf8"));
  return db;
}

test("database transition edges exactly match the Core state table", async () => {
  const db = await migrated();
  try {
    const rows = db.prepare("SELECT from_state,to_state FROM allowed_transitions ORDER BY from_state,to_state").all();
    const expected = transitionRows().sort((a,b) => a.from.localeCompare(b.from) || a.to.localeCompare(b.to));
    assert.deepEqual(rows.map(r => ({ from: r.from_state, to: r.to_state })), expected);
    assert.equal(Object.keys(TRANSITIONS).length, 15);
  } finally { db.close(); }
});

test("foundation schema supports versioned tasks, unique transition IDs and approval ownership", async () => {
  const db = await migrated();
  try {
    db.prepare("INSERT INTO identities(user_id,lookup_hash,lookup_key_id,status,created_at,updated_at) VALUES(?,?,?,?,?,?)")
      .run("user-1","lookup-1","key-1","active","2026-12-25T00:00:00.000Z","2026-12-25T00:00:00.000Z");
    db.prepare("INSERT INTO core_tasks(task_id,status,lifecycle_status,created_at,updated_at,version,owner_user_id,plan_hash) VALUES(?,?,?,?,?,?,?,?)")
      .run("task-1","received","RECEIVED","2026-12-25T00:00:00.000Z","2026-12-25T00:00:00.000Z",1,"user-1","plan-1");
    db.prepare("INSERT INTO core_task_events(event_id,task_id,event_type,occurred_at,payload_json,integrity_hash,sequence_no,actor,previous_hash,transition_id) VALUES(?,?,?,?,?,?,?,?,?,?)")
      .run("event-1","task-1","TASK_CLARIFYING","2026-12-25T00:00:01.000Z","{}","hash-1",2,"user",null,"transition-1");
    assert.throws(() => db.prepare("INSERT INTO core_task_events(event_id,task_id,event_type,occurred_at,payload_json,integrity_hash,sequence_no,actor,previous_hash,transition_id) VALUES(?,?,?,?,?,?,?,?,?,?)")
      .run("event-2","task-1","TASK_READY","2026-12-25T00:00:02.000Z","{}","hash-2",3,"user","hash-1","transition-1"), /UNIQUE constraint failed/);
    assert.equal(db.prepare("PRAGMA foreign_key_check").all().length, 0);
    assert.throws(() => db.prepare("UPDATE core_task_events SET payload_json='tampered' WHERE event_id='event-1'").run(), /task events are immutable/);
    assert.throws(() => db.prepare("DELETE FROM core_task_events WHERE event_id='event-1'").run(), /task events are immutable/);
  } finally { db.close(); }
});

test("forward rebuild preserves legacy tasks and events while removing the old status constraint", async () => {
  const db = new DatabaseSync(":memory:");
  try {
    db.exec(await readFile(new URL("../migrations/0001_core_foundation.sql", import.meta.url), "utf8"));
    db.prepare("INSERT INTO core_tasks(task_id,status,created_at,updated_at,version) VALUES(?,?,?,?,?)")
      .run("legacy-task","proposed","2026-12-24T00:00:00.000Z","2026-12-24T01:00:00.000Z",3);
    db.prepare("INSERT INTO core_task_events(event_id,task_id,event_type,occurred_at,payload_json,integrity_hash) VALUES(?,?,?,?,?,?)")
      .run("legacy-event","legacy-task","TASK_PROPOSED","2026-12-24T00:30:00.000Z","{}","legacy-hash");
    db.exec(await readFile(new URL("../migrations/0002_core_batch_a.sql", import.meta.url), "utf8"));
    const task = db.prepare("SELECT status,lifecycle_status,version,owner_user_id FROM core_tasks WHERE task_id=?").get("legacy-task");
    assert.equal(task.status,"proposed");
    assert.equal(task.lifecycle_status,"READY_FOR_REVIEW");
    assert.equal(task.version,3);
    assert.equal(task.owner_user_id,null);
    const event = db.prepare("SELECT event_type,integrity_hash,sequence_no FROM core_task_events WHERE event_id=?").get("legacy-event");
    assert.equal(event.event_type,"TASK_PROPOSED");
    assert.equal(event.integrity_hash,"legacy-hash");
    assert.equal(event.sequence_no,null);
    db.prepare("UPDATE core_tasks SET status='A_NEW_STATE' WHERE task_id=?").run("legacy-task");
    assert.equal(db.prepare("PRAGMA foreign_key_check").all().length,0);
  } finally { db.close(); }
});
