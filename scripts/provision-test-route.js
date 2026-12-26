import { randomUUID, webcrypto } from "node:crypto";
import { createEnvKeyProvider } from "../src/infrastructure/crypto/env-key-provider.js";
import { createAesGcmSealer } from "../src/infrastructure/crypto/aes-gcm-sealer.js";
import { createHmacHasher } from "../src/infrastructure/crypto/hmac-hasher.js";

function sql(value) {
  return "'" + String(value).replace(/'/g, "''") + "'";
}

const env = process.env;
const userId = env.MRAI_TEST_USER_ID || "wa-" + randomUUID();
const chatId = env.MRAI_TEST_CHAT_ID;
if (typeof chatId !== "string" || !/^\d{8,15}@c\.us$/.test(chatId)) {
  throw new TypeError("MRAI_TEST_CHAT_ID must be a WhatsApp individual chat ID");
}
const hmacKeyId = env.MRAI_ACTIVE_HMAC_KEY_ID;
const sealKeyId = env.MRAI_ACTIVE_SEAL_KEY_ID;
if (typeof hmacKeyId !== "string" || typeof sealKeyId !== "string") {
  throw new TypeError("Active HMAC and seal key IDs are required");
}

const keyProvider = createEnvKeyProvider(env);
const hmac = createHmacHasher({ keyProvider, cryptoImpl: webcrypto });
const sealer = createAesGcmSealer({ keyProvider, cryptoImpl: webcrypto });
const now = new Date().toISOString();
const routeId = randomUUID();
const payloadId = randomUUID();
const lookupHash = await hmac.digest(hmacKeyId, chatId.replace(/@c\.us$/, ""));
const sealedAddress = await sealer.seal({
  ownerUserId: userId,
  payloadId,
  purpose: "whatsapp-route-address",
  plaintext: JSON.stringify({ v: 1, chatId }),
  keyId: sealKeyId
});

const statements = [
  `INSERT INTO identities (user_id, lookup_hash, lookup_key_id, status, created_at, updated_at, version) VALUES (${sql(userId)}, ${sql(lookupHash)}, ${sql(hmacKeyId)}, 'active', ${sql(now)}, ${sql(now)}, 1);`,
  `INSERT INTO protected_payloads (payload_id, owner_user_id, purpose, key_id, algorithm, nonce_b64, ciphertext_b64, auth_tag_b64, created_at, expires_at) VALUES (${sql(payloadId)}, ${sql(userId)}, 'whatsapp-route-address', ${sql(sealedAddress.keyId)}, 'AES-256-GCM', ${sql(sealedAddress.nonceB64)}, ${sql(sealedAddress.ciphertextB64)}, ${sql(sealedAddress.authTagB64)}, ${sql(now)}, NULL);`,
  `INSERT INTO channel_routes (route_id, owner_user_id, channel, address_payload_id, lookup_hash, lookup_key_id, status, created_at, updated_at) VALUES (${sql(routeId)}, ${sql(userId)}, 'whatsapp', ${sql(payloadId)}, ${sql(lookupHash)}, ${sql(hmacKeyId)}, 'active', ${sql(now)}, ${sql(now)});`
];
process.stdout.write("-- Local test-route provisioning SQL. Contains hashes and ciphertext only.\n");
process.stdout.write("BEGIN;\n" + statements.join("\n") + "\nCOMMIT;\n");
