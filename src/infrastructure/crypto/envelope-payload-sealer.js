const ALGORITHM = "AES-256-GCM-ENVELOPE-V1";
const MAX_PLAINTEXT_BYTES = 1_048_576;
const KEY_ID = /^[a-z0-9][a-z0-9-]{2,31}$/u;
const FIELDS = Object.freeze([
  "payloadId", "ownerUserId", "purpose", "keyId", "algorithm",
  "nonceB64", "ciphertextB64", "authTagB64",
  "wrappedDekNonceB64", "wrappedDekCiphertextB64", "wrappedDekAuthTagB64",
  "createdAt", "erasedAt"
]);

function encode(bytes) {
  let binary = "";
  for (const byte of new Uint8Array(bytes)) binary += String.fromCharCode(byte);
  return btoa(binary);
}
function joinBytes(left, right) {
  const result = new Uint8Array(left.byteLength + right.byteLength);
  result.set(left, 0);
  result.set(right, left.byteLength);
  return result;
}
function decode(value, label) {
  if (typeof value !== "string" || !/^(?:[A-Za-z0-9+/]{4})*(?:[A-Za-z0-9+/]{2}==|[A-Za-z0-9+/]{3}=)?$/u.test(value)) {
    throw new TypeError(label + " encoding is invalid");
  }
  return Uint8Array.from(atob(value), character => character.charCodeAt(0));
}
function text(value, max, label) {
  if (typeof value !== "string" || !value.trim() || value.length > max ||
      /[\u0000-\u001f\u007f-\u009f\u2028\u2029\u200b\ufeff]/u.test(value)) {
    throw new TypeError(label + " is invalid");
  }
  return value;
}
function timestamp(value, label) {
  if (typeof value !== "string" || !/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/u.test(value) ||
      !Number.isFinite(Date.parse(value)) || new Date(value).toISOString() !== value) {
    throw new TypeError(label + " must be canonical UTC");
  }
  return value;
}
function aadForPayload(record) {
  return new TextEncoder().encode(JSON.stringify([
    "mrai-encrypted-payload", 1, record.ownerUserId, record.payloadId, record.purpose
  ]));
}
function aadForWrappedDek(record) {
  return new TextEncoder().encode(JSON.stringify([
    "mrai-wrapped-dek", 1, record.ownerUserId, record.payloadId, record.purpose, record.keyId
  ]));
}
function validateIdentity(input) {
  return {
    payloadId: text(input.payloadId, 200, "Payload ID"),
    ownerUserId: text(input.ownerUserId, 200, "Owner ID"),
    purpose: text(input.purpose, 100, "Payload purpose")
  };
}
function validateRecord(record, { allowErased = false } = {}) {
  if (!record || typeof record !== "object" || Array.isArray(record)) throw new TypeError("Encrypted payload record is invalid");
  const proto = Object.getPrototypeOf(record);
  if (proto !== Object.prototype && proto !== null) throw new TypeError("Encrypted payload record is invalid");
  for (const key of Reflect.ownKeys(record)) {
    const d = Object.getOwnPropertyDescriptor(record, key);
    if (typeof key !== "string" || !FIELDS.includes(key) || !d || !d.enumerable ||
        !Object.prototype.hasOwnProperty.call(d, "value")) throw new TypeError("Encrypted payload record has an unexpected field");
  }
  for (const key of FIELDS) if (!Object.hasOwn(record, key)) throw new TypeError("Encrypted payload record is missing " + key);
  const identity = validateIdentity(record);
  if (!KEY_ID.test(record.keyId) || record.algorithm !== ALGORITHM) throw new TypeError("Encrypted payload algorithm or key ID is invalid");
  const createdAt = Date.parse(timestamp(record.createdAt, "Payload creation time"));
  if (record.erasedAt !== null && Date.parse(timestamp(record.erasedAt, "Payload erasure time")) < createdAt) {
    throw new TypeError("Payload erasure time cannot precede creation");
  }
  if (record.erasedAt !== null) {
    if (!allowErased) throw Object.assign(new Error("Protected payload has been erased"), { code: "PAYLOAD_ERASED" });
    return identity;
  }
  if (typeof record.ciphertextB64 !== "string" || record.ciphertextB64.length > Math.ceil(MAX_PLAINTEXT_BYTES * 4 / 3) + 4) {
    throw new TypeError("Payload ciphertext is invalid or exceeds the maximum size");
  }
  decode(record.ciphertextB64, "Payload ciphertext");
  for (const key of ["nonceB64", "authTagB64", "wrappedDekNonceB64", "wrappedDekCiphertextB64", "wrappedDekAuthTagB64"]) {
    if (typeof record[key] !== "string" || !record[key]) throw new TypeError("Encrypted payload field is missing: " + key);
  }
  if (decode(record.nonceB64, "Payload nonce").byteLength !== 12 ||
      decode(record.authTagB64, "Payload tag").byteLength !== 16 ||
      decode(record.wrappedDekNonceB64, "Wrapped DEK nonce").byteLength !== 12 ||
      decode(record.wrappedDekAuthTagB64, "Wrapped DEK tag").byteLength !== 16 ||
      decode(record.wrappedDekCiphertextB64, "Wrapped DEK").byteLength !== 32) {
    throw new TypeError("Encrypted payload cryptographic field length is invalid");
  }
  return identity;
}

