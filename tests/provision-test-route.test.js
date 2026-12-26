import test from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";

function key(seed) {
  const bytes = Uint8Array.from({ length: 32 }, (_, i) => (seed + i) & 255);
  let binary = "";
  for (const byte of bytes) binary += String.fromCharCode(byte);
  return btoa(binary).replace(/=/g, "").replace(/\+/g, "-").replace(/\//g, "_");
}

test("test-route provisioner emits identity, sealed address and route without plaintext or assurance grant", () => {
  const chatId = "27820001111@c.us";
  const result = spawnSync(process.execPath, ["scripts/provision-test-route.js"], {
    encoding: "utf8",
    env: {
      ...process.env,
      MRAI_TEST_USER_ID: "test-user",
      MRAI_TEST_CHAT_ID: chatId,
      MRAI_HMAC_KEYS: JSON.stringify({ "hmac-test": key(1) }),
      MRAI_SEAL_KEYS: JSON.stringify({ "seal-test": key(2) }),
      MRAI_ACTIVE_HMAC_KEY_ID: "hmac-test",
      MRAI_ACTIVE_SEAL_KEY_ID: "seal-test"
    }
  });
  assert.equal(result.status, 0, result.stderr);
  assert.match(result.stdout, /INSERT INTO identities/);
  assert.match(result.stdout, /INSERT INTO protected_payloads/);
  assert.match(result.stdout, /whatsapp-route-address/);
  assert.match(result.stdout, /INSERT INTO channel_routes/);
  assert.doesNotMatch(result.stdout, /assurance_grants/);
  assert.doesNotMatch(result.stdout, /27820001111/);
  assert.doesNotMatch(result.stdout, /webhook-secret|api-secret/);
});

test("test-route provisioner rejects invalid chat IDs", () => {
  const result = spawnSync(process.execPath, ["scripts/provision-test-route.js"], {
    encoding: "utf8",
    env: { ...process.env, MRAI_TEST_CHAT_ID: "123@g.us" }
  });
  assert.notEqual(result.status, 0);
});
