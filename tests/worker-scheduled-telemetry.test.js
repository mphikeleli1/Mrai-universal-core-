import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { DatabaseSync } from "node:sqlite";
import { webcrypto } from "node:crypto";
import worker from "../src/worker.js";
import { createChannelRuntime } from "../src/infrastructure/channel/runtime.js";
import { createEnvKeyProvider } from "../src/infrastructure/crypto/env-key-provider.js";
import { createAesGcmSealer } from "../src/infrastructure/crypto/aes-gcm-sealer.js";
import { createHmacHasher } from "../src/infrastructure/crypto/hmac-hasher.js";

const TOKEN = "green-api-webhook-token-that-is-long-enough";
const CHAT_ID = "27820001111@c.us";
const HMAC_ID = "hmac-test";
const SEAL_ID = "seal-test";

function base64url(seed) {
  const bytes = Uint8Array.from({ length: 32 }, (_, i) => (seed + i) & 255);
  let binary = "";
  for (const byte of bytes) binary += String.fromCharCode(byte);
  return btoa(binary).replace(/=/g, "").replace(/\+/g, "-").replace(/\//g, "_");
}

function d1Adapter(database, { failOutboundBatchOnce = false } = {}) {
  let shouldFailOutbound = failOutboundBatchOnce;
  return {
    prepare(sql) {
      let params = [];
      return {
        sql,
        bind(...values) { params = values; return this; },
        run() {
          const result = database.prepare(sql).run(...params);
          return { meta: { changes: result.changes } };
        },
        first() { return database.prepare(sql).get(...params) ?? null; },
        all() { return { results: database.prepare(sql).all(...params) }; }
      };
    },
    batch(statements) {
      if (shouldFailOutbound && statements.some(statement => /INSERT INTO outbound_messages/.test(statement.sql))) {
        shouldFailOutbound = false;
        throw new Error("simulated enqueue crash");
      }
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

async function fixture({ failOutboundBatchOnce = false, outbound = "off" } = {}) {
  const database = new DatabaseSync(":memory:");
  database.exec("PRAGMA foreign_keys = ON");
  database.exec(await readFile(new URL("../migrations/0001_core_foundation.sql", import.meta.url), "utf8"));
  database.exec(await readFile(new URL("../migrations/0002_channel_ingress.sql", import.meta.url), "utf8"));
    database.exec(await readFile(new URL("../migrations/0013_jobs_inbound_route_binding.sql", import.meta.url), "utf8"));
  const env = {
    DB: d1Adapter(database, { failOutboundBatchOnce }),
    MRAI_HMAC_KEYS: JSON.stringify({ [HMAC_ID]: base64url(1) }),
    MRAI_SEAL_KEYS: JSON.stringify({ [SEAL_ID]: base64url(2) }),
    MRAI_ACTIVE_HMAC_KEY_ID: HMAC_ID,
    MRAI_ACTIVE_SEAL_KEY_ID: SEAL_ID,
    GREEN_API_WEBHOOK_TOKEN: TOKEN,
    GREEN_API_INSTANCE_ID: "test-instance",
    GREEN_API_API_TOKEN: "test-api-token",
    GREEN_API_BASE_URL: "https://api.green-api.com",
    CHANNEL_TEST_ACK: "on",
    OUTBOUND_ENABLED: outbound
  };
  const keys = createEnvKeyProvider(env);
  const hmac = createHmacHasher({ keyProvider: keys, cryptoImpl: webcrypto });
  const sealer = createAesGcmSealer({ keyProvider: keys, cryptoImpl: webcrypto });
  const now = new Date().toISOString();
  const ownerUserId = "test-user";
  const lookupHash = await hmac.digest(HMAC_ID, CHAT_ID.replace(/@c\.us$/, ""));
  const address = await sealer.seal({
    ownerUserId, payloadId: "route-address-payload", purpose: "whatsapp-route-address",
    plaintext: JSON.stringify({ v: 1, chatId: CHAT_ID }), keyId: SEAL_ID
  });
  await env.DB.batch([
    env.DB.prepare("INSERT INTO identities (user_id,lookup_hash,lookup_key_id,status,created_at,updated_at,version) VALUES(?,?,?,'active',?,?,1)")
      .bind(ownerUserId, lookupHash, HMAC_ID, now, now),
    env.DB.prepare("INSERT INTO protected_payloads (payload_id,owner_user_id,purpose,key_id,algorithm,nonce_b64,ciphertext_b64,auth_tag_b64,created_at) VALUES(?,?,?,?,?,?,?,?,?)")
      .bind(address.payloadId, address.ownerUserId, address.purpose, address.keyId, address.algorithm, address.nonceB64, address.ciphertextB64, address.authTagB64, now),
    env.DB.prepare("INSERT INTO channel_routes (route_id,owner_user_id,channel,address_payload_id,lookup_hash,lookup_key_id,status,created_at,updated_at) VALUES(?,?,'whatsapp',?,?,?,'active',?,?)")
      .bind("route-1", ownerUserId, address.payloadId, lookupHash, HMAC_ID, now, now)
  ]);
  return { database, env };
}

function messageBody(id) {
  return {
    typeWebhook: "incomingMessageReceived",
    timestamp: Math.floor(Date.now() / 1000),
    idMessage: id,
    senderData: { chatId: CHAT_ID },
    messageData: { typeMessage: "textMessage", textMessageData: { textMessage: "hello" } }
  };
}

async function fetchWorker(env, body) {
  const request = new Request("https://worker.test/webhook/whatsapp", {
    method: "POST",
    headers: { Authorization: "Bearer " + TOKEN, "Content-Type": "application/json" },
    body: JSON.stringify(body)
  });
  const pending = [];
  const result = await worker.fetch(request, env, { waitUntil(promise) { pending.push(promise); } });
  await Promise.all(pending);
  return result;
}

async function runScheduled(env, controller = { cron: "*/2 * * * *" }) {
  const pending = [];
  await worker.scheduled(controller, env, { waitUntil(promise) { pending.push(promise); } });
  await Promise.all(pending);
}

function captureConsole() {
  const original = { info: console.info, warn: console.warn, error: console.error };
  const captured = { info: [], warn: [], error: [] };
  console.info = (...values) => captured.info.push(values.map(String).join(" "));
  console.warn = (...values) => captured.warn.push(values.map(String).join(" "));
  console.error = (...values) => captured.error.push(values.map(String).join(" "));
  return {
    captured,
    clear() { captured.info.length = 0; captured.warn.length = 0; captured.error.length = 0; },
    restore() { Object.assign(console, original); }
  };
}

function stubProvider() {
  const state = { sends: 0 };
  globalThis.fetch = async () => {
    state.sends += 1;
    return new Response(JSON.stringify({ idMessage: "provider-telemetry-" + state.sends }), { status: 200 });
  };
  return state;
}

function outcome(database) {
  const rows = sql => database.prepare(sql).all().map(row => ({ ...row }));
  return {
    inbound: rows("SELECT provider_event_type, processing_status, COUNT(*) AS n FROM inbound_events GROUP BY 1, 2 ORDER BY 1, 2"),
    outbound: rows("SELECT status, attempt_count, COUNT(*) AS n FROM outbound_messages GROUP BY 1, 2 ORDER BY 1, 2")
  };
}

test("a successful scheduled sweep completes and emits exactly one telemetry line per run", async () => {
  const { database, env } = await fixture({ failOutboundBatchOnce: true, outbound: "on" });
  const originalFetch = globalThis.fetch;
  const provider = stubProvider();
  const logs = captureConsole();
  try {
    assert.equal((await fetchWorker(env, messageBody("inbound-telemetry"))).status, 200);
    const telemetryLines = [];
    for (let run = 0; run < 2; run++) {
      logs.clear();
      await runScheduled(env, { cron: "*/2 * * * *", scheduledTime: Date.now() - 1500 });
      const lines = logs.captured.info.filter(line => line.startsWith("SWEEP_TELEMETRY"));
      assert.equal(lines.length, 1, "run " + run + " emits exactly one telemetry line");
      assert.equal(logs.captured.error.length, 0, "run " + run + " logs no error");
      telemetryLines.push(...lines);
    }
    for (const line of telemetryLines) {
      assert.match(line, /^SWEEP_TELEMETRY status=ok scheduled_at=\S+ start_delay_ms=\d+ /);
      assert.match(line, / d1_statement_calls=[1-9]\d* /);
      for (const phase of ["outbox_expiry", "status_reconcile", "interpretation", "intake", "drain"]) {
        assert.match(line, new RegExp("phases_ms=\\S*" + phase + ":\\d+"));
      }
      assert.equal(line.includes(CHAT_ID), false);
      assert.equal(line.includes(CHAT_ID.replace(/@c\.us$/, "")), false);
      assert.equal(line.includes(TOKEN), false);
      assert.equal(line.includes("hello"), false);
    }
    const fetchCalls = telemetryLines.reduce((sum, line) => sum + Number(line.match(/ fetch_calls=(\d+) /)[1]), 0);
    assert.equal(fetchCalls, provider.sends, "counted fetch calls equal the real provider sends");
    assert.equal(provider.sends, 1);
    assert.equal(database.prepare("SELECT status FROM outbound_messages").get().status, "SENT_ACCEPTED");
  } finally {
    logs.restore();
    globalThis.fetch = originalFetch;
    database.close();
  }
});

test("sweeping through the worker leaves the same database outcome as sweeping without telemetry", async () => {
  const originalFetch = globalThis.fetch;
  const results = [];
  try {
    for (const useWorker of [true, false]) {
      const { database, env } = await fixture({ failOutboundBatchOnce: true, outbound: "on" });
      const provider = stubProvider();
      assert.equal((await fetchWorker(env, messageBody("inbound-differential"))).status, 200);
      for (let run = 0; run < 2; run++) {
        if (useWorker) await runScheduled(env);
        else await createChannelRuntime(env).sweeper.run();
      }
      results.push({ outcome: outcome(database), sends: provider.sends });
      database.close();
    }
  } finally {
    globalThis.fetch = originalFetch;
  }
  assert.deepEqual(results[0], results[1]);
  assert.equal(results[0].sends, 1);
});

test("a failing sweep keeps its original behaviour: one failure marker, one telemetry error line, and a promise that resolves", async () => {
  const { database, env } = await fixture({ outbound: "off" });
  const logs = captureConsole();
  try {
    const prepare = env.DB.prepare.bind(env.DB);
    env.DB.prepare = sql => {
      if (/outbound_messages/.test(sql)) throw new Error("simulated sweep database failure");
      return prepare(sql);
    };
    // runScheduled awaits Promise.all(pending): it would throw if the promise given to waitUntil rejected.
    // The unmodified worker on main resolves it (".catch(() => console.error(...))"), so this must resolve too.
    await runScheduled(env, { cron: "*/2 * * * *", scheduledTime: Date.now() });
    assert.deepEqual(logs.captured.error, ["CHANNEL_SWEEPER_FAILED"]);
    const lines = logs.captured.info.filter(line => line.startsWith("SWEEP_TELEMETRY"));
    assert.equal(lines.length, 1);
    assert.match(lines[0], /^SWEEP_TELEMETRY status=error /);
    assert.equal(lines[0].includes("simulated"), false);
  } finally {
    logs.restore();
    database.close();
  }
});

test("if wrapping the environment fails, the sweep still runs unobserved and no telemetry line is emitted", async () => {
  const { database, env } = await fixture({ failOutboundBatchOnce: true, outbound: "on" });
  const originalFetch = globalThis.fetch;
  const provider = stubProvider();
  const logs = captureConsole();
  try {
    assert.equal((await fetchWorker(env, messageBody("inbound-wrap-failure"))).status, 200);
    let dbReads = 0;
    const flakyEnv = new Proxy(env, {
      get(target, property) {
        if (property === "DB") {
          dbReads += 1;
          if (dbReads === 1) throw new Error("simulated wrapEnv failure");
        }
        return Reflect.get(target, property, target);
      }
    });
    logs.clear();
    await runScheduled(flakyEnv, { cron: "*/2 * * * *", scheduledTime: Date.now() });
    assert.ok(dbReads >= 2, "the runtime still received a usable database after the wrapping failure");
    assert.equal(logs.captured.info.some(line => line.startsWith("SWEEP_TELEMETRY")), false, "no false telemetry line");
    assert.deepEqual(logs.captured.error, [], "the sweep itself succeeded");
    assert.equal(provider.sends, 1, "the unobserved sweep still recovered and sent the acknowledgement");
    assert.equal(database.prepare("SELECT status FROM outbound_messages").get().status, "SENT_ACCEPTED");
  } finally {
    logs.restore();
    globalThis.fetch = originalFetch;
    database.close();
  }
});

test("scheduled handler keeps its configuration-failure behaviour when no database is bound", async () => {
  const logs = captureConsole();
  const waited = [];
  try {
    await worker.scheduled({ scheduledTime: Date.now() }, {}, { waitUntil: promise => waited.push(promise) });
    await worker.scheduled(undefined, {}, { waitUntil: promise => waited.push(promise) });
    assert.deepEqual(logs.captured.error, ["CHANNEL_SWEEPER_CONFIGURATION_FAILED", "CHANNEL_SWEEPER_CONFIGURATION_FAILED"]);
    assert.equal(logs.captured.info.some(line => line.startsWith("SWEEP_TELEMETRY")), false);
  } finally {
    logs.restore();
  }
  assert.equal(waited.length, 0);
});
