import test from "node:test";
import assert from "node:assert/strict";
import { DatabaseSync } from "node:sqlite";
import { readdir, readFile } from "node:fs/promises";
import { join } from "node:path";
import { LIVE_PIPELINE_D1_QUERIES, LIVE_PIPELINE_RECENT_JOBS_QUERY } from "../scripts/report-live-pipeline-state.js";
import { createD1InterpretationJobRepository } from "../src/infrastructure/interpretation/job-repository.js";
import { completionTokensBucket, createInterpretationRunner } from "../src/infrastructure/interpretation/runner.js";

test("live pipeline diagnostic SQL runs against the complete migrated schema", async () => {
  const db = new DatabaseSync(":memory:");
  const directory = new URL("../migrations/", import.meta.url);
  const names = (await readdir(directory)).filter(name => name.endsWith(".sql")).sort();
  for (const name of names) db.exec(await readFile(join(directory.pathname, name), "utf8"));
  db.prepare("INSERT INTO interpretation_runner_daily (day_utc,event_code,event_count,updated_at) VALUES(date('now'),'RUN_INVOKED',1,datetime('now'))").run();
  const rows = LIVE_PIPELINE_D1_QUERIES.flatMap(query => db.prepare(query.sql).all());\n  assert.deepEqual(db.prepare(LIVE_PIPELINE_RECENT_JOBS_QUERY).all(), []);
  assert.ok(rows.some(row => row.metric === "active_routes"));
  assert.ok(rows.some(row => row.metric === "runner_events_30d"));
  db.close();
});

test("runner diagnostics persist only allowlisted daily aggregate counters", async () => {
  const db = new DatabaseSync(":memory:");
  db.exec(await readFile(new URL("../migrations/0006_interpretation_runner_diagnostics.sql", import.meta.url), "utf8"));
  const adapter = {
    prepare(sql) {
      return { bind(...values) { return { run() { return db.prepare(sql).run(...values); } }; } };
    }
  };
  const repository = createD1InterpretationJobRepository(adapter, {
    clock: { now: () => "2026-12-28T10:00:00.000Z" },
    idGenerator: { next: () => "unused" }
  });
  await repository.recordRunnerEvent("RUN_INVOKED", "2026-12-28T10:00:00.000Z");
  await repository.recordRunnerEvent("GATE_DENIED", "2026-12-28T10:01:00.000Z");
  await repository.recordRunnerEvent("GATE_DENIED", "2026-12-28T10:02:00.000Z");
  const rows = db.prepare("SELECT day_utc,event_code,event_count FROM interpretation_runner_daily ORDER BY event_code").all();
  assert.deepEqual(rows.map(row => [row.day_utc,row.event_code,row.event_count]), [
    ["2026-12-28","GATE_DENIED",2],
    ["2026-12-28","RUN_INVOKED",1]
  ]);
  assert.deepEqual(db.prepare("PRAGMA table_info(interpretation_runner_daily)").all().map(row => row.name),
    ["day_utc","event_code","event_count","updated_at"]);
  await assert.rejects(repository.recordRunnerEvent("USER_PHONE", "2026-12-28T10:00:00.000Z"), /Invalid interpretation runner diagnostic event/);
  db.close();
});

test("runner records a selected job and UsageGate denial without identifiers", async () => {
  const events = [];
  const jobRepository = {
    async findNextPending() { return { job_id: "internal-job", owner_user_id: "internal-user", generation: 0 }; },
    async claim() { throw new Error("claim must not run after a denied gate"); },
    async loadInbound() { throw new Error("not reached"); },
    async complete() { throw new Error("not reached"); },
    async failFinal() { throw new Error("not reached"); },
    async recordRunnerEvent(code) { events.push(code); }
  };
  const runner = createInterpretationRunner({
    jobRepository,
    payloadSealer: { open: async () => "", seal: async () => ({}) },
    activeSealKeyId: "test-key",
    clock: { now: () => "2026-12-28T10:00:00.000Z" },
    idGenerator: { next: () => "test-id" },
    enabled: "on",
    usageGate: null
  });
  assert.deepEqual(await runner.runOne(), { status: "denied", reason: "GATE_DENIED" });
  assert.deepEqual(events, ["RUN_INVOKED", "JOB_SELECTED", "GATE_DENIED"]);
});

test("a stalled diagnostic write cannot hold the interpretation runner indefinitely", async () => {
  const jobRepository = {
    async findNextPending() { throw new Error("disabled runner must not inspect jobs"); },
    async claim() { throw new Error("not reached"); },
    async loadInbound() { throw new Error("not reached"); },
    async complete() { throw new Error("not reached"); },
    async failFinal() { throw new Error("not reached"); },
    recordRunnerEvent() { return new Promise(() => {}); }
  };
  const runner = createInterpretationRunner({
    jobRepository,
    payloadSealer: { open: async () => "", seal: async () => ({}) },
    activeSealKeyId: "test-key",
    clock: { now: () => "2026-12-28T10:00:00.000Z" },
    idGenerator: { next: () => "test-id" },
    enabled: "off",
    usageGate: null
  });
  const started = Date.now();
  assert.deepEqual(await runner.runOne(), { status: "disabled", reason: "DISABLED" });
  assert.ok(Date.now() - started < 150, "diagnostic writes must have bounded latency");
});


test("completion token diagnostics use only the approved coarse buckets", () => {
  assert.deepEqual(
    [null, -1, 0, 1, 400, 401, 1999, 2000, 5000].map(completionTokensBucket),
    ["unknown", "unknown", "0", "1-400", "1-400", "401-1999", "401-1999", "2000+", "2000+"]
  );
});
