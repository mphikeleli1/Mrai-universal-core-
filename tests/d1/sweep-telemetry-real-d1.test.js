import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { createRequire } from "node:module";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync } from "node:fs";
import { delimiter, dirname, join, resolve } from "node:path";
import { pathToFileURL } from "node:url";
import { createSweepTelemetry } from "../../src/infrastructure/observability/sweep-telemetry.js";
import { createChannelRuntime } from "../../src/infrastructure/channel/runtime.js";
import { createD1UsageGate } from "../../src/infrastructure/interpretation/d1-usage-gate.js";
import { createD1InterpretationJobRepository } from "../../src/infrastructure/interpretation/job-repository.js";
import { createInterpretationRunner } from "../../src/infrastructure/interpretation/runner.js";
import { createFakeInterpreter } from "../../src/infrastructure/interpretation/fake-interpreter.js";
import { createD1IntakeHandler } from "../../src/infrastructure/intake/handler.js";
import { createD1TaskRepository } from "../../src/infrastructure/d1/task-repository.js";
import { createCapabilityRegistry } from "../../src/core/capabilities/registry.js";

function findWrangler() {
  for (const directory of (process.env.PATH ?? "").split(delimiter)) {
    const executable = join(directory, process.platform === "win32" ? "wrangler.cmd" : "wrangler");
    if (!existsSync(executable)) continue;
    try {
      const real = realpathSync(executable), root = dirname(dirname(real));
      return createRequire(join(root, "package.json")).resolve("wrangler");
    } catch {}
  }
  throw new Error("Wrangler was not found. Run this file through npm run test:d1.");
}
const wrangler = await import(pathToFileURL(findWrangler()).href);
const root = resolve(new URL("../..", import.meta.url).pathname);
const localDir = join(root, ".local");
mkdirSync(localDir, { recursive: true });
const persistPath = mkdtempSync(join(localDir, "d1-sweep-telemetry-"));
const configPath = join(root, "wrangler.jsonc");
const now = "2026-12-29T10:00:00.000Z";
const insertIdentity = "INSERT INTO identities(user_id,lookup_hash,lookup_key_id,status,created_at,updated_at) VALUES(?,?,?,'active',?,?)";
let proxy, rawDb, telemetry, wrapped;
let id = 0;
const idGenerator = { next: () => "sweep-telemetry-" + (++id) };
const clock = { now: () => now };
let fixtureSequence = 0;

before(async () => {
  execFileSync("wrangler", ["d1", "migrations", "apply", "mrai-core-local-tests", "--local", "--config", configPath, "--persist-to", persistPath],
    { cwd: root, stdio: "inherit", env: { ...process.env, CLOUDFLARE_SEND_METRICS: "false" } });
  proxy = await wrangler.getPlatformProxy({ configPath, persist: { path: join(persistPath, "v3") }, remoteBindings: false });
  rawDb = proxy.env.DB;
  telemetry = createSweepTelemetry();
  wrapped = telemetry.wrapEnv({ DB: rawDb }).DB;
  assert.notEqual(wrapped, rawDb, "the telemetry wrapper must be active in these tests");
  for (const name of ["20261228-testing-limits.sql", "20261228-gemma4-cost-bounds.sql", "20261229-gemma4-output-budget.sql"]) {
    await applyReviewedFixtureSql(name);
  }
});
after(async () => {
  await proxy?.dispose?.();
  rmSync(persistPath, { recursive: true, force: true });
});

function splitSqlStatements(source) {
  const statements = [];
  let current = "", quoted = false;
  for (let index = 0; index < source.length; index++) {
    const character = source[index];
    if (character === "'") {
      current += character;
      if (quoted && source[index + 1] === "'") {
        current += source[++index];
        continue;
      }
      quoted = !quoted;
    } else if (character === ";" && !quoted) {
      if (current.trim()) statements.push(current.trim());
      current = "";
    } else current += character;
  }
  if (quoted) throw new Error("Unterminated SQL string in reviewed fixture");
  if (current.trim()) statements.push(current.trim());
  return statements;
}

async function applyReviewedFixtureSql(name) {
  const source = readFileSync(join(root, "sql/live-reviewed", name), "utf8").replace(/^--.*$/gm, "");
  for (const statement of splitSqlStatements(source)) await rawDb.prepare(statement).run();
}

