import test from "node:test";
import assert from "node:assert/strict";
import { DatabaseSync } from "node:sqlite";
import { readdir, readFile } from "node:fs/promises";
import { join } from "node:path";
import { createD1InterpretationJobRepository } from "../src/infrastructure/interpretation/job-repository.js";
import { createInterpretationRunner } from "../src/infrastructure/interpretation/runner.js";
import { createFakeInterpreter } from "../src/infrastructure/interpretation/fake-interpreter.js";
import { createD1IntakeHandler } from "../src/infrastructure/intake/handler.js";
import { createD1TaskRepository } from "../src/infrastructure/d1/task-repository.js";
import { createCapabilityRegistry } from "../src/core/capabilities/registry.js";

function d1Adapter(database) {
  return {
    prepare(sql) {
      let params = [];
      return {
        sql,
        bind(...values) { params = values; return this; },
        run() { const result = database.prepare(sql).run(...params); return { meta: { changes: result.changes } }; },
        first() { return database.prepare(sql).get(...params) ?? null; },
        all() { return { results: database.prepare(sql).all(...params) }; }
      };
    },
    batch(statements) {
      database.exec("BEGIN");
      try {
        const results = statements.map(statement => statement.run());
        database.exec("COMMIT");
        return results;
      } catch (error) {
        database.exec("ROLLBACK");
        throw error;
      }
    }
  };
}

async function makeFixture(raw) {
  const database = new DatabaseSync(":memory:");
  database.exec("PRAGMA foreign_keys = ON");
  const migrations = new URL("../migrations/", import.meta.url);
  const names = (await readdir(migrations)).filter(name => name.endsWith(".sql")).sort();
  for (const name of names) database.exec(await readFile(join(migrations.pathname, name), "utf8"));
  const db = d1Adapter(database);
  const now = "2026-12-29T10:00:00.000Z";
  let nextId = 0;
  const idGenerator = { next: () => "integration-" + (++nextId) };
  const clock = { now: () => now };
  const plaintextByPayload = new Map();
  const payloadSealer = {
    async seal({ payloadId, ownerUserId, purpose, plaintext, keyId }) {
      plaintextByPayload.set(payloadId, plaintext);
      return { payloadId, ownerUserId, purpose, keyId, algorithm: "AES-256-GCM",
        nonceB64: "nonce", ciphertextB64: "ciphertext", authTagB64: "tag" };
    },
    async open({ payloadId }) {
      if (!plaintextByPayload.has(payloadId)) throw new Error("sealed fixture payload missing");
      return plaintextByPayload.get(payloadId);
    }
  };
  const owner = "integration-user";
  const conversation = "integration-conversation";
  const inboundPayload = "integration-inbound-payload";
  await db.prepare("INSERT INTO identities(user_id,lookup_hash,lookup_key_id,status,created_at,updated_at) VALUES(?,?,?,'active',?,?)")
    .bind(owner, "lookup-hash", "lookup-key", now, now).run();
  await db.prepare("INSERT INTO conversations(conversation_id,owner_user_id,channel,status,created_at,updated_at) VALUES(?,?,'whatsapp','active',?,?)")
    .bind(conversation, owner, now, now).run();
  const inbound = JSON.stringify({ type: "text", text: "What can you do?" });
  const sealedInbound = await payloadSealer.seal({ payloadId: inboundPayload, ownerUserId: owner,
    purpose: "whatsapp-inbound", plaintext: inbound, keyId: "seal-key" });
  await db.prepare(`INSERT INTO protected_payloads
    (payload_id,owner_user_id,purpose,key_id,algorithm,nonce_b64,ciphertext_b64,auth_tag_b64,created_at)
    VALUES(?,?,?,?,?,?,?,?,?)`)
    .bind(inboundPayload, owner, "whatsapp-inbound", "seal-key", sealedInbound.algorithm,
      sealedInbound.nonceB64, sealedInbound.ciphertextB64, sealedInbound.authTagB64, now).run();
  await db.prepare(`INSERT INTO inbound_events
    (event_id,channel,provider_message_id,provider_event_type,provider_status,owner_user_id,
     conversation_id,payload_id,provider_timestamp,received_at,processing_status)
    VALUES(?,'whatsapp',?,'incomingMessageReceived',NULL,?,?,?,?,?,'RECEIVED_PENDING_INTERPRETATION')`)
    .bind("integration-event", "provider-message", owner, conversation, inboundPayload, 1798548000, now).run();
  await db.prepare(`INSERT INTO interpretation_jobs
    (job_id,inbound_event_id,owner_user_id,status,created_at,updated_at)
    VALUES(?,?,?,'PENDING',?,?)`)
    .bind("integration-job", "integration-event", owner, now, now).run();
  database.exec("CREATE TABLE integration_reservations(reservation_id TEXT PRIMARY KEY,status TEXT NOT NULL)");
  const usageGate = {
    async reserve() {
      await db.prepare("INSERT INTO integration_reservations(reservation_id,status) VALUES('integration-reservation','HELD')").run();
      return { allowed: true, reservationId: "integration-reservation" };
    },
    reservationGuard() { return { sql: "1=1", params: [] }; },
    prepareCommit() {
      return [db.prepare("UPDATE integration_reservations SET status='COMMITTED' WHERE reservation_id='integration-reservation' AND status='HELD'")];
    },
    prepareRelease() {
      return [db.prepare("UPDATE integration_reservations SET status='RELEASED' WHERE reservation_id='integration-reservation' AND status='HELD'")];
    }
  };
  const interpreterPort = createFakeInterpreter({ responses: [{ outcome: "ok", raw }] });
  const jobRepository = createD1InterpretationJobRepository(db, { clock, idGenerator });
  const runner = createInterpretationRunner({
    jobRepository, interpreterPort, usageGate, payloadSealer, activeSealKeyId: "seal-key",
    clock, idGenerator, appEnv: "test", enforcement: "off", enabled: "on"
  });
  const taskRepository = createD1TaskRepository(db, { now: () => new Date(now) });
  const intakeHandler = createD1IntakeHandler({
    db, taskRepository, payloadSealer, activeSealKeyId: "seal-key", clock, idGenerator,
    capabilityRegistry: createCapabilityRegistry([]), enabled: "on"
  });
  return { database, runner, interpreterPort, intakeHandler };
}

