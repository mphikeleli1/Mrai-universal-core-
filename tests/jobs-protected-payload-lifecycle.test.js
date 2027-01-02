import test from "node:test";
import assert from "node:assert/strict";
import { DatabaseSync } from "node:sqlite";
import { webcrypto } from "node:crypto";
import { createChannelIngress } from "../src/core/channel/ingress-orchestrator.js";
import { createEnvelopePayloadSealer } from "../src/infrastructure/crypto/envelope-payload-sealer.js";
import { createJobsProtectedPayloadLifecycle } from "../src/core/jobs/protected-payload-lifecycle.js";
import { createSyntheticEncryptedPayloadRepository } from "./helpers/jobs-encrypted-payload-repository.js";

const T0 = "2027-01-01T00:00:00.000Z";
const PURPOSE = "IN_PROGRESS_CV_ANSWERS";
const keys = new Map([
  ["seal-old", new Uint8Array(32).fill(11)],
  ["seal-new", new Uint8Array(32).fill(22)]
]);
let sequence = 0;

async function trustedContext(ownerUserId) {
  const ingress = createChannelIngress({
    channelPort: { parseInbound: () => ({
      kind: "message", contentType: "text", content: { text: "synthetic" },
      senderChatId: ownerUserId === "owner-a" ? "27820001111@c.us" : "27820002222@c.us",
      providerMessageId: "provider-" + ownerUserId,
      providerTimestamp: 1798797600
    }) },
    hmac: { digest: async keyId => keyId + ":digest" },
    routeRepository: { findActiveByLookupHashes: async () => ({ ownerUserId, status: "active" }) },
    conversationRepository: { findOrCreateActive: async () => ({ conversationId: "conversation-" + ownerUserId, ownerUserId }) },
    payloadSealer: { seal: async input => ({ payloadId: input.payloadId, ownerUserId: input.ownerUserId, purpose: input.purpose, keyId: input.keyId, algorithm: "AES-256-GCM", nonceB64: "n", ciphertextB64: "c", authTagB64: "t" }) },
    inboundRepository: { countRecentMessages: async () => 0, insertMessage: async () => ({ inserted: true }), insertStatus: async () => ({ inserted: true }) },
    clock: { now: () => T0 },
    idGenerator: { next: () => "ingress-" + (++sequence) },
    lookupKeyIds: ["lookup-key"], activeSealKeyId: "seal-old"
  });
  const result = await ingress.receive({});
  assert.equal(result.status, "received");
  return result.identityContext;
}

async function setup() {
  const db = new DatabaseSync(":memory:");
  const payloadRepository = createSyntheticEncryptedPayloadRepository(db);
  const candidates = new Map([
    ["owner-a", { candidateId: "candidate-a", ownerUserId: "owner-a", candidateStatus: "ACTIVE", consentStatus: "ACTIVE" }],
    ["owner-b", { candidateId: "candidate-b", ownerUserId: "owner-b", candidateStatus: "ACTIVE", consentStatus: "ACTIVE" }]
  ]);
  const candidateRepository = { getByOwner: async owner => candidates.get(owner) ?? null };
  const sealer = createEnvelopePayloadSealer({
    keyProvider: { getEncryptionKey: async keyId => new Uint8Array(keys.get(keyId)) },
    cryptoImpl: webcrypto
  });
  let now = T0;
  const service = createJobsProtectedPayloadLifecycle({
    candidateRepository, payloadRepository, sealer,
    idGenerator: { next: () => "payload-" + (++sequence) },
    clock: { now: () => now }, activeKeyId: "seal-old"
  });
  return { db, payloadRepository, candidates, service, sealer, a: await trustedContext("owner-a"), b: await trustedContext("owner-b"), setNow(value) { now = value; } };
}

