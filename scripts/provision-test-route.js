import { randomUUID, webcrypto } from "node:crypto";
import { writeFile } from "node:fs/promises";
import { deriveMasterKeyMaps } from "../src/infrastructure/crypto/master-key-derivation.js";
import { createEnvKeyProvider } from "../src/infrastructure/crypto/env-key-provider.js";
import { createAesGcmSealer } from "../src/infrastructure/crypto/aes-gcm-sealer.js";
import { createHmacHasher } from "../src/infrastructure/crypto/hmac-hasher.js";

function sql(value) {
  return "'" + String(value).replace(/'/g, "''") + "'";
}

const env = process.env;
const masterSecrets = {};
for (const [name, value] of Object.entries(env)) {
  const match = /^MRAI_MASTER_SECRET_(V[1-9][0-9]*)$/.exec(name);
  if (match && value) masterSecrets[match[1].toLowerCase()] = value;
}
const derived = deriveMasterKeyMaps(masterSecrets);
const keyEnv = {
  MRAI_SEAL_KEYS: JSON.stringify(derived.sealKeys),
  MRAI_HMAC_KEYS: JSON.stringify(derived.hmacKeys),
  MRAI_ACTIVE_SEAL_KEY_ID: derived.activeSealKeyId,
  MRAI_ACTIVE_HMAC_KEY_ID: derived.activeHmacKeyId
};
const chatIds = [1, 2, 3].map(index => env["MRAI_TEST_CHAT_ID_" + index]).filter(Boolean);
if (chatIds.length < 1 || chatIds.length > 3) throw new TypeError("One to three authorised test routes are required");
for (const chatId of chatIds) {
  if (!/^\d{8,15}@c\.us$/.test(chatId)) throw new TypeError("An authorised test route is invalid");
}

const keyProvider = createEnvKeyProvider(keyEnv);
const hmac = createHmacHasher({ keyProvider, cryptoImpl: webcrypto });
const sealer = createAesGcmSealer({ keyProvider, cryptoImpl: webcrypto });
const now = new Date().toISOString();
const statements = [];
for (const chatId of chatIds) {
  const userId = "wa-" + randomUUID();
  const routeId = randomUUID();
  const payloadId = randomUUID();
  const lookupHash = await hmac.digest(derived.activeHmacKeyId, chatId.replace(/@c\.us$/, ""));
  const sealedAddress = await sealer.seal({
    ownerUserId: userId,
    payloadId,
    purpose: "whatsapp-route-address",
    plaintext: JSON.stringify({ v: 1, chatId }),
    keyId: derived.activeSealKeyId
  });
  statements.push(
    `INSERT INTO identities (user_id, lookup_hash, lookup_key_id, status, created_at, updated_at, version) SELECT ${sql(userId)}, ${sql(lookupHash)}, ${sql(derived.activeHmacKeyId)}, 'active', ${sql(now)}, ${sql(now)}, 1 WHERE (SELECT COUNT(*) FROM channel_routes WHERE status='active') < 3;`,
    `INSERT INTO protected_payloads (payload_id, owner_user_id, purpose, key_id, algorithm, nonce_b64, ciphertext_b64, auth_tag_b64, created_at, expires_at) SELECT ${sql(payloadId)}, ${sql(userId)}, 'whatsapp-route-address', ${sql(sealedAddress.keyId)}, 'AES-256-GCM', ${sql(sealedAddress.nonceB64)}, ${sql(sealedAddress.ciphertextB64)}, ${sql(sealedAddress.authTagB64)}, ${sql(now)}, NULL WHERE EXISTS (SELECT 1 FROM identities WHERE user_id=${sql(userId)});`,
    `INSERT INTO channel_routes (route_id, owner_user_id, channel, address_payload_id, lookup_hash, lookup_key_id, status, created_at, updated_at) SELECT ${sql(routeId)}, ${sql(userId)}, 'whatsapp', ${sql(payloadId)}, ${sql(lookupHash)}, ${sql(derived.activeHmacKeyId)}, 'active', ${sql(now)}, ${sql(now)} WHERE EXISTS (SELECT 1 FROM protected_payloads WHERE payload_id=${sql(payloadId)}) AND (SELECT COUNT(*) FROM channel_routes WHERE status='active') < 3;`
  );
}
if (env.MRAI_ROUTE_DRY_RUN === "true") {
  process.stdout.write("DRY RUN ONLY: " + chatIds.length + " proposed route(s); active-route hard cap: 3; tables: identities, protected_payloads, channel_routes. No SQL, hashes, ciphertext or chat IDs emitted.\n");
} else {
  const output = statements.join("\n") + "\n";
  if (env.MRAI_TEST_ROUTE_SQL_OUTPUT) {
    await writeFile(env.MRAI_TEST_ROUTE_SQL_OUTPUT, output, { mode: 0o600, flag: "wx" });
    process.stdout.write("Prepared " + statements.length + " route statements for direct D1 application.\n");
  } else {
    process.stdout.write(output);
  }
}
