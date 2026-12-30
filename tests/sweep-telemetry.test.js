import test from "node:test";
import assert from "node:assert/strict";
import { readdir, readFile } from "node:fs/promises";
import { join, relative } from "node:path";
import {
  SWEEP_PHASE_NAMES, createSweepTelemetry, formatSweepTelemetry, emitSweepTelemetry, observeSweep
} from "../src/infrastructure/observability/sweep-telemetry.js";
import { createChannelSweeper } from "../src/infrastructure/channel/sweeper.js";

function fakeClock(start = 1_000_000) {
  let value = start;
  return { now: () => value, advance: ms => { value += ms; } };
}

function fakeD1() {
  const log = [];
  const real = new WeakSet();
  const makeStatement = (sql, params = []) => {
    const statement = {
      sql, params,
      bind(...next) { return makeStatement(sql, next); },
      async run() { log.push(["run", sql, params]); return { meta: { changes: 1 } }; },
      async all() { log.push(["all", sql, params]); return { results: [{ sql }] }; },
      async first() { log.push(["first", sql, params]); return { sql }; },
      async raw() { log.push(["raw", sql, params]); return [[sql]]; },
      marker() { return this === statement; }
    };
    real.add(statement);
    return statement;
  };
  return {
    log,
    prepare: sql => makeStatement(sql),
    async batch(statements) {
      log.push(["batch", statements.length]);
      for (const statement of statements) if (!real.has(statement)) throw new Error("foreign statement in batch");
      return statements.map(() => ({ meta: { changes: 1 } }));
    },
    extra() { return this === undefined ? "no-this" : "ok"; }
  };
}

test("counting D1 wrapper counts executions and batches without changing results", async () => {
  const telemetry = createSweepTelemetry();
  const db = fakeD1();
  const env = telemetry.wrapEnv({ DB: db, OTHER: "kept" });
  const statement = env.DB.prepare("SELECT 1").bind("a", 2);
  assert.deepEqual(await statement.first(), { sql: "SELECT 1" });
  assert.deepEqual(await statement.all(), { results: [{ sql: "SELECT 1" }] });
  assert.deepEqual(await statement.run(), { meta: { changes: 1 } });
  assert.deepEqual(await statement.raw(), [["SELECT 1"]]);
  assert.deepEqual(db.log.map(entry => entry[2]), [["a", 2], ["a", 2], ["a", 2], ["a", 2]]);
  const batch = await env.DB.batch([env.DB.prepare("A").bind(1), env.DB.prepare("B")]);
  assert.equal(batch.length, 2);
  assert.equal(env.OTHER, "kept");
  assert.deepEqual({ ...telemetry.counts }, { d1StatementCalls: 4, d1BatchCalls: 1, d1BatchMembers: 2, fetchCalls: 0, aiRunCalls: 0 });
  assert.equal(env.DB.extra(), "ok");
  assert.equal(statement.marker(), true);
});

test("counting D1 wrapper propagates errors unchanged", async () => {
  const telemetry = createSweepTelemetry();
  const failure = new Error("d1 failed");
  const db = { prepare: () => ({ bind() { return this; }, async run() { throw failure; } }), batch: async () => { throw failure; } };
  const env = telemetry.wrapEnv({ DB: db });
  await assert.rejects(() => env.DB.prepare("x").run(), error => error === failure);
  await assert.rejects(() => env.DB.batch([]), error => error === failure);
});

test("wrapEnv leaves unusable environments untouched and tolerates frozen input", () => {
  const telemetry = createSweepTelemetry();
  const noDb = {};
  assert.equal(telemetry.wrapEnv(noDb), noDb);
  assert.equal(telemetry.wrapEnv(null), null);
  const frozen = Object.freeze({ DB: fakeD1(), AI: { run: async () => "ok" }, KEEP: "value" });
  const wrapped = telemetry.wrapEnv(frozen);
  assert.equal(wrapped.KEEP, "value");
  assert.notEqual(wrapped.DB, frozen.DB);
  assert.notEqual(wrapped.AI, frozen.AI);
  const withoutAi = telemetry.wrapEnv({ DB: fakeD1() });
  assert.equal("AI" in withoutAi, false);
});