test("creates encrypted owner-bound payloads; plaintext is absent from SQLite", async () => {
  const s = await setup();
  const created = await s.service.create({ identityContext: s.a, purpose: PURPOSE, intakeId: "intake-test", plaintext: "Synthetic CV answer" });
  assert.equal(created.status, "CREATED");
  const raw = s.payloadRepository.raw(created.payloadId);
  assert.equal(raw.includes("Synthetic CV answer"), false);
  assert.equal(await s.service.read({ identityContext: s.a, payloadId: created.payloadId, purpose: PURPOSE }), "Synthetic CV answer");
  s.db.close();
});

test("cross-owner reads and spoofed owner fields are denied", async () => {
  const s = await setup();
  const created = await s.service.create({ identityContext: s.a, purpose: PURPOSE, intakeId: "intake-test", plaintext: "Private synthetic answer" });
  assert.equal(await s.service.read({ identityContext: s.b, payloadId: created.payloadId, purpose: PURPOSE }), null);
  await assert.rejects(() => s.service.create({
    identityContext: s.a, purpose: PURPOSE, intakeId: "intake-test", plaintext: "spoof",
    ownerUserId: "owner-b"
  }), /unexpected or missing fields/);
  s.db.close();
});

test("expiry blocks reads and replaces ciphertext with an erasure tombstone", async () => {
  const s = await setup();
  const created = await s.service.create({ identityContext: s.a, purpose: PURPOSE, intakeId: "intake-test", plaintext: "Expiring synthetic answer" });
  s.setNow(created.expiresAt);
  assert.equal(await s.service.read({ identityContext: s.a, payloadId: created.payloadId, purpose: PURPOSE }), null);
  const stored = JSON.parse(s.payloadRepository.raw(created.payloadId));
  assert.equal(stored.erasedAt, created.expiresAt);
  assert.equal(stored.ciphertextB64, "");
  assert.equal(stored.wrappedDekCiphertextB64, "");
  s.db.close();
});

test("tampered expiry metadata cannot extend a payload's retention window", async () => {
  const s = await setup();
  const created = await s.service.create({ identityContext: s.a, purpose: PURPOSE, intakeId: "intake-test", plaintext: "Expiry integrity test" });
  s.db.prepare("UPDATE synthetic_encrypted_payloads SET expires_at=? WHERE payload_id=?")
    .run("2099-01-01T00:00:00.000Z", created.payloadId);
  s.setNow(created.expiresAt);
  assert.equal(await s.service.read({ identityContext: s.a, payloadId: created.payloadId, purpose: PURPOSE }), null);
  s.db.close();
});

test("revoked consent blocks reads but does not block the owner's erasure request", async () => {
  const s = await setup();
  const created = await s.service.create({ identityContext: s.a, purpose: PURPOSE, intakeId: "intake-test", plaintext: "Revocation test" });
  s.candidates.set("owner-a", { ...s.candidates.get("owner-a"), candidateStatus: "PAUSED", consentStatus: "REVOKED" });
  assert.equal(await s.service.read({ identityContext: s.a, payloadId: created.payloadId, purpose: PURPOSE }), null);
  const erased = await s.service.erase({ identityContext: s.a, payloadId: created.payloadId, purpose: PURPOSE });
  assert.equal(erased.erased, true);
  assert.equal(await s.service.read({ identityContext: s.a, payloadId: created.payloadId, purpose: PURPOSE }), null);
  s.db.close();
});

test("erasure is repeatable and does not restore ciphertext", async () => {
  const s = await setup();
  const created = await s.service.create({ identityContext: s.a, purpose: PURPOSE, intakeId: "intake-test", plaintext: "Erase me" });
  assert.equal((await s.service.erase({ identityContext: s.a, payloadId: created.payloadId, purpose: PURPOSE })).erased, true);
  const again = await s.service.erase({ identityContext: s.a, payloadId: created.payloadId, purpose: PURPOSE });
  assert.equal(again.erased, true);
  assert.equal(again.alreadyErased, true);
  assert.equal(JSON.parse(s.payloadRepository.raw(created.payloadId)).ciphertextB64, "");
  s.db.close();
});

