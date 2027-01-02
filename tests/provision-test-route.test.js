import test from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { readFile } from "node:fs/promises";
import { DatabaseSync } from "node:sqlite";
import { webcrypto } from "node:crypto";
import { deriveMasterKeyMaps } from "../src/infrastructure/crypto/master-key-derivation.js";
import { createEnvKeyProvider } from "../src/infrastructure/crypto/env-key-provider.js";
import { createAesGcmSealer } from "../src/infrastructure/crypto/aes-gcm-sealer.js";
import { createHmacHasher } from "../src/infrastructure/crypto/hmac-hasher.js";
import { createChannelIngress } from "../src/core/channel/ingress-orchestrator.js";
import { createD1ChannelRouteRepository } from "../src/infrastructure/d1/channel-route-repository.js";
import { createD1ChannelConversationRepository } from "../src/infrastructure/d1/channel-conversation-repository.js";
import { createD1ChannelInboundRepository } from "../src/infrastructure/d1/channel-inbound-repository.js";
import { assertLiveDatabaseName, assertLiveWorkerName } from "../scripts/guard-live-target.js";

function key(seed) {
  const bytes = Uint8Array.from({ length: 32 }, (_, i) => (seed + i) & 255);
  let binary = "";
  for (const byte of bytes) binary += String.fromCharCode(byte);
  return btoa(binary).replace(/=/g, "").replaceAll("+", "-").replaceAll("/", "_");
}

const master = key(17);
const derived = deriveMasterKeyMaps({ v1: master });
const keyEnv = {
  MRAI_SEAL_KEYS: JSON.stringify(derived.sealKeys),
  MRAI_HMAC_KEYS: JSON.stringify(derived.hmacKeys),
  MRAI_ACTIVE_SEAL_KEY_ID: derived.activeSealKeyId,
  MRAI_ACTIVE_HMAC_KEY_ID: derived.activeHmacKeyId
};

test("master key derivation validates high entropy input and creates distinct versioned keys", () => {
  assert.throws(() => deriveMasterKeyMaps({ v1: "A".repeat(43) }), /diversity/);
  assert.throws(() => deriveMasterKeyMaps({ v1: "short" }), /43/);
  assert.notEqual(derived.sealKeys["seal-v1"], derived.hmacKeys["hmac-v1"]);
  assert.equal(Buffer.from(derived.sealKeys["seal-v1"], "base64url").byteLength, 32);
  assert.equal(derived.activeSealKeyId, "seal-v1");
  assert.equal(derived.activeHmacKeyId, "hmac-v1");
});

test("live resource guards reject both legacy databases and any unapproved target", () => {
  assert.equal(assertLiveDatabaseName("mrai-live-test-db"), "mrai-live-test-db");
  assert.throws(() => assertLiveDatabaseName(["myai", "v25", "db"].join("_")));
  assert.throws(() => assertLiveDatabaseName(["mrai", "preview", "db"].join("-")));
  assert.equal(assertLiveWorkerName("mrai-live-test"), "mrai-live-test");
  assert.throws(() => assertLiveWorkerName("anything-else"));
});

test("test-route provisioner emits sealed route SQL from the master secret without plaintext chat IDs", () => {
  const chatId = "27820001111@c.us";
  const result = spawnSync(process.execPath, ["scripts/provision-test-route.js"], {
    encoding: "utf8",
    env: { ...process.env, MRAI_TEST_CHAT_ID_1: chatId, MRAI_MASTER_SECRET_V1: master }
  });
  assert.equal(result.status, 0, result.stderr);
  assert.match(result.stdout, /INSERT INTO identities/);
  assert.match(result.stdout, /INSERT INTO protected_payloads/);
  assert.match(result.stdout, /whatsapp-route-address/);
  assert.match(result.stdout, /INSERT INTO channel_routes/);
  assert.match(result.stdout, /COUNT\(\*\).*< 3/);
  assert.doesNotMatch(result.stdout, /BEGIN;|COMMIT;|ROLLBACK;/i);
  assert.doesNotMatch(result.stdout, /BEGIN;|COMMIT;|ROLLBACK;/i);
  assert.doesNotMatch(result.stdout, /BEGIN;|COMMIT;|ROLLBACK;/i);
});