const informational = { v: 1, kind: "informational", language: "en",
  summary: "I can help with requests and questions.", capability_id: null,
  clarification: null, confidence: "medium", flags: [] };

for (const [label, raw] of [
  ["plain JSON", JSON.stringify(informational)],
  ["fenced JSON", "```json\n" + JSON.stringify(informational) + "\n```"]
]) {
  test("real D1 runner and intake handler queue one Core reply from " + label, async () => {
    const fixture = await makeFixture(raw);
    try {
      const interpreted = await fixture.runner.runOne();
      assert.equal(interpreted.status, "done");
      const handled = await fixture.intakeHandler.handlePending({ limit: 10 });
      assert.equal(handled.handled, 1);
      assert.equal(fixture.database.prepare("SELECT status FROM interpretation_jobs WHERE job_id='integration-job'").get().status, "DONE");
      assert.deepEqual(fixture.database.prepare("SELECT status FROM integration_reservations").all().map(row => row.status), ["COMMITTED"]);
      const interpretationId = fixture.database.prepare("SELECT interpretation_id FROM interpretations WHERE job_id='integration-job'").get().interpretation_id;
      const outbox = fixture.database.prepare("SELECT idempotency_key,status FROM outbound_messages").all();
      assert.equal(outbox.length, 1);
      assert.equal(outbox[0].idempotency_key, "intake:" + interpretationId + ":reply");
      assert.equal(outbox[0].status, "PENDING");
      assert.equal(fixture.interpreterPort.calls, 1);
      assert.equal(fixture.database.prepare("SELECT COUNT(*) AS n FROM interpretation_handling").get().n, 1);
    } finally {
      fixture.database.close();
    }
  });
}
