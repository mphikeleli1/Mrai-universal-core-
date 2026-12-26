import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { DatabaseSync } from "node:sqlite";
import { createD1ChannelInboundRepository } from "../src/infrastructure/d1/channel-inbound-repository.js";

test("0002 channel migration creates private, deduplicated and append-only channel storage", async () => {
  const sql = await readFile(new URL("../migrations/0002_channel_ingress.sql", import.meta.url), "utf8");
  const db = new DatabaseSync(":memory:");
  try {
    db.exec(await readFile(new URL("../migrations/0001_core_foundation.sql", import.meta.url), "utf8"));
    db.exec(sql);
    const tables = db.prepare("SELECT name FROM sqlite_master WHERE type='table'").all().map(row => row.name);
    for (const name of ["conversations","channel_routes","inbound_events","outbound_messages","outbound_attempts","delivery_evidence"]) {
      assert.ok(tables.includes(name), name);
    }
    const columns = table => db.prepare("PRAGMA table_info(" + table + ")").all().map(row => row.name);
    for (const table of ["conversations","channel_routes","inbound_events","outbound_messages","outbound_attempts","delivery_evidence"]) {
      const names = columns(table);
      assert.equal(names.some(name => /phone|message_text|body_text|plaintext/i.test(name)), false, table);
    }
    assert.ok(sql.includes("idx_inbound_message_dedupe"));
    assert.ok(sql.includes("idx_inbound_status_dedupe"));
    assert.ok(sql.includes("idx_delivery_evidence_matched_dedupe"));
    assert.match(sql, /CREATE TRIGGER delivery_evidence_no_update BEFORE UPDATE ON delivery_evidence/);
    assert.match(sql, /delivery evidence is append-only/);
  } finally {
    db.close();
  }
});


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

test("repeated unmatched-status reconciliation inserts only one matched evidence row", async () => {
  const database = new DatabaseSync(":memory:");
  try {
    database.exec(await readFile(new URL("../migrations/0001_core_foundation.sql", import.meta.url), "utf8"));
    database.exec(await readFile(new URL("../migrations/0002_channel_ingress.sql", import.meta.url), "utf8"));
    const at = "2026-12-26T08:00:00.000Z";
    database.prepare("INSERT INTO identities(user_id,lookup_hash,lookup_key_id,status,created_at,updated_at) VALUES(?,?,?,?,?,?)")
      .run("u1", "h1", "key-1", "active", at, at);
    database.prepare("INSERT INTO protected_payloads(payload_id,owner_user_id,purpose,key_id,algorithm,nonce_b64,ciphertext_b64,auth_tag_b64,created_at) VALUES(?,?,?,?,?,?,?,?,?)")
      .run("p1", "u1", "whatsapp-outbound", "seal-1", "AES-256-GCM", "n", "c", "t", at);
    database.prepare("INSERT INTO conversations(conversation_id,owner_user_id,channel,status,created_at,updated_at) VALUES(?,?,?,?,?,?)")
      .run("c1", "u1", "whatsapp", "active", at, at);
    database.prepare("INSERT INTO outbound_messages(outbound_message_id,conversation_id,owner_user_id,payload_id,delivery_class,status,idempotency_key,attempt_count,created_at,updated_at) VALUES(?,?,?,?,?,'SENT_ACCEPTED',?,1,?,?)")
      .run("o1", "c1", "u1", "p1", "session", "ack:in-1", at, at);
    database.prepare("INSERT INTO inbound_events(event_id,channel,provider_message_id,provider_event_type,provider_status,provider_timestamp,received_at,processing_status) VALUES(?,?,?,'outgoingMessageStatus',?,?,?,'STATUS_UNMATCHED')")
      .run("status-1", "whatsapp", "provider-1", "delivered", 1800000000, at);
    database.prepare("INSERT INTO delivery_evidence(evidence_id,channel,provider_message_id,provider_status,received_at) VALUES(?,?,?,?,?)")
      .run("evidence-unmatched", "whatsapp", "provider-1", "delivered", at);

    const repository = createD1ChannelInboundRepository(d1Adapter(database));
    let id = 0;
    const args = {
      providerMessageId: "provider-1", outboundMessageId: "o1",
      conversationId: "c1", matchedAt: at, idGenerator: { next: () => "matched-" + (++id) }
    };
    assert.equal(await repository.matchUnmatchedStatuses(args), 1);
    assert.equal(await repository.matchUnmatchedStatuses(args), 1);
    assert.equal(database.prepare("SELECT COUNT(*) AS n FROM delivery_evidence WHERE outbound_message_id='o1'").get().n, 1);
  } finally {
    database.close();
  }
});
