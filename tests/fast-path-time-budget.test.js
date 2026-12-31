import test from "node:test";
import assert from "node:assert/strict";
import { DatabaseSync } from "node:sqlite";
import { readdir, readFile } from "node:fs/promises";
import { join } from "node:path";
import { createInterpretationSweeper } from "../src/infrastructure/interpretation/sweeper.js";
import { createReleaseForRetry } from "../src/infrastructure/interpretation/release-for-retry.js";
import { createChannelSweeper } from "../src/infrastructure/channel/sweeper.js";

async function migratedDatabase() {
  const db = new DatabaseSync(":memory:");
  const directory = new URL("../migrations/", import.meta.url);
  const names = (await readdir(directory)).filter(name => name.endsWith(".sql")).sort();
  for (const name of names) db.exec(await readFile(join(directory.pathname, name), "utf8"));
  db.exec("PRAGMA foreign_keys=OFF");
  return db;
}

function adapterFor(db) {
  return {
    prepare(sql) {
      return { bind(...values) { return { sql, values }; } };
    },
    async batch(list) {
      return list.map(item => ({ meta: { changes: Number(db.prepare(item.sql).run(...item.values).changes) } }));
    }
  };
}

function insertRunningJob(db, fence) {
  db.prepare("INSERT INTO interpretation_jobs (job_id,inbound_event_id,owner_user_id,status,lease_expires_at,fencing_token,current_reservation_id,created_at,updated_at) VALUES('j1','e1','u1','RUNNING','2026-12-31T12:05:00.000Z',?, 'r1','2026-12-31T12:00:00.000Z','2026-12-31T12:00:00.000Z')").run(fence);
}

test("releaseForRetry returns only the claimed job to pending with a new generation", async () => {
  const db = await migratedDatabase();
  insertRunningJob(db, "fence-1");
  const release = createReleaseForRetry(adapterFor(db), { clock: { now: () => "2026-12-31T12:00:30.000Z" } });
  const gate = { prepareRelease() { return []; } };
  const job = { job_id: "j1", fencing_token: "fence-1" };
  assert.deepEqual(await release({ job, reservation: { reservationId: "r1" }, gate }), { status: "released" });
  const row = db.prepare("SELECT status,lease_expires_at,fencing_token,current_reservation_id,generation FROM interpretation_jobs WHERE job_id='j1'").get();
  assert.equal(row.status, "PENDING");
  assert.equal(row.lease_expires_at, null);
  assert.equal(row.fencing_token, null);
  assert.equal(row.current_reservation_id, null);
  assert.equal(Number(row.generation), 1);
  assert.deepEqual(await release({ job, reservation: { reservationId: "r1" }, gate }), { status: "rejected" });
  db.close();
});

test("releaseForRetry refuses a job whose fence does not match", async () => {
  const db = await migratedDatabase();
  insertRunningJob(db, "fence-1");
  const release = createReleaseForRetry(adapterFor(db), { clock: { now: () => "2026-12-31T12:00:30.000Z" } });
  const gate = { prepareRelease() { return []; } };
  const result = await release({ job: { job_id: "j1", fencing_token: "other-fence" }, reservation: null, gate });
  assert.deepEqual(result, { status: "rejected" });
  assert.equal(db.prepare("SELECT status FROM interpretation_jobs WHERE job_id='j1'").get().status, "RUNNING");
  db.close();
});

test("interpretation sweeper hands the deadline to the runner and stops starting jobs when time is short", async () => {
  const calls = [];
  const jobRepository = {
    async recoverExpiredRunning() { return 0; },
    async expireOldPending() { return 0; },
    async createRecentJobs() { return 0; }
  };
  const runner = { async runOne(options) { calls.push(options); return { status: "released" }; } };
  const sweeper = createInterpretationSweeper({ jobRepository, runner, usageGate: null, enabled: "on" });
  const deadlineMs = Date.now() + 1000;
  await sweeper.run({ deadlineMs });
  assert.equal(calls.length, 1);
  assert.equal(calls[0].deadlineMs, deadlineMs);
  assert.ok(Array.isArray(calls[0].excluded));
});

test("interpretation sweeper without a deadline behaves as before", async () => {
  const calls = [];
  const jobRepository = {
    async recoverExpiredRunning() { return 0; },
    async expireOldPending() { return 0; },
    async createRecentJobs() { return 0; }
  };
  const runner = { async runOne(options) { calls.push(options); return { status: "empty" }; } };
  const sweeper = createInterpretationSweeper({ jobRepository, runner, usageGate: null, enabled: "on" });
  await sweeper.run();
  assert.equal(calls.length, 1);
  assert.deepEqual(Object.keys(calls[0]), ["excluded"]);
});

test("channel fast path passes only a real deadline to the interpretation sweeper", async () => {
  const seen = [];
  const sweeper = createChannelSweeper({
    outboxRepository: { markExpiredSendingUnknown() {} },
    inboundRepository: { reconcileUnmatchedStatuses() {} },
    drain: async () => ({ processed: 0 }),
    clock: { now: () => "2026-12-31T12:00:00.000Z" },
    idGenerator: { next: () => "id" },
    interpretationSweeper: { async run(options) { seen.push(options); return {}; } },
    intakeSweeper: null,
    usageGate: null,
    outboundEnabled: "off"
  });
  await sweeper.runInboundFastPath({ deadlineMs: 123456 });
  await sweeper.runInboundFastPath();
  assert.deepEqual(seen[0], { deadlineMs: 123456 });
  assert.equal(seen[1], undefined);
});
