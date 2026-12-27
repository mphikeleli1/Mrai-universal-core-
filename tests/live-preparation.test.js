import test from "node:test";
import assert from "node:assert/strict";
import { mkdtemp, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { spawnSync } from "node:child_process";
import { deriveMasterKeyMaps } from "../src/infrastructure/crypto/master-key-derivation.js";

function key(seed) {
  const bytes = Uint8Array.from({ length: 32 }, (_, i) => (seed + i) & 255);
  let binary = "";
  for (const byte of bytes) binary += String.fromCharCode(byte);
  return btoa(binary).replace(/=/g, "").replaceAll("+", "-").replaceAll("/", "_");
}

test("master-key rotation retains prior versioned keys and selects the newest version", () => {
  const first = deriveMasterKeyMaps({ v1: key(1) });
  const rotated = deriveMasterKeyMaps({ v1: key(1), v2: key(33) });
  assert.equal(rotated.sealKeys["seal-v1"], first.sealKeys["seal-v1"]);
  assert.equal(rotated.hmacKeys["hmac-v1"], first.hmacKeys["hmac-v1"]);
  assert.ok(rotated.sealKeys["seal-v2"]);
  assert.ok(rotated.hmacKeys["hmac-v2"]);
  assert.equal(rotated.activeSealKeyId, "seal-v2");
  assert.equal(rotated.activeHmacKeyId, "hmac-v2");
});

test("live Wrangler config is fixed to isolated names and defaults every execution flag off", async () => {
  const directory = await mkdtemp(join(tmpdir(), "mrai-live-config-"));
  const output = join(directory, "wrangler.json");
  try {
    const result = spawnSync(process.execPath, ["scripts/prepare-live-config.js"], {
      encoding: "utf8",
      env: {
        ...process.env,
        MRAI_LIVE_D1_DATABASE_ID: "11111111-2222-3333-4444-555555555555",
        MRAI_LIVE_D1_DATABASE_NAME: "mrai-live-test-db",
        MRAI_LIVE_WORKER_NAME: "mrai-live-test",
        MRAI_WRANGLER_CONFIG: output
      }
    });
    assert.equal(result.status, 0, result.stderr);
    const config = JSON.parse(await readFile(output, "utf8"));
    assert.equal(config.name, "mrai-live-test");
    assert.equal(config.d1_databases[0].database_name, "mrai-live-test-db");
    assert.equal(config.d1_databases[0].database_id, "11111111-2222-3333-4444-555555555555");
    assert.equal(config.vars.OUTBOUND_ENABLED, "off");
    assert.equal(config.vars.INTERPRETER_ENABLED, "off");
    assert.equal(config.vars.CORE_REPLIES, "off");
    assert.equal(config.vars.CHANNEL_TEST_ACK, "off");
    assert.ok(config.main.endsWith("/src/worker.js"));
    assert.ok(config.d1_databases[0].migrations_dir.endsWith("/migrations"));
  } finally {
    await rm(directory, { recursive: true, force: true });
  }
});

test("live config rejects unsafe combinations and unapproved resource names", () => {
  const base = {
    ...process.env,
    MRAI_LIVE_D1_DATABASE_ID: "11111111-2222-3333-4444-555555555555",
    MRAI_LIVE_D1_DATABASE_NAME: "mrai-live-test-db",
    MRAI_LIVE_WORKER_NAME: "mrai-live-test",
    MRAI_WRANGLER_CONFIG: join(tmpdir(), "unused-" + process.pid + ".json")
  };
  const invalidCore = spawnSync(process.execPath, ["scripts/prepare-live-config.js"], {
    encoding: "utf8", env: { ...base, CORE_REPLIES: "on", INTERPRETER_ENABLED: "off" }
  });
  assert.notEqual(invalidCore.status, 0);
  const invalidOutbound = spawnSync(process.execPath, ["scripts/prepare-live-config.js"], {
    encoding: "utf8", env: { ...base, OUTBOUND_ENABLED: "on" }
  });
  assert.notEqual(invalidOutbound.status, 0);
  const legacy = spawnSync(process.execPath, ["scripts/prepare-live-config.js"], {
    encoding: "utf8", env: { ...base, MRAI_LIVE_D1_DATABASE_NAME: ["mrai", "preview", "db"].join("-") }
  });
  assert.notEqual(legacy.status, 0);
});
