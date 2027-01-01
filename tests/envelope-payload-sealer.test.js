import test from "node:test";
import assert from "node:assert/strict";
import { webcrypto } from "node:crypto";
import { createEnvelopePayloadSealer } from "../src/infrastructure/crypto/envelope-payload-sealer.js";

function key(seed) {
  return Uint8Array.from({ length: 32 }, (_, i) => (seed + i) & 255);
}
function provider() {
  const keys = new Map([["seal-old", key(1)], ["seal-new", key(77)]]);
  return { getEncryptionKey: async id => {
    const value = keys.get(id);
    if (!value) throw new TypeError("Seal key ID is not configured");
    return Uint8Array.from(value);
  }};
}
const base = Object.freeze({
  ownerUserId: "candidate-1",
  payloadId: "payload-1",
  purpose: "jobs-cv",
  keyId: "seal-old",
  plaintext: "Candidate CV content",
  createdAt: "2027-01-01T10:00:00.000Z"
});

test("envelope sealer encrypts content under a random DEK and opens it", async () => {
  const sealer = createEnvelopePayloadSealer({ keyProvider: provider(), cryptoImpl: webcrypto });
  const record = await sealer.seal(base);
  assert.equal(record.algorithm, "AES-256-GCM-ENVELOPE-V1");
  assert.equal(record.ownerUserId, base.ownerUserId);
  assert.equal(record.payloadId, base.payloadId);
  assert.equal(await sealer.open(record), base.plaintext);
  assert.equal(JSON.stringify(record).includes(base.plaintext), false);
  assert.notEqual(record.wrappedDekCiphertextB64, "");
});

test("payload encryption authenticates owner, payload ID and purpose", async () => {
  const sealer = createEnvelopePayloadSealer({ keyProvider: provider(), cryptoImpl: webcrypto });
  const record = await sealer.seal(base);
  for (const changed of [
    { ownerUserId: "candidate-2" },
    { payloadId: "payload-2" },
    { purpose: "other-purpose" },
    { ciphertextB64: "AAAA" },
    { authTagB64: "AAAA" },
    { nonceB64: "AAAA" }
  ]) {
    await assert.rejects(() => sealer.open({ ...record, ...changed }));
  }
});

test("rewrap rotates the KEK without changing content ciphertext or plaintext", async () => {
  const sealer = createEnvelopePayloadSealer({ keyProvider: provider(), cryptoImpl: webcrypto });
  const record = await sealer.seal(base);
  const rotated = await sealer.rewrap(record, "seal-new");
  assert.equal(rotated.keyId, "seal-new");
  assert.equal(rotated.ciphertextB64, record.ciphertextB64);
  assert.equal(rotated.authTagB64, record.authTagB64);
  assert.equal(rotated.nonceB64, record.nonceB64);
  assert.notEqual(rotated.wrappedDekCiphertextB64, record.wrappedDekCiphertextB64);
  assert.equal(await sealer.open(rotated), base.plaintext);
});

test("erasure blanks both content and wrapped DEK and makes payload unreadable", async () => {
  const sealer = createEnvelopePayloadSealer({ keyProvider: provider(), cryptoImpl: webcrypto });
  const record = await sealer.seal(base);
  const erased = sealer.erase(record, "2027-01-02T10:00:00.000Z");
  assert.equal(erased.ciphertextB64, "");
  assert.equal(erased.wrappedDekCiphertextB64, "");
  assert.equal(erased.erasedAt, "2027-01-02T10:00:00.000Z");
  await assert.rejects(() => sealer.open(erased), error => error.code === "PAYLOAD_ERASED");
});

test("missing keys, malformed metadata and oversized plaintext fail closed", async () => {
  const sealer = createEnvelopePayloadSealer({ keyProvider: provider(), cryptoImpl: webcrypto, maximumPlaintextBytes: 8 });
  await assert.rejects(() => sealer.seal({ ...base, plaintext: "too many bytes" }), /size limit/u);
  const record = await sealer.seal({ ...base, plaintext: "short" });
  await assert.rejects(() => sealer.open({ ...record, keyId: "missing" }), /not configured/u);
  assert.throws(() => sealer.erase(record, "not-a-time"), /canonical UTC/u);
  assert.throws(() => sealer.erase({ ...record, extra: true }, "2027-01-02T10:00:00.000Z"), /unexpected field/u);
});

test("key-wrap authentication binds the payload identity and key version", async () => {
  const sealer = createEnvelopePayloadSealer({ keyProvider: provider(), cryptoImpl: webcrypto });
  const record = await sealer.seal(base);
  await assert.rejects(() => sealer.open({ ...record, keyId: "seal-new" }));
  await assert.rejects(() => sealer.open({ ...record, wrappedDekNonceB64: "AAAAAAAAAAAAAAAA" }));
});

