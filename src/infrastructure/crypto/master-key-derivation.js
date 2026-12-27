import { hkdfSync } from "node:crypto";

const SALT = Buffer.from("mrai-master-key-derivation-v1", "utf8");
const VERSION_PATTERN = /^v[1-9][0-9]*$/;
const KEY_ID_PATTERN = /^[a-z0-9][a-z0-9-]{2,31}$/;

export function classifyMasterSecret(value) {
  if (typeof value !== "string") return "TOO_SHORT";
  if (/\s/.test(value)) return "CONTAINS_WHITESPACE";
  if (value.length < 43) return "TOO_SHORT";
  if (!/^[A-Za-z0-9_-]+$/.test(value)) return "CONTAINS_DISALLOWED_CHARACTER";
  if (new Set(value).size < 16) return "LOW_DIVERSITY";
  for (let period = 1; period <= 16; period++) {
    const pattern = value.slice(0, period);
    if (pattern.repeat(Math.ceil(value.length / period)).slice(0, value.length) === value) {
      return "REPEATED_PATTERN";
    }
  }
  return "PASS";
}

export function validateMasterSecret(value) {
  const status = classifyMasterSecret(value);
  if (status === "LOW_DIVERSITY") {
    throw new TypeError("Master secret does not meet the minimum diversity check");
  }
  if (status === "REPEATED_PATTERN") {
    throw new TypeError("Master secret must not be a repeated pattern");
  }
  if (status !== "PASS") {
    throw new TypeError("Master secret must be at least 43 base64url characters");
  }
  return Buffer.from(value, "utf8");
}

export function deriveMasterKeyMaps(masterSecrets) {
  if (!masterSecrets || typeof masterSecrets !== "object" || Array.isArray(masterSecrets)) {
    throw new TypeError("Master secret versions are required");
  }
  const seal = {};
  const hmac = {};
  const entries = Object.entries(masterSecrets).sort(([a], [b]) => Number(a.slice(1)) - Number(b.slice(1)));
  if (!entries.length) throw new TypeError("At least one master secret version is required");
  for (const [version, value] of entries) {
    if (!VERSION_PATTERN.test(version)) throw new TypeError("Invalid master secret version");
    const decoded = validateMasterSecret(value);
    const sealId = "seal-" + version;
    const hmacId = "hmac-" + version;
    if (!KEY_ID_PATTERN.test(sealId) || !KEY_ID_PATTERN.test(hmacId)) throw new TypeError("Invalid derived key ID");
    seal[sealId] = Buffer.from(hkdfSync("sha256", decoded, SALT, Buffer.from("seal:" + sealId, "utf8"), 32)).toString("base64url");
    hmac[hmacId] = Buffer.from(hkdfSync("sha256", decoded, SALT, Buffer.from("hmac:" + hmacId, "utf8"), 32)).toString("base64url");
    decoded.fill(0);
  }
  const activeVersion = entries.at(-1)[0];
  return Object.freeze({
    sealKeys: Object.freeze(seal),
    hmacKeys: Object.freeze(hmac),
    activeSealKeyId: "seal-" + activeVersion,
    activeHmacKeyId: "hmac-" + activeVersion
  });
}
