import test from "node:test";
import assert from "node:assert/strict";
import { DatabaseSync } from "node:sqlite";
import { readdir, readFile } from "node:fs/promises";
import { join } from "node:path";
import { LIVE_PIPELINE_D1_QUERIES } from "../scripts/report-live-pipeline-state.js";
import { createD1InterpretationJobRepository } from "../src/infrastructure/interpretation/job-repository.js";
import { createInterpretationRunner } from "../src/infrastructure/interpretation/runner.js";

test("live pipeline diagnostic SQL runs against the complete migrated schema", async () => {
  const db = new DatabaseSync(":memory:");
  const directory = new URL("../migrations/", import.meta.url);
  const names = (await readdir(directory)).filter(name => name.endsWith(".sql")).sort();
  for (const name of names) db.exec(await readFile(join(directory.pathname, name), "utf8"));
  db.prepare("INSERT INTO interpretation_runner_daily (day_utc,event_code,event_count,updated_at) VALUES(date('now'),'RUN_INVOKED',1,datetime('now'))").run();
  db.prepare("INSERT INTO runner_gate_denials (day_utc,reason,event_count,updated_at) VALUES(date('now'),'GATE_DENIED',1,datetime('now'))").run();
  const rows = LIVE_PIPELINE_D1_QUERIES.flatMap(query => db.prepare(query.sql).all());
  assert.ok(rows.some(row => row.metric === "active_routes"));
  assert.ok(rows.some(row => row.metric === "runner_events_30d"));
  assert.ok(rows.some(row => row.metric === "runner_gate_denials"));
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


test("all fixed UsageGate denial reasons persist as daily aggregates", async () => {
  const db = new DatabaseSync(":memory:");
  db.exec(await readFile(new URL("../migrations/0007_runner_gate_denials.sql", import.meta.url), "utf8"));
  const adapter = {
    prepare(sql) {
      return { bind(...values) {
        return { run() { return db.prepare(sql).run(...values); } };
      } };
    }
  };
  const repository = createD1InterpretationJobRepository(adapter, {
    clock: { now: () => "2026-12-28T10:00:00.000Z" },
    idGenerator: { next: () => "unused" }
  });
  const reasons = ["GATE_DENIED","COST_BOUND_UNAVAILABLE","COST_BOUND_INVALID","STALE_GENERATION","ALLOWANCE_EXHAUSTED","COST_CEILING_REACHED"];
  for (const reason of reasons) await repository.recordGateDenial(reason, "2026-12-28T10:00:00.000Z");
  const rows = db.prepare("SELECT day_utc,reason,event_count FROM runner_gate_denials ORDER BY reason").all();
  assert.deepEqual(rows.map(row => row.reason), [...reasons].sort());
  assert.ok(rows.every(row => row.day_utc === "2026-12-28" && row.event_count === 1));
  await assert.rejects(repository.recordGateDenial("private-user-text", "2026-12-28T10:00:00.000Z"));
  db.close();
});

test("failed gate diagnostic write does not change the authoritative denial", async () => {
  const jobRepository = {
    async findNextPending() { return { job_id: "j", owner_user_id: "u", generation: 0 }; },
    async claim() { throw new Error("must not claim after denial"); },
    async loadInbound() {}, async complete() {}, async failFinal() {},
    async recordGateDenial() { throw new Error("diagnostic unavailable"); },
    async recordRunnerEvent() {}
  };
  const runner = createInterpretationRunner({
    jobRepository, payloadSealer: { open: async () => "", seal: async () => ({}) },
    activeSealKeyId: "test-key", clock: { now: () => "2026-12-28T10:00:00.000Z" },
    idGenerator: { next: () => "id" }, enabled: "on",
    usageGate: { async reserve() { return { allowed: false, reason: "ALLOWANCE_EXHAUSTED" }; } }
  });
  assert.deepEqual(await runner.runOne(), { status: "denied", reason: "GATE_DENIED" });
});


test("runner records each fixed UsageGate denial reason and normalizes unknown reasons", async () => {
  const reasons = [
    "GATE_DENIED",
    "COST_BOUND_UNAVAILABLE",
    "COST_BOUND_INVALID",
    "STALE_GENERATION",
    "ALLOWANCE_EXHAUSTED",
    "COST_CEILING_REACHED",
    "UNRECOGNIZED_PRIVATE_REASON"
  ];
  const recorded = [];
  const jobRepository = {
    async findNextPending() { return { job_id: "job", owner_user_id: "user", generation: 0 }; },
    async claim() { throw new Error("claim must not run after denial"); },
    async loadInbound() {}, async complete() {}, async failFinal() {},
    async recordGateDenial(reason) { recorded.push(reason); },
    async recordRunnerEvent() {}
  };
  for (const reason of reasons) {
    const runner = createInterpretationRunner({
      jobRepository,
      payloadSealer: { open: async () => "", seal: async () => ({}) },
      activeSealKeyId: "test-key",
      clock: { now: () => "2026-12-28T10:00:00.000Z" },
      idGenerator: { next: () => "test-id" },
      enabled: "on",
      usageGate: {
        async reserve() { return { allowed: false, reason }; },
        prepareCommit() { return []; },
        prepareRelease() { return []; },
        reservationGuard() { return { sql: "1=1", params: [] }; }
      }
    });
    assert.deepEqual(await runner.runOne(), { status: "denied", reason: "GATE_DENIED" });
  }
  assert.deepEqual(recorded, [
    "GATE_DENIED",
    "COST_BOUND_UNAVAILABLE",
    "COST_BOUND_INVALID",
    "STALE_GENERATION",
    "ALLOWANCE_EXHAUSTED",
    "COST_CEILING_REACHED",
    "GATE_DENIED"
  ]);
});