test("wrapEnv reads every other binding from the real env, including accessors, inherited getters and frozen envs", () => {
  const telemetry = createSweepTelemetry();
  class RuntimeEnv {
    get CLASS_SECRET() { return "class:" + this.hidden; }
  }
  const env = new RuntimeEnv();
  env.hidden = "inner";
  env.DB = fakeD1();
  env.ENUMERABLE = "e";
  Object.defineProperty(env, "OWN_ACCESSOR", { get() { return "own:" + this.hidden; }, enumerable: true, configurable: true });
  Object.defineProperty(env, "HIDDEN", { value: "h", enumerable: false });
  Object.freeze(env);
  const wrapped = telemetry.wrapEnv(env);
  assert.equal(wrapped.CLASS_SECRET, "class:inner", "inherited getters run with the real env as this");
  assert.equal(wrapped.OWN_ACCESSOR, "own:inner", "own accessors run with the real env as this");
  assert.equal(wrapped.ENUMERABLE, "e");
  assert.equal(wrapped.HIDDEN, "h");
  assert.equal("CLASS_SECRET" in wrapped, true);
  assert.equal("MISSING" in wrapped, false);
  assert.equal(wrapped.MISSING, undefined);
  assert.deepEqual(Object.keys(wrapped).sort(), ["DB", "ENUMERABLE", "OWN_ACCESSOR", "hidden"]);
  assert.deepEqual(Object.keys({ ...wrapped }).sort(), ["DB", "ENUMERABLE", "OWN_ACCESSOR", "hidden"]);
  assert.notEqual(wrapped.DB, env.DB);
  assert.equal(Object.isFrozen(env), true);
});

test("assignments to the wrapped env stay local and never modify the real env", () => {
  const telemetry = createSweepTelemetry();
  const env = { DB: fakeD1(), KEEP: "value" };
  const wrapped = telemetry.wrapEnv(env);
  wrapped.NEW_VALUE = 1;
  wrapped.KEEP = "changed";
  assert.equal(wrapped.NEW_VALUE, 1);
  assert.equal(wrapped.KEEP, "changed");
  assert.equal(env.NEW_VALUE, undefined);
  assert.equal(env.KEEP, "value");
  delete wrapped.NEW_VALUE;
  assert.equal(wrapped.NEW_VALUE, undefined);
});

test("documented uncounted D1 operations stay uncounted and still work", async () => {
  const telemetry = createSweepTelemetry();
  const db = { ...fakeD1(), async exec(sql) { return { count: 1, sql }; }, withSession() { return "session"; } };
  const env = telemetry.wrapEnv({ DB: db });
  assert.deepEqual(await env.DB.exec("SELECT 1"), { count: 1, sql: "SELECT 1" });
  assert.equal(env.DB.withSession(), "session");
  assert.deepEqual({ ...telemetry.counts }, { d1StatementCalls: 0, d1BatchCalls: 0, d1BatchMembers: 0, fetchCalls: 0, aiRunCalls: 0 });
});

test("AI wrapper counts run calls and forwards arguments, this and results", async () => {
  const telemetry = createSweepTelemetry();
  const seen = [];
  const ai = { name: "ai", async run(...args) { seen.push([this.name, ...args]); return { response: "x" }; } };
  const env = telemetry.wrapEnv({ DB: fakeD1(), AI: ai });
  assert.deepEqual(await env.AI.run("model", { prompt: "p" }), { response: "x" });
  assert.deepEqual(seen, [["ai", "model", { prompt: "p" }]]);
  assert.equal(telemetry.counts.aiRunCalls, 1);
});

test("counting fetch forwards arguments and results and counts calls", async () => {
  const telemetry = createSweepTelemetry();
  const calls = [];
  const wrapped = telemetry.countingFetch(async (...args) => { calls.push(args); return "response"; });
  assert.equal(await wrapped("https://example.invalid", { method: "POST" }), "response");
  assert.deepEqual(calls, [["https://example.invalid", { method: "POST" }]]);
  assert.equal(telemetry.counts.fetchCalls, 1);
});

test("phase timing returns the original value, rethrows the original error and ignores unknown names", async () => {
  const clock = fakeClock();
  const telemetry = createSweepTelemetry({ nowMs: clock.now });
  const value = await telemetry.phase("interpretation", async () => { clock.advance(40); return { same: true }; });
  assert.deepEqual(value, { same: true });
  const failure = new Error("boom");
  await assert.rejects(() => telemetry.phase("drain", async () => { clock.advance(7); throw failure; }), error => error === failure);
  await assert.rejects(() => telemetry.phase("intake", () => { throw failure; }), error => error === failure);
  assert.equal(await telemetry.phase("not_a_phase", async () => { clock.advance(500); return 5; }), 5);
  assert.deepEqual([...telemetry.phaseMs().entries()], [["interpretation", 40], ["drain", 7], ["intake", 0]]);
});