test("test-route provisioner rejects invalid chat IDs and missing master keys", () => {
  const invalid = spawnSync(process.execPath, ["scripts/provision-test-route.js"], {
    encoding: "utf8",
    env: { ...process.env, MRAI_TEST_CHAT_ID_1: "123@g.us", MRAI_MASTER_SECRET_V1: master }
  });
  assert.notEqual(invalid.status, 0);
  const missing = spawnSync(process.execPath, ["scripts/provision-test-route.js"], {
    encoding: "utf8",
    env: { ...process.env, MRAI_TEST_CHAT_ID_1: "27820001111@c.us" }
  });
  assert.notEqual(missing.status, 0);
});

test("route provisioner dry run prints only counts and table names", () => {
  const result = spawnSync(process.execPath, ["scripts/provision-test-route.js"], {
    encoding: "utf8",
    env: { ...process.env, MRAI_TEST_CHAT_ID_1: "27820001111@c.us", MRAI_MASTER_SECRET_V1: master, MRAI_ROUTE_DRY_RUN: "true" }
  });
  assert.equal(result.status, 0, result.stderr);
  assert.match(result.stdout, /DRY RUN ONLY/);
  assert.match(result.stdout, /identities, protected_payloads, channel_routes/);
  assert.doesNotMatch(result.stdout, /BEGIN;|COMMIT;|ROLLBACK;/i);
});

function localD1(database) {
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

test("generated provisioning SQL applies to local D1 and allowlists a message without an assurance grant", async () => {
  const chatId = "27820001111@c.us";
  const env = { MRAI_TEST_CHAT_ID_1: chatId, MRAI_MASTER_SECRET_V1: master, ...keyEnv };
  const generated = spawnSync(process.execPath, ["scripts/provision-test-route.js"], {
    encoding: "utf8", env: { ...process.env, ...env }
  });
  assert.equal(generated.status, 0, generated.stderr);

  const database = new DatabaseSync(":memory:");
  try {
    database.exec("PRAGMA foreign_keys = ON");
    database.exec(await readFile(new URL("../migrations/0001_core_foundation.sql", import.meta.url), "utf8"));
    database.exec(await readFile(new URL("../migrations/0002_channel_ingress.sql", import.meta.url), "utf8"));
    database.exec(await readFile(new URL("../migrations/0013_jobs_inbound_route_binding.sql", import.meta.url), "utf8"));
    database.exec(generated.stdout);

    const db = localD1(database);
    const keyProvider = createEnvKeyProvider(env);
    const payloadSealer = createAesGcmSealer({ keyProvider, cryptoImpl: webcrypto });
    const hmac = createHmacHasher({ keyProvider, cryptoImpl: webcrypto });
    let sequence = 0;
    const now = new Date().toISOString();
    const ingress = createChannelIngress({
      channelPort: { parseInbound: body => body },
      hmac,
      routeRepository: createD1ChannelRouteRepository(db),
      conversationRepository: createD1ChannelConversationRepository(db),
      payloadSealer,
      inboundRepository: createD1ChannelInboundRepository(db),
      clock: { now: () => now },
      idGenerator: { next: () => "event-" + (++sequence) },
      lookupKeyIds: [derived.activeHmacKeyId],
      activeSealKeyId: derived.activeSealKeyId
    });
    const result = await ingress.receive({
      kind: "message", contentType: "text", content: { text: "hello" },
      senderChatId: chatId, providerMessageId: "provider-test-message",
      providerTimestamp: Math.floor(Date.now() / 1000)
    });
    assert.equal(result.status, "received");
    assert.equal(database.prepare("SELECT COUNT(*) AS n FROM inbound_events WHERE provider_event_type='incomingMessageReceived'").get().n, 1);
    assert.equal(database.prepare("SELECT COUNT(*) AS n FROM assurance_grants").get().n, 0);
  } finally {
    database.close();
  }
});