test("KEK rewrap requires the exact current key ID and preserves readable plaintext", async () => {
  const s = await setup();
  const created = await s.service.create({ identityContext: s.a, purpose: PURPOSE, intakeId: "intake-test", plaintext: "Rotation test" });
  assert.deepEqual(await s.service.rewrap({
    identityContext: s.a, payloadId: created.payloadId, purpose: PURPOSE,
    expectedKeyId: "seal-new", newKeyId: "seal-old"
  }), { rotated: false });
  assert.deepEqual(await s.service.rewrap({
    identityContext: s.a, payloadId: created.payloadId, purpose: PURPOSE,
    expectedKeyId: "seal-old", newKeyId: "seal-new"
  }), { rotated: true, keyId: "seal-new" });
  assert.equal(await s.service.read({ identityContext: s.a, payloadId: created.payloadId, purpose: PURPOSE }), "Rotation test");
  s.db.close();
});

test("rejects altered authenticated metadata and purpose confusion", async () => {
  const s = await setup();
  const created = await s.service.create({ identityContext: s.a, purpose: PURPOSE, intakeId: "intake-test", plaintext: "AAD test" });
  const stored = s.payloadRepository.getOwned({ payloadId: created.payloadId, ownerUserId: "owner-a", purpose: PURPOSE });
  const { candidateId, expiresAt, ...sealed } = stored;
  await assert.rejects(() => s.sealer.open({ ...sealed, purpose: "CONFIRMED_PRIVATE_CV_DRAFT" }));
  assert.equal(await s.service.read({ identityContext: s.a, payloadId: created.payloadId, purpose: "CONFIRMED_PRIVATE_CV_DRAFT" }), null);
  await assert.rejects(() => s.service.create({ identityContext: s.a, purpose: "UNLISTED", plaintext: "no" }), /not permitted/);
  assert.equal(stored.ownerUserId, "owner-a");
  assert.equal(sealed.purpose, PURPOSE);
  s.db.close();
});

test("tampering with creation and expiry dates together fails authenticated decryption", async () => {
  const s = await setup();
  const created = await s.service.create({ identityContext: s.a, purpose: PURPOSE, intakeId: "intake-test", plaintext: "Authenticated retention dates" });
  const row = s.db.prepare("SELECT record_json FROM synthetic_encrypted_payloads WHERE payload_id=?").get(created.payloadId);
  const record = JSON.parse(row.record_json);
  record.createdAt = "2028-01-01T00:00:00.000Z";
  record.expiresAt = "2028-01-31T00:00:00.000Z";
  s.db.prepare("UPDATE synthetic_encrypted_payloads SET record_json=?,expires_at=? WHERE payload_id=?").run(JSON.stringify(record), record.expiresAt, created.payloadId);
  await assert.rejects(() => s.service.read({ identityContext: s.a, payloadId: created.payloadId, purpose: PURPOSE }));
  s.db.close();
});

test("expired payload is tombstoned even after consent is revoked", async () => {
  const s = await setup();
  const created = await s.service.create({ identityContext: s.a, purpose: PURPOSE, intakeId: "intake-test", plaintext: "Expired after revocation" });
  s.candidates.set("owner-a", { ...s.candidates.get("owner-a"), candidateStatus: "PAUSED", consentStatus: "REVOKED" });
  s.setNow(created.expiresAt);
  assert.equal(await s.service.read({ identityContext: s.a, payloadId: created.payloadId, purpose: PURPOSE }), null);
  const stored = JSON.parse(s.payloadRepository.raw(created.payloadId));
  assert.equal(stored.erasedAt, created.expiresAt);
  assert.equal(stored.ciphertextB64, "");
  s.db.close();
});

test("owner can erase payload after candidate record has been deleted", async () => {
  const s = await setup();
  const created = await s.service.create({ identityContext: s.a, purpose: PURPOSE, intakeId: "intake-test", plaintext: "Erase after profile deletion" });
  s.candidates.delete("owner-a");
  const erased = await s.service.erase({ identityContext: s.a, payloadId: created.payloadId, purpose: PURPOSE });
  assert.equal(erased.erased, true);
  assert.equal(JSON.parse(s.payloadRepository.raw(created.payloadId)).ciphertextB64, "");
  s.db.close();
});
