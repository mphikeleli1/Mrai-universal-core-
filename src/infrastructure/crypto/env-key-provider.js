function decodeBase64Url(value) {
  if (typeof value !== "string" || !/^[A-Za-z0-9_-]+={0,2}$/.test(value)) {
    throw new TypeError("Invalid key encoding");
  }
  const unpadded = value.replace(/=+$/, "");
  if (unpadded.length % 4 === 1 || (value.includes("=") && value.length % 4 !== 0)) {
    throw new TypeError("Invalid key encoding");
  }
  const base64 = unpadded.replace(/-/g, "+").replace(/_/g, "/");
  const padded = base64 + "=".repeat((4 - base64.length % 4) % 4);
  let binary;
  try { binary = atob(padded); } catch { throw new TypeError("Invalid key encoding"); }
  const bytes = Uint8Array.from(binary, character => character.charCodeAt(0));
  if (bytes.byteLength !== 32) throw new TypeError("Keys must decode to exactly 32 bytes");
  return bytes;
}

function parseKeyMap(serialized, maximumKeys = Number.MAX_SAFE_INTEGER) {
  if (typeof serialized !== "string" || !serialized) throw new TypeError("Cryptographic key configuration is missing");
  let parsed;
  try { parsed = JSON.parse(serialized); } catch { throw new TypeError("Cryptographic key configuration is invalid"); }
  if (!parsed || typeof parsed !== "object" || Array.isArray(parsed) ||
      Object.getPrototypeOf(parsed) !== Object.prototype) throw new TypeError("Cryptographic key map must be an object");
  const entries = Object.entries(parsed);
  if (!entries.length || entries.length > maximumKeys) throw new TypeError("Cryptographic key map has an invalid number of keys");
  const result = new Map();
  for (const [keyId, encoded] of entries) {
    if (!/^[a-z0-9][a-z0-9-]{2,31}$/.test(keyId)) throw new TypeError("Invalid cryptographic key ID");
    result.set(keyId, decodeBase64Url(encoded));
  }
  return result;
}

export function createEnvKeyProvider(env) {
  if (!env || typeof env !== "object") throw new TypeError("Worker environment is required");
  let sealKeys;
  let hmacKeys;
  function loadSealKeys() { if (!sealKeys) sealKeys = parseKeyMap(env.MRAI_SEAL_KEYS); return sealKeys; }
  function loadHmacKeys() { if (!hmacKeys) hmacKeys = parseKeyMap(env.MRAI_HMAC_KEYS); return hmacKeys; }
  function get(map, keyId, label) {
    const key = map.get(keyId);
    if (!key) throw new TypeError(label + " key ID is not configured");
    return new Uint8Array(key);
  }
  return Object.freeze({
    getEncryptionKey(keyId) { return get(loadSealKeys(), keyId, "Seal"); },
    getHmacKey(keyId) { return get(loadHmacKeys(), keyId, "HMAC"); },
    getHmacKeyIds() { return Object.freeze([...loadHmacKeys().keys()]); },
    getActiveHmacKeyId() {
      const keyId = env.MRAI_ACTIVE_HMAC_KEY_ID;
      if (typeof keyId !== "string" || !loadHmacKeys().has(keyId)) throw new TypeError("Active HMAC key ID is not configured");
      return keyId;
    },
    getActiveSealKeyId() {
      const keyId = env.MRAI_ACTIVE_SEAL_KEY_ID;
      if (typeof keyId !== "string" || !loadSealKeys().has(keyId)) throw new TypeError("Active seal key ID is not configured");
      return keyId;
    }
  });
}