test("handles large bounded payloads without argument-stack expansion", async () => {
  const sealer = createEnvelopePayloadSealer({ keyProvider: provider(), cryptoImpl: webcrypto });
  const plaintext = "x".repeat(256 * 1024);
  const record = await sealer.seal({ ...base, plaintext });
  assert.equal((await sealer.open(record)).length, plaintext.length);
});

test("rejects erasure timestamps before creation and oversized ciphertext metadata", async () => {
  const sealer = createEnvelopePayloadSealer({ keyProvider: provider(), cryptoImpl: webcrypto });
  const record = await sealer.seal(base);
  assert.throws(() => sealer.erase(record, "2026-12-31T10:00:00.000Z"), /cannot precede creation/u);
  const oversized = { ...record, ciphertextB64: "A".repeat(1_400_000) };
  await assert.rejects(() => sealer.open(oversized), /exceeds the maximum size/u);
});


test("repeat erasure clears residual ciphertext when an erasure timestamp already exists", async () => {
  const sealer = createEnvelopePayloadSealer({ keyProvider: provider(), cryptoImpl: webcrypto });
  const record = await sealer.seal(base);
  const partiallyWritten = { ...record, erasedAt: "2027-01-02T10:00:00.000Z" };
  const erased = sealer.erase(partiallyWritten, "2027-01-03T10:00:00.000Z");
  for (const field of ["nonceB64", "ciphertextB64", "authTagB64", "wrappedDekNonceB64", "wrappedDekCiphertextB64", "wrappedDekAuthTagB64"]) {
    assert.equal(erased[field], "");
  }
  assert.equal(erased.erasedAt, "2027-01-02T10:00:00.000Z");
});
 
test("erasure is idempotent and does not depend on valid ciphertext", async () => {
  const sealer = createEnvelopePayloadSealer({ keyProvider: provider(), cryptoImpl: webcrypto });
  const record = await sealer.seal(base);
  const malformed = { ...record, ciphertextB64: "malformed" };
  const erased = sealer.erase(malformed, "2027-01-02T10:00:00.000Z");
  assert.equal(erased.ciphertextB64, "");
  assert.equal(erased.wrappedDekCiphertextB64, "");
  assert.deepEqual(sealer.erase(erased, "2027-01-03T10:00:00.000Z"), erased);
});

test("key provider buffers are not mutated while temporary key copies are used", async () => {
  const shared = key(19);
  const expected = Uint8Array.from(shared);
  const sharedProvider = { getEncryptionKey: async () => shared };
  const sealer = createEnvelopePayloadSealer({ keyProvider: sharedProvider, cryptoImpl: webcrypto });
  const record = await sealer.seal(base);
  assert.deepEqual(shared, expected);
  assert.equal(await sealer.open(record), base.plaintext);
  assert.deepEqual(shared, expected);
});

test("decrypted plaintext byte buffer is wiped after open returns", async () => {
  let lastDecryptedBuffer;
  const cryptoImpl = {
    getRandomValues: webcrypto.getRandomValues.bind(webcrypto),
    subtle: {
      importKey: (...args) => webcrypto.subtle.importKey(...args),
      encrypt: (...args) => webcrypto.subtle.encrypt(...args),
      decrypt: async (...args) => {
        const result = await webcrypto.subtle.decrypt(...args);
        lastDecryptedBuffer = result;
        return result;
      }
    }
  };
  const sealer = createEnvelopePayloadSealer({ keyProvider: provider(), cryptoImpl });
  const record = await sealer.seal(base);
  assert.equal(await sealer.open(record), base.plaintext);
  assert.ok(lastDecryptedBuffer instanceof ArrayBuffer);
  assert.ok(Array.from(new Uint8Array(lastDecryptedBuffer)).every(byte => byte === 0));
});

test("seal wipes encoded plaintext when encryption fails after allocation", async () => {
  let plaintextBuffer;
  const cryptoImpl = {
    getRandomValues: webcrypto.getRandomValues.bind(webcrypto),
    subtle: {
      importKey: (...args) => webcrypto.subtle.importKey(...args),
      encrypt: async (algorithm, keyMaterial, data) => {
        plaintextBuffer = data;
        throw new Error("simulated encryption failure");
      },
      decrypt: (...args) => webcrypto.subtle.decrypt(...args)
    }
  };
  const sealer = createEnvelopePayloadSealer({ keyProvider: provider(), cryptoImpl });
  await assert.rejects(() => sealer.seal(base), /simulated encryption failure/u);
  assert.ok(plaintextBuffer instanceof Uint8Array);
  assert.ok(Array.from(plaintextBuffer).every(byte => byte === 0));
});
