const encode = bytes => btoa(String.fromCharCode(...new Uint8Array(bytes)));
const decode = value => Uint8Array.from(atob(value), character => character.charCodeAt(0));
export function createAesGcmSealer({ keyProvider, cryptoImpl = globalThis.crypto }) {
  if (!keyProvider?.getEncryptionKey) throw new TypeError("Encryption key provider required");
  return {
    async seal({ ownerUserId, payloadId, purpose, plaintext, keyId }) {
      if (!ownerUserId || !payloadId || !purpose || typeof plaintext !== "string" || !keyId) {
        throw new TypeError("Invalid protected payload");
      }
      const raw = await keyProvider.getEncryptionKey(keyId);
      if (!(raw instanceof Uint8Array) || raw.byteLength !== 32) throw new TypeError("AES-256-GCM requires a 32-byte key");
      const key = await cryptoImpl.subtle.importKey("raw", raw, { name: "AES-GCM" }, false, ["encrypt"]);
      const nonce = cryptoImpl.getRandomValues(new Uint8Array(12));
      const aad = new TextEncoder().encode(JSON.stringify([ownerUserId, payloadId, purpose]));
      const encrypted = new Uint8Array(await cryptoImpl.subtle.encrypt(
        { name: "AES-GCM", iv: nonce, additionalData: aad, tagLength: 128 },
        key, new TextEncoder().encode(plaintext)
      ));
      return {
        payloadId, ownerUserId, purpose, keyId, algorithm: "AES-256-GCM",
        nonceB64: encode(nonce), ciphertextB64: encode(encrypted.slice(0, -16)),
        authTagB64: encode(encrypted.slice(-16))
      };
    },
    async open(record) {
      // An erased payload has its content blanked. Fail closed with a clear code, never guess.
      if (!record?.nonceB64 || !record?.authTagB64) {
        throw Object.assign(new Error("Protected payload has been erased"), { code: "PAYLOAD_ERASED" });
      }
      const raw = await keyProvider.getEncryptionKey(record.keyId);
      if (!(raw instanceof Uint8Array) || raw.byteLength !== 32) throw new TypeError("AES-256-GCM requires a 32-byte key");
      const key = await cryptoImpl.subtle.importKey("raw", raw, { name: "AES-GCM" }, false, ["decrypt"]);
      const aad = new TextEncoder().encode(JSON.stringify([record.ownerUserId, record.payloadId, record.purpose]));
      const combined = new Uint8Array([...decode(record.ciphertextB64), ...decode(record.authTagB64)]);
      const clear = await cryptoImpl.subtle.decrypt(
        { name: "AES-GCM", iv: decode(record.nonceB64), additionalData: aad, tagLength: 128 },
        key, combined
      );
      return new TextDecoder().decode(clear);
    }
  };
}
