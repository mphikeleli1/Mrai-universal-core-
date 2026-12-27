import { writeFile } from "node:fs/promises";
import { deriveMasterKeyMaps } from "../src/infrastructure/crypto/master-key-derivation.js";

const outputPath = process.argv[2];
if (!outputPath) throw new TypeError("Output path is required");
const masterSecrets = {};
for (const [name, value] of Object.entries(process.env)) {
  const match = /^MRAI_MASTER_SECRET_(V[1-9][0-9]*)$/.exec(name);
  if (match && value) {
    process.stdout.write("::add-mask::" + value + "\n");
    masterSecrets[match[1].toLowerCase()] = value;
  }
}
const derived = deriveMasterKeyMaps(masterSecrets);
const payload = {
  MRAI_SEAL_KEYS: JSON.stringify(derived.sealKeys),
  MRAI_HMAC_KEYS: JSON.stringify(derived.hmacKeys),
  MRAI_ACTIVE_SEAL_KEY_ID: derived.activeSealKeyId,
  MRAI_ACTIVE_HMAC_KEY_ID: derived.activeHmacKeyId
};
for (const value of [...Object.values(derived.sealKeys), ...Object.values(derived.hmacKeys), payload.MRAI_SEAL_KEYS, payload.MRAI_HMAC_KEYS]) {
  process.stdout.write("::add-mask::" + value + "\n");
}
if (process.env.GITHUB_OUTPUT) {
  await import("node:fs/promises").then(({ appendFile }) => appendFile(process.env.GITHUB_OUTPUT,
    "active_seal_key_id=" + derived.activeSealKeyId + "\nactive_hmac_key_id=" + derived.activeHmacKeyId + "\n"));
}
await writeFile(outputPath, JSON.stringify(payload), { mode: 0o600, flag: "wx" });
process.stdout.write("Master-key validation: PASS. Derived values written to a private runner file.\n");