function base64url(seed) {
  const bytes = Uint8Array.from({ length: 32 }, (_, i) => (seed + i) & 255);
  let binary = "";
  for (const byte of bytes) binary += String.fromCharCode(byte);
  return btoa(binary).replace(/=/g, "").replace(/\+/g, "-").replace(/\//g, "_");
}

function counts() {
  return { ...telemetry.counts };
}

async function failureOf(work) {
  try {
    await work();
  } catch (error) {
    return error;
  }
  return null;
}

function describeError(error) {
  return { constructorName: error?.constructor?.name, message: String(error?.message), causeMessage: error?.cause ? String(error.cause.message ?? error.cause) : null };
}

test("wrapping the platform environment keeps every binding reachable", () => {
  const original = proxy.env;
  const environment = telemetry.wrapEnv(original);
  for (const key of Object.keys(original)) {
    assert.ok(key in environment, "binding " + key + " is still reachable");
    if (key !== "DB" && key !== "AI") assert.equal(environment[key], original[key], "binding " + key + " is unchanged");
  }
  assert.notEqual(environment.DB, original.DB, "DB is the counting wrapper");
  assert.equal(typeof environment.DB.prepare, "function");
});

test("the real runtime reads the same bindings through the wrapper and sweeps the real D1 identically", async () => {
  const baseEnv = {
    DB: rawDb,
    MRAI_HMAC_KEYS: JSON.stringify({ "hmac-telemetry": base64url(1) }),
    MRAI_SEAL_KEYS: JSON.stringify({ "seal-telemetry": base64url(2) }),
    MRAI_ACTIVE_HMAC_KEY_ID: "hmac-telemetry",
    MRAI_ACTIVE_SEAL_KEY_ID: "seal-telemetry",
    GREEN_API_WEBHOOK_TOKEN: "green-api-webhook-token-that-is-long-enough",
    GREEN_API_INSTANCE_ID: "test-instance",
    GREEN_API_API_TOKEN: "test-api-token",
    GREEN_API_BASE_URL: "https://api.green-api.com",
    OUTBOUND_ENABLED: "off",
    APP_ENV: "test",
    USAGE_ENFORCEMENT: "enforce"
  };
  const readKeys = new Set();
  const recording = new Proxy(baseEnv, {
    get(target, property) {
      readKeys.add(String(property));
      return Reflect.get(target, property, target);
    }
  });
  const plainResult = await createChannelRuntime(baseEnv).sweeper.run();
  const before = counts();
  const observedEnv = telemetry.wrapEnv(recording);
  const observedRuntime = createChannelRuntime(observedEnv, { fetchImpl: telemetry.countingFetch(fetch), telemetry });
  const observedResult = await observedRuntime.sweeper.run();
  assert.deepEqual(observedResult, plainResult, "the sweep over the real D1 returns the same result with the wrapper");
  for (const required of [
    "MRAI_HMAC_KEYS", "MRAI_SEAL_KEYS", "MRAI_ACTIVE_HMAC_KEY_ID", "MRAI_ACTIVE_SEAL_KEY_ID",
    "GREEN_API_WEBHOOK_TOKEN", "GREEN_API_INSTANCE_ID", "GREEN_API_API_TOKEN", "GREEN_API_BASE_URL", "OUTBOUND_ENABLED",
    "APP_ENV", "USAGE_ENFORCEMENT"
  ]) {
    assert.ok(readKeys.has(required), "the runtime read " + required);
  }
  for (const key of readKeys) {
    if (key === "DB" || key === "AI") continue;
    assert.equal(observedEnv[key], baseEnv[key], "binding " + key + " resolves to the same value through the wrapper");
  }
  const after = counts();
  assert.ok(after.d1StatementCalls > before.d1StatementCalls, "the real sweep's D1 statements were counted");
  assert.ok(telemetry.phaseMs().has("outbox_expiry"), "the sweep phases were timed");
  assert.ok(telemetry.phaseMs().has("usage"), "the real D1 usage gate sweep ran and was timed");
});

test("wrapped statements return the same results as the real D1 binding for every execution method", async () => {
  const user = "telemetry-equivalence-user";
  const before = counts();
  const inserted = await wrapped.prepare(insertIdentity).bind(user, "telemetry-equivalence-hash", "lookup-key", now, now).run();
  assert.equal(inserted.meta.changes, 1);
  const query = "SELECT user_id,status FROM identities WHERE user_id=?";
  assert.deepEqual(await wrapped.prepare(query).bind(user).first(), await rawDb.prepare(query).bind(user).first());
  assert.equal(await wrapped.prepare(query).bind(user).first("status"), await rawDb.prepare(query).bind(user).first("status"));
  assert.deepEqual((await wrapped.prepare(query).bind(user).all()).results, (await rawDb.prepare(query).bind(user).all()).results);
  assert.deepEqual(await wrapped.prepare(query).bind(user).raw(), await rawDb.prepare(query).bind(user).raw());
  assert.equal(await wrapped.prepare(query).bind("telemetry-missing-user").first(), await rawDb.prepare(query).bind("telemetry-missing-user").first());
  const update = "UPDATE identities SET status=status WHERE user_id=?";
  assert.equal((await wrapped.prepare(update).bind(user).run()).meta.changes, (await rawDb.prepare(update).bind(user).run()).meta.changes);
  const after = counts();
  assert.equal(after.d1StatementCalls - before.d1StatementCalls, 7, "only the seven wrapped executions are counted, not the unwrapped ones");
  assert.equal(after.d1BatchCalls - before.d1BatchCalls, 0);
});

test("a wrapped batch executes on the real binding like an unwrapped batch, including mixed statements", async () => {
  const before = counts();
  const wrappedResult = await wrapped.batch([
    wrapped.prepare(insertIdentity).bind("telemetry-batch-wrapped-1", "telemetry-batch-hash-1", "lookup-key", now, now),
    wrapped.prepare(insertIdentity).bind("telemetry-batch-wrapped-2", "telemetry-batch-hash-2", "lookup-key", now, now)
  ]);
  const rawResult = await rawDb.batch([
    rawDb.prepare(insertIdentity).bind("telemetry-batch-raw-1", "telemetry-batch-hash-3", "lookup-key", now, now),
    rawDb.prepare(insertIdentity).bind("telemetry-batch-raw-2", "telemetry-batch-hash-4", "lookup-key", now, now)
  ]);
  assert.equal(wrappedResult.length, rawResult.length);
  assert.deepEqual(wrappedResult.map(item => item.meta.changes), rawResult.map(item => item.meta.changes));
  const mixed = await wrapped.batch([
    wrapped.prepare(insertIdentity).bind("telemetry-batch-mixed-1", "telemetry-batch-hash-5", "lookup-key", now, now),
    rawDb.prepare(insertIdentity).bind("telemetry-batch-mixed-2", "telemetry-batch-hash-6", "lookup-key", now, now)
  ]);
  assert.deepEqual(mixed.map(item => item.meta.changes), [1, 1]);
  const stored = await rawDb.prepare("SELECT COUNT(*) AS n FROM identities WHERE user_id LIKE 'telemetry-batch-%'").first();
  assert.equal(stored.n, 6);
  const after = counts();
  assert.equal(after.d1BatchCalls - before.d1BatchCalls, 2);
  assert.equal(after.d1BatchMembers - before.d1BatchMembers, 4);
  assert.equal(after.d1StatementCalls - before.d1StatementCalls, 0, "batch members are not also counted as statement calls");
});

test("wrapped statements and batches fail with the same errors as the real D1 binding", async () => {
  await rawDb.prepare(insertIdentity).bind("telemetry-duplicate-user", "telemetry-duplicate-hash", "lookup-key", now, now).run();
  const duplicateInsert = db => db.prepare(insertIdentity).bind("telemetry-duplicate-user", "telemetry-duplicate-hash-2", "lookup-key", now, now).run();
  const wrappedDuplicate = await failureOf(() => duplicateInsert(wrapped));
  const rawDuplicate = await failureOf(() => duplicateInsert(rawDb));
  assert.ok(wrappedDuplicate && rawDuplicate, "both calls must fail");
  assert.deepEqual(describeError(wrappedDuplicate), describeError(rawDuplicate));

  const invalidSql = db => db.prepare("SELEKT 1").run();
  const wrappedInvalid = await failureOf(() => invalidSql(wrapped));
  const rawInvalid = await failureOf(() => invalidSql(rawDb));
  assert.ok(wrappedInvalid && rawInvalid, "both invalid statements must fail");
  assert.deepEqual(describeError(wrappedInvalid), describeError(rawInvalid));

  const failingBatch = (db, firstId) => db.batch([
    db.prepare(insertIdentity).bind(firstId, "telemetry-atomic-hash-" + firstId, "lookup-key", now, now),
    db.prepare(insertIdentity).bind("telemetry-duplicate-user", "telemetry-duplicate-hash-3", "lookup-key", now, now)
  ]);
  const wrappedBatchError = await failureOf(() => failingBatch(wrapped, "telemetry-atomic-wrapped"));
  const rawBatchError = await failureOf(() => failingBatch(rawDb, "telemetry-atomic-raw"));
  assert.ok(wrappedBatchError && rawBatchError, "both failing batches must fail");
  assert.deepEqual(describeError(wrappedBatchError), describeError(rawBatchError));
  const leftovers = await rawDb.prepare("SELECT COUNT(*) AS n FROM identities WHERE user_id IN ('telemetry-atomic-wrapped','telemetry-atomic-raw')").first();
  assert.equal(leftovers.n, 0, "a failed batch is atomic with or without the wrapper");
});

async function makeFixture(responses) {
  const suffix = String(++fixtureSequence);
  const owner = "telemetry-real-user-" + suffix;
  const conversation = "telemetry-real-conversation-" + suffix;
  const inboundEvent = "telemetry-real-event-" + suffix;
  const inboundPayload = "telemetry-real-inbound-payload-" + suffix;
  const plaintextByPayload = new Map();
  const payloadSealer = {
    async seal({ payloadId, ownerUserId, purpose, plaintext, keyId }) {
      plaintextByPayload.set(payloadId, plaintext);
      return { payloadId, ownerUserId, purpose, keyId, algorithm: "AES-256-GCM",
        nonceB64: "bm9uY2U=", ciphertextB64: "Y2lwaGVydGV4dA==", authTagB64: "YXV0aFRhZw==" };
    },
    async open({ payloadId }) {
      if (!plaintextByPayload.has(payloadId)) throw new Error("sealed fixture payload missing");
      return plaintextByPayload.get(payloadId);
    }
  };
  await wrapped.prepare("INSERT INTO identities(user_id,lookup_hash,lookup_key_id,status,created_at,updated_at) VALUES(?,?,?,'active',?,?)")
    .bind(owner, "lookup-telemetry-real-" + suffix, "lookup-key", now, now).run();
  await wrapped.prepare("INSERT INTO conversations(conversation_id,owner_user_id,channel,status,created_at,updated_at) VALUES(?,?,'whatsapp','active',?,?)")
    .bind(conversation, owner, now, now).run();
  const sealed = await payloadSealer.seal({ payloadId: inboundPayload, ownerUserId: owner,
    purpose: "whatsapp-inbound", plaintext: JSON.stringify({ type: "text", text: "What can you do?" }), keyId: "seal-key" });
  await wrapped.prepare(`INSERT INTO protected_payloads
    (payload_id,owner_user_id,purpose,key_id,algorithm,nonce_b64,ciphertext_b64,auth_tag_b64,created_at)
    VALUES(?,?,?,?,?,?,?,?,?)`)
    .bind(inboundPayload, owner, "whatsapp-inbound", "seal-key", sealed.algorithm,
      sealed.nonceB64, sealed.ciphertextB64, sealed.authTagB64, now).run();
  await wrapped.prepare(`INSERT INTO inbound_events
    (event_id,channel,provider_message_id,provider_event_type,provider_status,owner_user_id,
     conversation_id,payload_id,provider_timestamp,received_at,processing_status)
    VALUES(?,'whatsapp',?,'incomingMessageReceived',NULL,?,?,?,?,?,'RECEIVED_PENDING_INTERPRETATION')`)
    .bind(inboundEvent, "provider-telemetry-real-message-" + suffix, owner, conversation, inboundPayload, 1798548000, now).run();

  const jobRepository = createD1InterpretationJobRepository(wrapped, { clock, idGenerator });
  assert.equal(await jobRepository.createRecentJobs({ limit: 10 }), 1, "the inbound event creates one interpretation job");
  const usageGate = createD1UsageGate({ db: wrapped, clock, idGenerator });
  const interpreterPort = createFakeInterpreter({ responses });
  const runner = createInterpretationRunner({
    jobRepository, interpreterPort, usageGate, payloadSealer, activeSealKeyId: "seal-key",
    clock, idGenerator, appEnv: "test", enforcement: "off", enabled: "on"
  });
  const taskRepository = createD1TaskRepository(wrapped, { now: () => new Date(now) });
  const intakeHandler = createD1IntakeHandler({
    db: wrapped, taskRepository, payloadSealer, activeSealKeyId: "seal-key", clock, idGenerator,
    capabilityRegistry: createCapabilityRegistry([]), enabled: "on"
  });
  return { conversation, inboundEvent, jobRepository, interpreterPort, runner, intakeHandler };
}

const informational = { v: 1, kind: "informational", language: "en",
  summary: "I can help with requests and questions.", capability_id: null,
  clarification: null, confidence: "medium", flags: [] };

test("the real job, usage-gate and intake path completes through the wrapped real D1 binding", async () => {
  const before = counts();
  const fixture = await makeFixture([{ outcome: "ok", raw: JSON.stringify(informational) }]);
  const result = await fixture.runner.runOne();
  assert.equal(result.status, "done");
  assert.equal(await fixture.jobRepository.createRecentJobs({ limit: 10 }), 0, "no duplicate job is created");
  const handled = await fixture.intakeHandler.handlePending({ limit: 10 });
  assert.equal(handled.handled, 1);
  assert.equal(fixture.interpreterPort.calls, 1, "exactly one interpreter call");
  const job = await rawDb.prepare("SELECT job_id,status FROM interpretation_jobs WHERE inbound_event_id=?").bind(fixture.inboundEvent).first();
  assert.equal(job.status, "DONE");
  const reservation = await rawDb.prepare("SELECT reservation_id,status FROM usage_reservations WHERE job_id=?").bind(job.job_id).first();
  assert.equal(reservation.status, "COMMITTED");
  const allocation = await rawDb.prepare("SELECT status FROM usage_reservation_allocations WHERE reservation_id=?").bind(reservation.reservation_id).first();
  assert.equal(allocation.status, "COMMITTED");
  const interpretation = await rawDb.prepare("SELECT interpretation_id FROM interpretations WHERE job_id=?").bind(job.job_id).first();
  const outbox = await rawDb.prepare("SELECT idempotency_key,status FROM outbound_messages WHERE conversation_id=?").bind(fixture.conversation).all();
  assert.deepEqual(outbox.results, [{ idempotency_key: "intake:" + interpretation.interpretation_id + ":reply", status: "PENDING" }]);
  const after = counts();
  assert.ok(after.d1StatementCalls > before.d1StatementCalls, "statements were counted");
  assert.ok(after.d1BatchCalls - before.d1BatchCalls >= 3, "reserve, complete and intake batches were counted");
  assert.equal(after.aiRunCalls, before.aiRunCalls, "the fake interpreter makes no AI binding call");
});

test("three invalid interpreter attempts still release the reservation and queue no reply through the wrapped binding", async () => {
  const fixture = await makeFixture([
    { outcome: "ok", raw: "not JSON" },
    { outcome: "ok", raw: "not JSON" },
    { outcome: "ok", raw: "not JSON" }
  ]);
  const result = await fixture.runner.runOne();
  assert.equal(result.status, "failed");
  assert.equal(result.reason, "ATTEMPTS_EXHAUSTED");
  assert.equal(fixture.interpreterPort.calls, 3);
  const job = await rawDb.prepare("SELECT job_id,status FROM interpretation_jobs WHERE inbound_event_id=?").bind(fixture.inboundEvent).first();
  assert.equal(job.status, "FAILED_FINAL");
  const reservations = await rawDb.prepare("SELECT status FROM usage_reservations WHERE job_id=?").bind(job.job_id).all();
  assert.equal(reservations.results.length, 1);
  assert.equal(reservations.results[0].status, "RELEASED");
  const outbound = await rawDb.prepare("SELECT COUNT(*) AS n FROM outbound_messages WHERE conversation_id=?").bind(fixture.conversation).first();
  assert.equal(outbound.n, 0);
});
