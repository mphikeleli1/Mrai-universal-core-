import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { DatabaseSync } from "node:sqlite";
import { createD1ChannelOutboxRepository } from "../src/infrastructure/d1/channel-outbox-repository.js";
import { createChannelOutboxDrainer } from "../src/infrastructure/channel/outbox-drainer.js";

function d1Adapter(database) {
  return {
    prepare(sql) {
      let params = [];
      return {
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

test("concurrent D1 claims produce one sender and an expired lease becomes terminal UNKNOWN", async () => {
  const database = new DatabaseSync(":memory:");
  try {
    database.exec("PRAGMA foreign_keys = ON");
    database.exec(await readFile(new URL("../migrations/0001_core_foundation.sql", import.meta.url), "utf8"));
    database.exec(await readFile(new URL("../migrations/0002_channel_ingress.sql", import.meta.url), "utf8"));
    const at = "2026-12-26T08:00:00.000Z";
    database.prepare("INSERT INTO identities(user_id,lookup_hash,lookup_key_id,status,created_at,updated_at) VALUES(?,?,?,?,?,?)")
      .run("u1", "h1", "hmac-1", "active", at, at);
    database.prepare("INSERT INTO protected_payloads(payload_id,owner_user_id,purpose,key_id,algorithm,nonce_b64,ciphertext_b64,auth_tag_b64,created_at) VALUES(?,?,?,?,?,?,?,?,?)")
      .run("p1", "u1", "whatsapp-outbound", "seal-1", "AES-256-GCM", "n", "c", "t", at);
    database.prepare("INSERT INTO conversations(conversation_id,owner_user_id,channel,status,created_at,updated_at) VALUES(?,?,?,?,?,?)")
      .run("c1", "u1", "whatsapp", "active", at, at);
    database.prepare(`INSERT INTO outbound_messages
      (outbound_message_id,conversation_id,owner_user_id,payload_id,delivery_class,status,idempotency_key,attempt_count,created_at,updated_at)
      VALUES('o1','c1','u1','p1','session','PENDING','ack:in-1',0,?,?)`).run(at, at);

    const repository = createD1ChannelOutboxRepository(d1Adapter(database));
    const claims = await Promise.all([
      repository.claimPending({ now: at, leaseExpiresAt: "2026-12-26T08:01:00.000Z", fencingToken: "fence-a" }),
      repository.claimPending({ now: at, leaseExpiresAt: "2026-12-26T08:01:00.000Z", fencingToken: "fence-b" })
    ]);
    const winners = claims.filter(Boolean);
    assert.equal(winners.length, 1);
    assert.equal(winners[0].outboundMessageId, "o1");
    assert.equal(winners[0].status, "SENDING");
    assert.ok(["fence-a", "fence-b"].includes(winners[0].fencingToken));

    assert.equal(await repository.markExpiredSendingUnknown("2026-12-26T08:01:01.000Z", { next: () => "expired-attempt-1" }), 1);
    assert.equal(database.prepare("SELECT status FROM outbound_messages WHERE outbound_message_id='o1'").get().status, "UNKNOWN");
    const attempt = database.prepare("SELECT outcome, attempt_number FROM outbound_attempts WHERE outbound_message_id='o1'").get();
    assert.deepEqual({ ...attempt }, { outcome: "unknown", attempt_number: 1 });
    assert.equal(await repository.claimPending({
      now: "2026-12-26T08:01:02.000Z",
      leaseExpiresAt: "2026-12-26T08:02:02.000Z",
      fencingToken: "must-not-claim"
    }), null);
    assert.equal(await repository.markExpiredSendingUnknown("2026-12-26T08:02:00.000Z", { next: () => "unused" }), 0);
    assert.equal(database.prepare("SELECT COUNT(*) AS n FROM outbound_attempts WHERE outbound_message_id='o1'").get().n, 1);
  } finally {
    database.close();
  }
});


test("a provider call outlasting the 60-second lease becomes UNKNOWN and rejects late acceptance", async () => {
  const database = new DatabaseSync(":memory:");
  try {
    database.exec("PRAGMA foreign_keys = ON");
    database.exec(await readFile(new URL("../migrations/0001_core_foundation.sql", import.meta.url), "utf8"));
    database.exec(await readFile(new URL("../migrations/0002_channel_ingress.sql", import.meta.url), "utf8"));
    let clockValue = "2026-12-26T08:00:00.000Z";
    const at = () => clockValue;
    database.prepare("INSERT INTO identities(user_id,lookup_hash,lookup_key_id,status,created_at,updated_at) VALUES(?,?,?,?,?,?)")
      .run("u1", "h1", "hmac-1", "active", at(), at());
    database.prepare("INSERT INTO protected_payloads(payload_id,owner_user_id,purpose,key_id,algorithm,nonce_b64,ciphertext_b64,auth_tag_b64,created_at) VALUES(?,?,?,?,?,?,?,?,?)")
      .run("p1", "u1", "whatsapp-outbound", "seal-1", "AES-256-GCM", "n", "c", "t", at());
    database.prepare("INSERT INTO conversations(conversation_id,owner_user_id,channel,status,created_at,updated_at) VALUES(?,?,?,?,?,?)")
      .run("c1", "u1", "whatsapp", "active", at(), at());
    database.prepare(`INSERT INTO outbound_messages
      (outbound_message_id,conversation_id,owner_user_id,payload_id,delivery_class,status,idempotency_key,attempt_count,created_at,updated_at)
      VALUES('o1','c1','u1','p1','session','PENDING','lease-expiry:in-1',0,?,?)`).run(at(), at());

    const repository = createD1ChannelOutboxRepository(d1Adapter(database));
    let releaseProvider;
    let markSendStarted;
    const sendStarted = new Promise(resolve => { markSendStarted = resolve; });
    const providerResult = new Promise(resolve => { releaseProvider = resolve; });
    let sendCalls = 0;
    const drainer = createChannelOutboxDrainer({
      outboxRepository: repository,
      routeRepository: {
        async getActiveAddressForOwner() {
          return { ownerUserId: "u1", purpose: "whatsapp-route-address", payloadId: "route-p1" };
        }
      },
      payloadSealer: {
        async open(sealed) {
          if (sealed.purpose === "whatsapp-outbound") return JSON.stringify({ v: 1, text: "test message" });
          if (sealed.purpose === "whatsapp-route-address") return JSON.stringify({ v: 1, chatId: "12345678901@c.us" });
          throw new Error("unexpected sealed purpose");
        }
      },
      channelPort: {
        async send() {
          sendCalls++;
          markSendStarted();
          return providerResult;
        }
      },
      clock: { now: at },
      idGenerator: (() => { let next = 0; return { next: () => "fence-or-attempt-" + (++next) }; })(),
      enabled: "on"
    });

    const drainPromise = drainer(1);
    await sendStarted;
    clockValue = "2026-12-26T08:01:01.000Z";
    assert.equal(await repository.markExpiredSendingUnknown(clockValue, { next: () => "expired-attempt-1" }), 1);
    releaseProvider({ outcome: "accepted", providerMessageId: "provider-accepted-late" });
    await drainPromise;

    const message = database.prepare("SELECT status,provider_message_id,fencing_token FROM outbound_messages WHERE outbound_message_id='o1'").get();
    assert.deepEqual({ ...message }, { status: "UNKNOWN", provider_message_id: null, fencing_token: null });
    const attempts = database.prepare("SELECT outcome,provider_message_id FROM outbound_attempts WHERE outbound_message_id='o1' ORDER BY attempt_number").all();
    assert.deepEqual(attempts.map(row => ({ ...row })), [{ outcome: "unknown", provider_message_id: null }]);
    assert.equal(database.prepare("SELECT COUNT(*) AS n FROM outbound_messages WHERE status='SENT_ACCEPTED'").get().n, 0);
    assert.equal(database.prepare("SELECT COUNT(*) AS n FROM delivery_evidence WHERE outbound_message_id='o1'").get().n, 0);
    assert.equal(await repository.claimPending({
      now: clockValue, leaseExpiresAt: "2026-12-26T08:02:01.000Z", fencingToken: "retry-must-not-claim"
    }), null);
    const secondDrain = await drainer(1);
    assert.equal(secondDrain.processed, 0);
    assert.equal(sendCalls, 1, "UNKNOWN must not trigger a second provider call");
  } finally {
    database.close();
  }
});