export function createEnvelopePayloadSealer({ keyProvider, cryptoImpl = globalThis.crypto, maximumPlaintextBytes = MAX_PLAINTEXT_BYTES }) {
  if (typeof keyProvider?.getEncryptionKey !== "function") throw new TypeError("Encryption key provider required");
  if (!Number.isSafeInteger(maximumPlaintextBytes) || maximumPlaintextBytes < 1 || maximumPlaintextBytes > MAX_PLAINTEXT_BYTES) {
    throw new TypeError("Maximum plaintext size is invalid");
  }

  async function importAesKey(raw, usages) {
    if (!(raw instanceof Uint8Array) || raw.byteLength !== 32) throw new TypeError("AES-256-GCM requires a 32-byte key");
    return cryptoImpl.subtle.importKey("raw", raw, { name: "AES-GCM" }, false, usages);
  }
  async function getRawKek(keyId) {
    const supplied = await keyProvider.getEncryptionKey(keyId);
    if (!(supplied instanceof Uint8Array) || supplied.byteLength !== 32) {
      throw new TypeError("AES-256-GCM requires a 32-byte key");
    }
    // Never wipe or otherwise mutate a provider-owned/shared key buffer.
    return Uint8Array.from(supplied);
  }
  async function unwrapDek(record) {
    const rawKek = await getRawKek(record.keyId);
    try {
      const kek = await importAesKey(rawKek, ["decrypt"]);
      const combined = joinBytes(
        decode(record.wrappedDekCiphertextB64, "Wrapped DEK"),
        decode(record.wrappedDekAuthTagB64, "Wrapped DEK tag")
      );
      const clear = await cryptoImpl.subtle.decrypt({
        name: "AES-GCM",
        iv: decode(record.wrappedDekNonceB64, "Wrapped DEK nonce"),
        additionalData: aadForWrappedDek(record),
        tagLength: 128
      }, kek, combined);
      const dek = new Uint8Array(clear);
      if (dek.byteLength !== 32) {
        dek.fill(0);
        throw new TypeError("Unwrapped data key has an invalid length");
      }
      return dek;
    } finally {
      rawKek.fill(0);
    }
  }
  async function wrapDek(dek, record, keyId) {
    const rawKek = await getRawKek(keyId);
    try {
      const kek = await importAesKey(rawKek, ["encrypt"]);
      const nonce = cryptoImpl.getRandomValues(new Uint8Array(12));
      const encrypted = new Uint8Array(await cryptoImpl.subtle.encrypt({
        name: "AES-GCM", iv: nonce,
        additionalData: aadForWrappedDek({ ...record, keyId }), tagLength: 128
      }, kek, dek));
      return {
        keyId,
        wrappedDekNonceB64: encode(nonce),
        wrappedDekCiphertextB64: encode(encrypted.slice(0, -16)),
        wrappedDekAuthTagB64: encode(encrypted.slice(-16))
      };
    } finally {
      rawKek.fill(0);
    }
  }

  return Object.freeze({
    async seal({ ...input }) {
      const identity = validateIdentity(input);
      const keyId = text(input.keyId, 32, "Key ID");
      if (!KEY_ID.test(keyId)) throw new TypeError("Key ID is invalid");
      if (typeof input.plaintext !== "string") throw new TypeError("Payload plaintext must be text");
      const clear = new TextEncoder().encode(input.plaintext);
      let dek;
      try {
        if (clear.byteLength > maximumPlaintextBytes) throw new TypeError("Payload plaintext exceeds the size limit");
        const createdAt = timestamp(input.createdAt, "Payload creation time");
        dek = cryptoImpl.getRandomValues(new Uint8Array(32));
        const dataKey = await importAesKey(dek, ["encrypt"]);
        const nonce = cryptoImpl.getRandomValues(new Uint8Array(12));
        const base = { ...identity, keyId, algorithm: ALGORITHM };
        const encrypted = new Uint8Array(await cryptoImpl.subtle.encrypt({
          name: "AES-GCM", iv: nonce,
          additionalData: aadForPayload(base), tagLength: 128
        }, dataKey, clear));
        const wrapped = await wrapDek(dek, base, keyId);
        return Object.freeze({
          ...base, ...wrapped,
          nonceB64: encode(nonce),
          ciphertextB64: encode(encrypted.slice(0, -16)),
          authTagB64: encode(encrypted.slice(-16)),
          createdAt, erasedAt: null
        });
      } finally {
        dek?.fill(0);
        clear.fill(0);
      }
    },

    async open(record) {
      validateRecord(record);
      if (decode(record.ciphertextB64, "Payload ciphertext").byteLength > maximumPlaintextBytes) {
        throw new TypeError("Payload ciphertext exceeds the size limit");
      }
      const dek = await unwrapDek(record);
      let clear;
      try {
        const dataKey = await importAesKey(dek, ["decrypt"]);
        const combined = joinBytes(
          decode(record.ciphertextB64, "Payload ciphertext"),
          decode(record.authTagB64, "Payload tag")
        );
        const decrypted = await cryptoImpl.subtle.decrypt({
          name: "AES-GCM",
          iv: decode(record.nonceB64, "Payload nonce"),
          additionalData: aadForPayload(record),
          tagLength: 128
        }, dataKey, combined);
        clear = new Uint8Array(decrypted);
        return new TextDecoder().decode(clear);
      } finally {
        clear?.fill(0);
        dek.fill(0);
      }
    },

    async rewrap(record, newKeyId) {
      validateRecord(record);
      const nextKeyId = text(newKeyId, 32, "New key ID");
      if (!KEY_ID.test(nextKeyId)) throw new TypeError("New key ID is invalid");
      if (nextKeyId === record.keyId) return record;
      const dek = await unwrapDek(record);
      try {
        const wrapped = await wrapDek(dek, record, nextKeyId);
        const next = Object.freeze({ ...record, ...wrapped });
        validateRecord(next);
        return next;
      } finally {
        dek.fill(0);
      }
    },

    erase(record, erasedAt) {
      if (!record || typeof record !== "object" || Array.isArray(record) || (Object.getPrototypeOf(record) !== Object.prototype && Object.getPrototypeOf(record) !== null)) throw new TypeError("Encrypted payload record is invalid");
      for (const key of Reflect.ownKeys(record)) {
        const descriptor = Object.getOwnPropertyDescriptor(record, key);
        if (typeof key !== "string" || !FIELDS.includes(key) || !descriptor || !descriptor.enumerable || !Object.prototype.hasOwnProperty.call(descriptor, "value")) throw new TypeError("Encrypted payload record has an unexpected field");
      }
      const identity = validateIdentity(record);
      const createdAt = timestamp(record.createdAt, "Payload creation time");
      timestamp(erasedAt, "Payload erasure time");
      if (Date.parse(erasedAt) < Date.parse(createdAt)) throw new TypeError("Payload erasure time cannot precede creation");
      const existingErasure = record.erasedAt !== null && record.erasedAt !== undefined
        ? timestamp(record.erasedAt, "Payload erasure time")
        : null;
      const effectiveErasure = existingErasure ?? erasedAt;
      if (Date.parse(effectiveErasure) < Date.parse(createdAt)) throw new TypeError("Payload erasure time cannot precede creation");
      return Object.freeze({
        ...identity,
        ...record,
        nonceB64: "", ciphertextB64: "", authTagB64: "",
        wrappedDekNonceB64: "", wrappedDekCiphertextB64: "", wrappedDekAuthTagB64: "",
        erasedAt: effectiveErasure
      });
    }
  });
}
