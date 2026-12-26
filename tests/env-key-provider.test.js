import test from "node:test";
import assert from "node:assert/strict";
import { createEnvKeyProvider } from "../src/infrastructure/crypto/env-key-provider.js";

function encodedKey(seed) {
  const bytes = Uint8Array.from({ length: 32 }, (_, index) => (seed + index) & 255);
  let binary = "";
  for (const byte of bytes) binary += String.fromCharCode(byte);
  return btoa(binary).replace(/=/g, "").replace(/\+/g, "-").replace(/\//g, "_");
}

test("environment key provider lazily loads and validates configured 32-byte keys", () => {
  const env = {
    MRAI_HMAC_KEYS: JSON.stringify({ "hmac-old": encodedKey(1), "hmac-new": encodedKey(2) }),
    MRAI_SEAL_KEYS: JSON.stringify({ "seal-old": encodedKey(3), "seal-new": encodedKey(4) }),
    MRAI_ACTIVE_HMAC_KEY_ID: "hmac-new",
    MRAI_ACTIVE_SEAL_KEY_ID: "seal-new"
  };
  const provider = createEnvKeyProvider(env);
  assert.equal(provider.getActiveHmacKeyId(), "hmac-new");
  assert.equal(provider.getActiveSealKeyId(), "seal-new");
  assert.deepEqual(provider.getHmacKeyIds(), ["hmac-old", "hmac-new"]);
  assert.equal(provider.getEncryptionKey("seal-old").byteLength, 32);
  assert.equal(provider.getHmacKey("hmac-old").byteLength, 32);
  const first = provider.getHmacKey("hmac-new");
  first[0] = 0;
  assert.notEqual(provider.getHmacKey("hmac-new")[0], 0);
});

test("environment key provider fails closed on first access to invalid configuration", () => {
  const provider = createEnvKeyProvider({ MRAI_HMAC_KEYS: "not-json" });
  assert.throws(() => provider.getHmacKeyIds(), /configuration is invalid/);
  const invalid = createEnvKeyProvider({
    MRAI_HMAC_KEYS: JSON.stringify({ "hmac-new": encodedKey(1) }),
    MRAI_SEAL_KEYS: JSON.stringify({ "seal-new": encodedKey(2) }),
    MRAI_ACTIVE_HMAC_KEY_ID: "missing",
    MRAI_ACTIVE_SEAL_KEY_ID: "seal-new"
  });
  assert.throws(() => invalid.getActiveHmacKeyId(), /Active HMAC key ID/);
  assert.throws(() => createEnvKeyProvider({
    MRAI_HMAC_KEYS: JSON.stringify({ "hmac-new": "abc" })
  }).getHmacKeyIds(), /32 bytes/);
});