test("a throwing clock never prevents a phase, changes its result, or hides its error", async () => {
  const failOnCalls = new Set([2, 5, 6, 7]);
  let calls = 0;
  const telemetry = createSweepTelemetry({
    nowMs: () => { calls += 1; if (failOnCalls.has(calls)) throw new Error("clock broken"); return calls * 10; }
  });
  let ran = 0;
  assert.deepEqual(await telemetry.phase("drain", async () => { ran += 1; return { same: true }; }), { same: true });
  assert.equal(telemetry.phaseMs().size, 0, "start-time failure: the phase ran but was not timed");
  const failure = new Error("original failure");
  await assert.rejects(() => telemetry.phase("intake", async () => { ran += 1; throw failure; }), error => error === failure);
  assert.equal(telemetry.phaseMs().size, 0, "end-time failure: the original error is still rethrown");
  assert.equal(await telemetry.phase("usage", async () => { ran += 1; return 7; }), 7);
  assert.equal(ran, 3, "every phase body ran exactly once");
  assert.deepEqual([...telemetry.phaseMs().entries()], [], "both clock reads failed for the last phase");
  assert.equal(await telemetry.phase("interpretation", async () => { ran += 1; return "ok"; }), "ok");
  assert.deepEqual([...telemetry.phaseMs().keys()], ["interpretation"], "a healthy clock records timing again");
});

test("a clock that returns invalid values is ignored without affecting the phase", async () => {
  let value = 100;
  const telemetry = createSweepTelemetry({ nowMs: () => value });
  const result = await telemetry.phase("drain", async () => { value = Number.NaN; return "done"; });
  assert.equal(result, "done");
  assert.equal(telemetry.phaseMs().size, 0);
});

test("telemetry line contains only allowlisted counters, times and phase names", async () => {
  const clock = fakeClock(1_767_000_000_000);
  const telemetry = createSweepTelemetry({ nowMs: clock.now });
  telemetry.counts.d1StatementCalls = 12;
  telemetry.counts.d1BatchCalls = 3;
  telemetry.counts.d1BatchMembers = 20;
  telemetry.counts.fetchCalls = 1;
  telemetry.counts.aiRunCalls = 1;
  await telemetry.phase("drain", async () => { clock.advance(250); });
  clock.advance(1250);
  const line = formatSweepTelemetry(telemetry, {
    status: "ok", scheduledTimeMs: 1_767_000_000_000 - 43_000,
    result: {
      acknowledgements: 0, drained: 2,
      interpretations: { created: 1, recovered: 0, expired: 0, processed: 1, disabled: false },
      intake: { handled: 1, expired: 0, disabled: false },
      leaked: "15551234567 hello message text"
    }
  });
  assert.match(line, /^SWEEP_TELEMETRY( [a-z0-9_]+=[A-Za-z0-9_:.,-]+)+$/);
  assert.match(line, /status=ok/);
  assert.match(line, /start_delay_ms=43000/);
  assert.match(line, /duration_ms=1500/);
  assert.match(line, /phases_ms=drain:250 /);
  assert.match(line, /d1_statement_calls=12 d1_batch_calls=3 d1_batch_members=20 fetch_calls=1 ai_run_calls=1/);
  assert.match(line, /jobs_created=1 jobs_recovered=0 jobs_expired=0 jobs_processed=1 intake_handled=1 intake_expired=0 acknowledgements=0 drained=2$/);
  assert.equal(line.includes("15551234567"), false);
  assert.equal(line.includes("hello"), false);
});

test("telemetry line reports unknown for missing or malformed values and never throws", () => {
  const clock = fakeClock();
  const telemetry = createSweepTelemetry({ nowMs: clock.now });
  const line = formatSweepTelemetry(telemetry, {
    status: "weird", result: { drained: "7", interpretations: { processed: -1 }, intake: null, acknowledgements: 1.5 }
  });
  assert.match(line, /status=error/);
  assert.match(line, /start_delay_ms=unknown/);
  assert.match(line, /scheduled_at=unknown/);
  assert.match(line, /jobs_processed=unknown intake_handled=unknown/);
  assert.match(line, /acknowledgements=unknown drained=unknown/);
  assert.doesNotThrow(() => emitSweepTelemetry(telemetry, { status: "ok" }, () => { throw new Error("logger broken"); }));
  assert.doesNotThrow(() => emitSweepTelemetry(null, { status: "ok" }, () => { throw new Error("must not run"); }));
});

