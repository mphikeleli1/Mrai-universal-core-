import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { DatabaseSync } from "node:sqlite";
import { webcrypto } from "node:crypto";
import worker from "../src/worker.js";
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

async function fixture({ failOutboundBatchOnce = false, ack = "on", coreReplies, outbound = "off" } = {}) {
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
    CHANNEL_TEST_ACK: ack,
    CORE_REPLIES: coreReplies,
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

function messageBody(id, chatId = CHAT_ID) {
  return {
    typeWebhook: "incomingMessageReceived",
    timestamp: Math.floor(Date.now() / 1000),
    idMessage: id,
    senderData: { chatId },
    messageData: { typeMessage: "textMessage", textMessageData: { textMessage: "hello" } }
  };
}

function statusBody(providerId, status = "delivered") {
  return {
    typeWebhook: "outgoingMessageStatus",
    timestamp: Math.floor(Date.now() / 1000),
    idMessage: providerId,
    status
  };
}

async function fetchWorker(env, body, { token = TOKEN, headers = {}, stream = false } = {}) {
  const request = new Request("https://worker.test/webhook/whatsapp", {
    method: "POST",
    headers: { Authorization: "Bearer " + token, "Content-Type": "application/json", ...headers },
    body: stream ? body : JSON.stringify(body)
  });
  const pending = [];
  const result = await worker.fetch(request, env, { waitUntil(promise) { pending.push(promise); } });
  await Promise.all(pending);
  return result;
}

async function runScheduled(env) {
  const pending = [];
  await worker.scheduled({ cron: "*/2 * * * *" }, env, { waitUntil(promise) { pending.push(promise); } });
  await Promise.all(pending);
}

test("worker rejects bad tokens and oversized streaming bodies without writes; unknown senders are ignored", async () => {
  const { database, env } = await fixture({ ack: "off" });
  const originalFetch = globalThis.fetch;
  try {
    globalThis.fetch = async () => { throw new Error("provider should not be called"); };
    const bad = await fetchWorker(env, messageBody("bad-token"), { token: "wrong" });
    assert.equal(bad.status, 401);
    assert.equal(database.prepare("SELECT COUNT(*) AS n FROM inbound_events").get().n, 0);

    const malformed = await fetchWorker(env, "{invalid-json", { stream: true });
    assert.equal(malformed.status, 200);
    const unrecognised = await fetchWorker(env, { typeWebhook: "unknownEvent", timestamp: Math.floor(Date.now() / 1000) });
    assert.equal(unrecognised.status, 200);
    assert.equal(database.prepare("SELECT COUNT(*) AS n FROM inbound_events").get().n, 0);

    const tooLarge = await fetchWorker(env, "x".repeat(256 * 1024 + 1), { stream: true });
    assert.equal(tooLarge.status, 413);
    assert.equal(database.prepare("SELECT COUNT(*) AS n FROM inbound_events").get().n, 0);

    const unknown = await fetchWorker(env, messageBody("not-allowlisted", "27829999999@c.us"));
    assert.equal(unknown.status, 200);
    assert.equal(database.prepare("SELECT COUNT(*) AS n FROM inbound_events").get().n, 0);
  } finally {
    globalThis.fetch = originalFetch;
    database.close();
  }
});

test("worker deduplicates inbound messages and sends one fixed acknowledgement", async () => {
  const { database, env } = await fixture({ outbound: "on" });
  const originalFetch = globalThis.fetch;
  let sends = 0;
  try {
    globalThis.fetch = async () => {
      sends++;
      return new Response(JSON.stringify({ idMessage: "provider-ack-1" }), { status: 200 });
    };
    assert.equal((await fetchWorker(env, messageBody("inbound-1"))).status, 200);
    assert.equal((await fetchWorker(env, messageBody("inbound-1"))).status, 200);
    assert.equal(database.prepare("SELECT COUNT(*) AS n FROM inbound_events WHERE provider_event_type='incomingMessageReceived'").get().n, 1);
    assert.equal(database.prepare("SELECT COUNT(*) AS n FROM outbound_messages WHERE idempotency_key='ack:' || (SELECT event_id FROM inbound_events WHERE provider_message_id='inbound-1')").get().n, 1);
    assert.equal(database.prepare("SELECT status FROM outbound_messages").get().status, "SENT_ACCEPTED");
    assert.equal(sends, 1);
  } finally {
    globalThis.fetch = originalFetch;
    database.close();
  }
});

test("worker recovers a crash between durable ingress and acknowledgement enqueue", async () => {
  const { database, env } = await fixture({ failOutboundBatchOnce: true, outbound: "on" });
  const originalFetch = globalThis.fetch;
  let sends = 0;
  try {
    globalThis.fetch = async () => {
      sends++;
      return new Response(JSON.stringify({ idMessage: "provider-recovered-ack" }), { status: 200 });
    };
    assert.equal((await fetchWorker(env, messageBody("inbound-crash"))).status, 200);
    assert.equal(database.prepare("SELECT COUNT(*) AS n FROM inbound_events WHERE provider_event_type='incomingMessageReceived'").get().n, 1);
    assert.equal(database.prepare("SELECT COUNT(*) AS n FROM outbound_messages").get().n, 0);
    await runScheduled(env);
    assert.equal(database.prepare("SELECT COUNT(*) AS n FROM outbound_messages").get().n, 1);
    await runScheduled(env);
    assert.equal(database.prepare("SELECT status FROM outbound_messages").get().status, "SENT_ACCEPTED");
    assert.equal(sends, 1);
  } finally {
    globalThis.fetch = originalFetch;
    database.close();
  }
});

test("out-of-order and ordinary receipts match only their exact outbound messages", async () => {
  const { database, env } = await fixture({ outbound: "on" });
  const originalFetch = globalThis.fetch;
  let sends = 0;
  try {
    globalThis.fetch = async () => {
      sends++;
      return new Response(JSON.stringify({ idMessage: sends === 1 ? "provider-ack-1" : "provider-ack-2" }), { status: 200 });
    };
    assert.equal((await fetchWorker(env, statusBody("provider-ack-1"))).status, 200);
    assert.equal(database.prepare("SELECT processing_status FROM inbound_events WHERE provider_event_type='outgoingMessageStatus'").get().processing_status, "STATUS_UNMATCHED");

    assert.equal((await fetchWorker(env, messageBody("inbound-1"))).status, 200);
    assert.equal((await fetchWorker(env, messageBody("inbound-2"))).status, 200);
    await runScheduled(env);

    const outbound = database.prepare("SELECT outbound_message_id, provider_message_id FROM outbound_messages ORDER BY created_at, outbound_message_id").all();
    assert.equal(outbound.length, 2);
    const first = outbound.find(row => row.provider_message_id === "provider-ack-1");
    const second = outbound.find(row => row.provider_message_id === "provider-ack-2");
    assert.ok(first);
    assert.ok(second);
    const firstEvidence = database.prepare("SELECT outbound_message_id FROM delivery_evidence WHERE provider_message_id='provider-ack-1' AND outbound_message_id IS NOT NULL").get();
    assert.equal(firstEvidence.outbound_message_id, first.outbound_message_id);

    assert.equal((await fetchWorker(env, statusBody("provider-ack-2"))).status, 200);
    const secondEvidence = database.prepare("SELECT outbound_message_id FROM delivery_evidence WHERE provider_message_id='provider-ack-2' AND outbound_message_id IS NOT NULL").get();
    assert.equal(secondEvidence.outbound_message_id, second.outbound_message_id);

    assert.equal((await fetchWorker(env, statusBody("unknown-provider-message"))).status, 200);
    assert.equal(database.prepare("SELECT processing_status FROM inbound_events WHERE provider_message_id='unknown-provider-message'").get().processing_status, "STATUS_UNMATCHED");
    assert.equal(sends, 2);
  } finally {
    globalThis.fetch = originalFetch;
    database.close();
  }
});

test("a provider timeout becomes UNKNOWN and is never automatically resent", async () => {
  const { database, env } = await fixture({ outbound: "on" });
  const originalFetch = globalThis.fetch;
  let sends = 0;
  let timeout = true;
  try {
    globalThis.fetch = async () => {
      sends++;
      if (timeout) throw new Error("simulated timeout");
      return new Response(JSON.stringify({ idMessage: "provider-after-timeout" }), { status: 200 });
    };
    assert.equal((await fetchWorker(env, messageBody("inbound-timeout"))).status, 200);
    assert.equal(database.prepare("SELECT status FROM outbound_messages").get().status, "UNKNOWN");
    assert.equal(sends, 1);

    timeout = false;
    await runScheduled(env);
    assert.equal(database.prepare("SELECT status FROM outbound_messages").get().status, "UNKNOWN");
    assert.equal(sends, 1);
  } finally {
    globalThis.fetch = originalFetch;
    database.close();
  }
});


test("temporary acknowledgement is disabled by default and for every value except on", async () => {
  const { database, env } = await fixture({ ack: "anything-else" });
  const originalFetch = globalThis.fetch;
  let sends = 0;
  try {
    globalThis.fetch = async () => {
      sends++;
      return new Response(JSON.stringify({ idMessage: "should-not-send" }), { status: 200 });
    };
    assert.equal((await fetchWorker(env, messageBody("inbound-ack-off"))).status, 200);
    assert.equal(database.prepare("SELECT COUNT(*) AS n FROM inbound_events WHERE provider_event_type='incomingMessageReceived'").get().n, 1);
    assert.equal(database.prepare("SELECT COUNT(*) AS n FROM outbound_messages").get().n, 0);
    assert.equal(sends, 0);
  } finally {
    globalThis.fetch = originalFetch;
    database.close();
  }
});

test("CORE_REPLIES disables the temporary acknowledgement only when its value is exactly on", async () => {
  const { database, env } = await fixture({ ack: "on", coreReplies: "on" });
  const originalFetch = globalThis.fetch;
  let sends = 0;
  try {
    globalThis.fetch = async () => {
      sends++;
      return new Response(JSON.stringify({ idMessage: "should-not-send" }), { status: 200 });
    };
    assert.equal((await fetchWorker(env, messageBody("inbound-core-replies"))).status, 200);
    assert.equal(database.prepare("SELECT COUNT(*) AS n FROM inbound_events WHERE provider_event_type='incomingMessageReceived'").get().n, 1);
    assert.equal(database.prepare("SELECT COUNT(*) AS n FROM outbound_messages").get().n, 0);
    assert.equal(sends, 0);
  } finally {
    globalThis.fetch = originalFetch;
    database.close();
  }
});

test("worker outbound path remains off by default even when test acknowledgements are configured", async () => {
  const { database, env } = await fixture({ ack: "on" });
  const originalFetch = globalThis.fetch;
  let sends = 0;
  try {
    globalThis.fetch = async () => {
      sends++;
      return new Response(JSON.stringify({ idMessage: "must-not-send" }), { status: 200 });
    };
    assert.equal((await fetchWorker(env, messageBody("inbound-outbound-default-off"))).status, 200);
    await runScheduled(env);
    assert.equal(database.prepare("SELECT COUNT(*) AS n FROM inbound_events WHERE provider_message_id='inbound-outbound-default-off'").get().n, 1);
    assert.equal(database.prepare("SELECT COUNT(*) AS n FROM outbound_messages").get().n, 0);
    assert.equal(sends, 0);
  } finally {
    globalThis.fetch = originalFetch;
    database.close();
  }
});


test("worker logs privacy-safe fixed ingress outcomes for ignored, route, duplicate and received events", async () => {
  const { database, env } = await fixture({ outbound: "off" });
  const original = { info: console.info, warn: console.warn, error: console.error };
  const lines = [];
  console.info = value => lines.push(String(value));
  console.warn = value => lines.push(String(value));
  console.error = value => lines.push(String(value));
  try {
    assert.equal((await fetchWorker(env, messageBody("unauthorised"), { token: "wrong-token" })).status, 401);
    assert.equal((await fetchWorker(env, { typeWebhook: "unknownEvent" })).status, 200);
    assert.equal((await fetchWorker(env, { ...messageBody("bad-time"), timestamp: 1 })).status, 200);
    const noId = messageBody("temporary-id");
    delete noId.idMessage;
    assert.equal((await fetchWorker(env, noId)).status, 200);
    assert.equal((await fetchWorker(env, messageBody("group-sender", "123456789@g.us"))).status, 200);
    const noText = messageBody("no-text");
    noText.messageData.textMessageData.textMessage = " ";
    assert.equal((await fetchWorker(env, noText)).status, 200);
    assert.equal((await fetchWorker(env, messageBody("not-allowlisted", "27829999999@c.us"))).status, 200);
    assert.equal((await fetchWorker(env, messageBody("accepted-once"))).status, 200);
    assert.equal((await fetchWorker(env, messageBody("accepted-once"))).status, 200);

    assert.ok(lines.includes("INGRESS_UNAUTHORISED"));
    assert.ok(lines.includes("INGRESS_IGNORED reason=type_unhandled type=other"));
    assert.ok(lines.includes("INGRESS_IGNORED reason=bad_timestamp"));
    assert.ok(lines.includes("INGRESS_IGNORED reason=no_message_id"));
    assert.ok(lines.includes("INGRESS_IGNORED reason=sender_shape=g_us"));
    assert.ok(lines.includes("INGRESS_IGNORED reason=text_missing"));
    assert.ok(lines.includes("INGRESS_NOT_ALLOWLISTED count=1 sender_shape=c_us_digits_len=11"));
    assert.ok(lines.includes("INGRESS_RECEIVED"));
    assert.ok(lines.includes("INGRESS_DUPLICATE"));
    for (const line of lines) {
      assert.equal(line.includes(CHAT_ID), false);
      assert.equal(line.includes(CHAT_ID.replace(/@c\\.us$/, "")), false);
      assert.equal(line.includes(TOKEN), false);
    }
  } finally {
    console.info = original.info;
    console.warn = original.warn;
    console.error = original.error;
    database.close();
  }
});

test("worker logs rate-limited ingress outcome", async () => {
  const { database, env } = await fixture({ outbound: "off" });
  const original = { info: console.info, warn: console.warn, error: console.error };
  const lines = [];
  console.info = value => lines.push(String(value));
  console.warn = value => lines.push(String(value));
  console.error = value => lines.push(String(value));
  try {
    for (let index = 0; index < 30; index++) {
      assert.equal((await fetchWorker(env, messageBody("rate-" + index))).status, 200);
    }
    assert.equal((await fetchWorker(env, messageBody("rate-limited"))).status, 200);
    assert.ok(lines.includes("INGRESS_RATE_LIMITED"));
  } finally {
    console.info = original.info;
    console.warn = original.warn;
    console.error = original.error;
    database.close();
  }
});

test("worker logs persistence-failed ingress outcome without exposing identifiers", async () => {
  const { database, env } = await fixture({ outbound: "off" });
  const original = { info: console.info, warn: console.warn, error: console.error };
  const lines = [];
  console.info = value => lines.push(String(value));
  console.warn = value => lines.push(String(value));
  console.error = value => lines.push(String(value));
  try {
    const originalBatch = env.DB.batch.bind(env.DB);
    env.DB.batch = statements => {
      if (statements.some(statement => /INSERT INTO inbound_events/.test(statement.sql))) {
        throw new Error("simulated persistence failure");
      }
      return originalBatch(statements);
    };
    assert.equal((await fetchWorker(env, messageBody("persistence-failure"))).status, 500);
    assert.ok(lines.includes("INGRESS_PERSISTENCE_FAILED"));
    for (const line of lines) {
      assert.equal(line.includes(CHAT_ID), false);
      assert.equal(line.includes(CHAT_ID.replace(/@c\\.us$/, "")), false);
      assert.equal(line.includes(TOKEN), false);
    }
  } finally {
    console.info = original.info;
    console.warn = original.warn;
    console.error = original.error;
    database.close();
  }
});


test("worker logs common non-message Green API webhook types by safe type name", async () => {
  const { database, env } = await fixture({ outbound: "off" });
  const original = { info: console.info, warn: console.warn, error: console.error };
  const lines = [];
  console.info = value => lines.push(String(value));
  console.warn = value => lines.push(String(value));
  console.error = value => lines.push(String(value));
  try {
    for (const typeWebhook of [
      "stateInstanceChanged", "deviceInfo", "incomingCall", "outgoingAPIMessageReceived"
    ]) {
      assert.equal((await fetchWorker(env, { typeWebhook })).status, 200);
      assert.ok(lines.includes("INGRESS_IGNORED reason=type_unhandled type=" + typeWebhook));
    }
    assert.equal((await fetchWorker(env, { typeWebhook: "unrecognisedProviderEvent" })).status, 200);
    assert.ok(lines.includes("INGRESS_IGNORED reason=type_unhandled type=other"));
  } finally {
    console.info = original.info;
    console.warn = original.warn;
    console.error = original.error;
    database.close();
  }
});
