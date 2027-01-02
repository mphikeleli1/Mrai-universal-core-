import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { DatabaseSync } from "node:sqlite";
import { createChannelIngress } from "../src/core/channel/ingress-orchestrator.js";
import { createD1ChannelInboundRepository } from "../src/infrastructure/d1/channel-inbound-repository.js";
import { createD1ChannelConversationRepository } from "../src/infrastructure/d1/channel-conversation-repository.js";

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

test("soft sender rate cap drops the 31st persisted-window message without writes and resets after 60 seconds", async () => {
  const database = new DatabaseSync(":memory:");
  try {
    database.exec(await readFile(new URL("../migrations/0001_core_foundation.sql", import.meta.url), "utf8"));
    database.exec(await readFile(new URL("../migrations/0002_channel_ingress.sql", import.meta.url), "utf8"));
    database.exec(await readFile(new URL("../migrations/0013_jobs_inbound_route_binding.sql", import.meta.url), "utf8"));
    const db = d1Adapter(database);
    const start = "2026-12-26T08:00:00.000Z";
    database.prepare("INSERT INTO identities(user_id,lookup_hash,lookup_key_id,status,created_at,updated_at) VALUES(?,?,?,?,?,?)")
      .run("user-1", "identity-hash", "hmac-old", "active", start, start);
    database.prepare("INSERT INTO conversations(conversation_id,owner_user_id,channel,status,created_at,updated_at) VALUES(?,?,?,'active',?,?)")
      .run("conversation-1", "user-1", "whatsapp", start, start);
    const seed = database.prepare(`INSERT INTO inbound_events
      (event_id,channel,provider_message_id,provider_event_type,provider_status,owner_user_id,conversation_id,payload_id,provider_timestamp,received_at,processing_status)
      VALUES(?,'whatsapp',?,'incomingMessageReceived',NULL,'user-1','conversation-1',NULL,? ,?,'RECEIVED_PENDING_INTERPRETATION')`);
    for (let i = 1; i <= 30; i++) seed.run("seed-" + i, "provider-seed-" + i, 1798272000, start);

    let now = "2026-12-26T08:00:30.000Z";
    let sequence = 0;
    let sealCalls = 0;
    const inboundRepository = createD1ChannelInboundRepository(db);
    const ingress = createChannelIngress({
      channelPort: { parseInbound: body => body },
      hmac: { digest: async (keyId, sender) => keyId + ":" + sender },
      routeRepository: {
        findActiveByLookupHashes: async hashes => {
          assert.deepEqual(hashes, [{ keyId: "hmac-old", lookupHash: "hmac-old:27820000000" }]);
          return { ownerUserId: "user-1", routeId: "route-1", status: "active" };
        }
      },
      conversationRepository: createD1ChannelConversationRepository(db),
      payloadSealer: {
        seal: async ({ ownerUserId, payloadId, purpose, plaintext, keyId }) => {
          sealCalls++;
          return {
            payloadId, ownerUserId, purpose, keyId, algorithm: "AES-256-GCM",
            nonceB64: "nonce", ciphertextB64: "ciphertext", authTagB64: "tag"
          };
        }
      },
      inboundRepository,
      clock: { now: () => now },
      idGenerator: { next: () => "generated-" + (++sequence) },
      lookupKeyIds: ["hmac-old"],
      activeSealKeyId: "seal-new"
    });
    const message = providerMessageId => ({
      kind: "message", contentType: "text", content: { text: "hello" },
      senderChatId: "27820000000@c.us", providerMessageId,
      providerTimestamp: 1798272030
    });

    const limited = await ingress.receive(message("provider-31"));
    assert.equal(limited.status, "rate_limited");
    assert.equal(sealCalls, 0);
    assert.equal(database.prepare("SELECT COUNT(*) AS n FROM inbound_events WHERE provider_event_type='incomingMessageReceived'").get().n, 30);
    assert.equal(database.prepare("SELECT COUNT(*) AS n FROM outbound_messages").get().n, 0);

    now = "2026-12-26T08:01:01.000Z";
    const accepted = await ingress.receive(message("provider-32"));
    assert.equal(accepted.status, "received");
    assert.equal(sealCalls, 1);
    assert.equal(database.prepare("SELECT COUNT(*) AS n FROM inbound_events WHERE provider_event_type='incomingMessageReceived'").get().n, 31);
    assert.equal(database.prepare("SELECT COUNT(*) AS n FROM outbound_messages").get().n, 0);
  } finally {
    database.close();
  }
});