test("observeSweep logs once, returns the original result and reports failures through the original handler", async () => {
  const lines = [];
  const clock = fakeClock();
  const telemetry = createSweepTelemetry({ nowMs: clock.now });
  const result = Object.freeze({ drained: 1 });
  assert.equal(await observeSweep(Promise.resolve(result), { telemetry, log: line => lines.push(line) }), result);
  assert.equal(lines.length, 1);
  assert.match(lines[0], /status=ok/);
  let failures = 0;
  const outcome = await observeSweep(Promise.reject(new Error("sweep failed")), {
    telemetry, log: line => lines.push(line), onFailure: () => { failures += 1; }
  });
  assert.equal(outcome, undefined);
  assert.equal(failures, 1);
  assert.equal(lines.length, 2);
  assert.match(lines[1], /status=error/);
  const noTelemetry = await observeSweep(Promise.resolve(result), { telemetry: null, log: () => { throw new Error("must not log"); } });
  assert.equal(noTelemetry, result);
});

test("observeSweep keeps the original failure semantics even when the logger or the failure handler throws", async () => {
  const clock = fakeClock();
  const telemetry = createSweepTelemetry({ nowMs: clock.now });
  let handled = 0;
  const outcome = await observeSweep(Promise.reject(new Error("original sweep failure")), {
    telemetry,
    log: () => { throw new Error("logger broken"); },
    onFailure: () => { handled += 1; throw new Error("handler broken"); }
  });
  assert.equal(outcome, undefined, "like the original .catch(), the promise given to waitUntil resolves");
  assert.equal(handled, 1, "the failure handler still runs exactly once");
});

function sweeperHarness(trace) {
  const step = (name, value) => async (...args) => { trace.push(name); return typeof value === "function" ? value(...args) : value; };
  return {
    outboxRepository: { markExpiredSendingUnknown: step("outbox_expiry", 2) },
    inboundRepository: { reconcileUnmatchedStatuses: step("status_reconcile", 1) },
    acknowledgementService: { enqueuePending: step("acknowledgements", { examined: 3, enqueued: 2 }) },
    drain: step("drain", { processed: 4 }),
    clock: { now: () => "2026-12-30T05:16:00.000Z" },
    idGenerator: { next: () => "id" },
    acknowledgementEnabled: true,
    interpretationSweeper: { run: step("interpretation", { created: 1, recovered: 0, expired: 0, processed: 1, disabled: false }) },
    intakeSweeper: { run: step("intake", { handled: 1, expired: 0, disabled: false }) },
    usageGate: { sweep: step("usage", { expired: 0, reconciled: 0, settled: 0, warnings: 0 }) },
    outboundEnabled: "on"
  };
}

test("channel sweeper runs the same steps in the same order with identical results with or without telemetry", async () => {
  const plainTrace = [];
  const observedTrace = [];
  const plain = await createChannelSweeper(sweeperHarness(plainTrace)).run();
  const telemetry = createSweepTelemetry();
  const observed = await createChannelSweeper({ ...sweeperHarness(observedTrace), telemetry }).run();
  assert.deepEqual(observed, plain);
  assert.deepEqual(observedTrace, plainTrace);
  assert.deepEqual(plainTrace, ["outbox_expiry", "status_reconcile", "acknowledgements", "interpretation", "intake", "usage", "drain"]);
  assert.deepEqual([...telemetry.phaseMs().keys()], plainTrace);
  assert.deepEqual([...SWEEP_PHASE_NAMES], plainTrace);
  assert.equal(Object.isFrozen(observed), true);
});

test("channel sweeper skips disabled steps exactly as before and records only executed phases", async () => {
  const trace = [];
  const telemetry = createSweepTelemetry();
  const deps = { ...sweeperHarness(trace), acknowledgementEnabled: false, outboundEnabled: "off", interpretationSweeper: null, intakeSweeper: null, usageGate: null, telemetry };
  const result = await createChannelSweeper(deps).run();
  assert.deepEqual(trace, ["outbox_expiry", "status_reconcile"]);
  assert.deepEqual([...telemetry.phaseMs().keys()], ["outbox_expiry", "status_reconcile"]);
  assert.equal(result.outboundDisabled, true);
  assert.equal(result.drained, 0);
  assert.deepEqual({ ...result.interpretations }, { created: 0, recovered: 0, expired: 0, processed: 0, disabled: true });
});

test("channel sweeper failure propagates identically and stops later steps with telemetry enabled", async () => {
  const failure = new Error("interpretation failed");
  const makeDeps = trace => ({
    ...sweeperHarness(trace),
    interpretationSweeper: { run: async () => { trace.push("interpretation"); throw failure; } }
  });
  const plainTrace = [];
  const observedTrace = [];
  await assert.rejects(() => createChannelSweeper(makeDeps(plainTrace)).run(), error => error === failure);
  const telemetry = createSweepTelemetry();
  await assert.rejects(() => createChannelSweeper({ ...makeDeps(observedTrace), telemetry }).run(), error => error === failure);
  assert.deepEqual(observedTrace, plainTrace);
  assert.deepEqual(plainTrace, ["outbox_expiry", "status_reconcile", "acknowledgements", "interpretation"]);
  assert.equal(telemetry.phaseMs().has("interpretation"), true);
  assert.equal(telemetry.phaseMs().has("intake"), false);
});

test("channel sweeper still rejects incomplete dependencies", () => {
  assert.throws(() => createChannelSweeper({ ...sweeperHarness([]), outboxRepository: {} }), /Incomplete outboxRepository/);
  assert.throws(() => createChannelSweeper({ ...sweeperHarness([]), interpretationSweeper: {} }), /Interpretation sweeper is incomplete/);
});

test("a throwing clock does not change sweeper steps, order, results or errors", async () => {
  let broken = false;
  const telemetry = createSweepTelemetry({ nowMs: () => { if (broken) throw new Error("clock broken"); return 5; } });
  broken = true;
  const plainTrace = [];
  const observedTrace = [];
  const plain = await createChannelSweeper(sweeperHarness(plainTrace)).run();
  const observed = await createChannelSweeper({ ...sweeperHarness(observedTrace), telemetry }).run();
  assert.deepEqual(observed, plain);
  assert.deepEqual(observedTrace, plainTrace);
  const failure = new Error("interpretation failed");
  const failing = trace => ({ ...sweeperHarness(trace), interpretationSweeper: { run: async () => { trace.push("interpretation"); throw failure; } } });
  await assert.rejects(() => createChannelSweeper({ ...failing([]), telemetry }).run(), error => error === failure);
  assert.doesNotThrow(() => emitSweepTelemetry(telemetry, { status: "ok" }, () => { throw new Error("must not be reached or must be swallowed"); }));
});

const SOURCE_ROOT = new URL("../src/", import.meta.url).pathname;

async function sourceFiles(directory = SOURCE_ROOT) {
  const entries = await readdir(directory, { withFileTypes: true });
  const files = [];
  for (const entry of entries) {
    const path = join(directory, entry.name);
    if (entry.isDirectory()) files.push(...await sourceFiles(path));
    else if (entry.name.endsWith(".js")) files.push(path);
  }
  return files;
}

function withoutComments(source) {
  return source.replace(/\/\*[\s\S]*?\*\//g, "").replace(/(^|[^:])\/\/.*$/gm, "$1");
}

async function sourceFilesMatching(pattern) {
  const found = [];
  for (const file of await sourceFiles()) {
    if (pattern.test(withoutComments(await readFile(file, "utf8")))) found.push(relative(SOURCE_ROOT, file));
  }
  return found.sort();
}

test("the only AI binding call sites are the interpreter adapter and the telemetry wrapper around it", async () => {
  assert.deepEqual(await sourceFilesMatching(/\bAI\??\.run\b/), [
    "infrastructure/interpretation/cloudflare-ai-interpreter.js",
    "infrastructure/observability/sweep-telemetry.js"
  ]);
});

test("no source file calls global fetch directly, so provider calls use the injected fetchImpl", async () => {
  assert.deepEqual(await sourceFilesMatching(/(?:(?<!async )(?<![A-Za-z0-9_.$])fetch|globalThis\.fetch)\(/), []);
});

test("source does not use D1 operations that the telemetry wrapper does not count", async () => {
  assert.deepEqual(await sourceFilesMatching(/\b(?:db|DB)\.(?:exec|dump|withSession)\(/), []);
});
