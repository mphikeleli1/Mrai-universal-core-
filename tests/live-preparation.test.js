import test from "node:test";
import assert from "node:assert/strict";
import { mkdtemp, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { spawnSync } from "node:child_process";
import { deriveMasterKeyMaps, validateMasterSecret } from "../src/infrastructure/crypto/master-key-derivation.js";
import { assertDedicatedAccountResources, guardLiveAccount } from "../scripts/guard-live-account.js";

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
    assert.equal(config.vars.AI_PRIMARY_MODEL, "@cf/zai-org/glm-4.7-flash");
    assert.equal(config.vars.AI_FALLBACK_MODEL, "@cf/zai-org/glm-4.7-flash");
    assert.equal(config.workers_dev, false);
    assert.equal(config.preview_urls, false);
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
  const outboundFirst = spawnSync(process.execPath, ["scripts/prepare-live-config.js"], {
    encoding: "utf8", env: { ...base, OUTBOUND_ENABLED: "on", MRAI_WRANGLER_CONFIG: join(tmpdir(), "outbound-" + process.pid + ".json") }
  });
  assert.equal(outboundFirst.status, 0, outboundFirst.stderr);
  const legacy = spawnSync(process.execPath, ["scripts/prepare-live-config.js"], {
    encoding: "utf8", env: { ...base, MRAI_LIVE_D1_DATABASE_NAME: ["mrai", "preview", "db"].join("-") }
  });
  assert.notEqual(legacy.status, 0);
});

test("master secret accepts password-manager base64url characters without canonical base64 decoding", () => {
  const canonical = key(9);
  const replacement = canonical.endsWith("A") ? "B" : "A";
  const passwordManagerValue = canonical.slice(0, -1) + replacement;
  assert.equal(passwordManagerValue.length, 43);
  assert.doesNotThrow(() => validateMasterSecret(passwordManagerValue));
  assert.throws(() => validateMasterSecret("A".repeat(50)));
});

test("dedicated account tripwire accepts only the single approved Worker and D1", () => {
  assert.equal(assertDedicatedAccountResources({
    databases: [{ name: "mrai-live-test-db" }],
    workers: [{ id: "mrai-live-test" }]
  }), true);
  assert.equal(assertDedicatedAccountResources({
    databases: [], workers: [{ id: "mrai-live-test" }], allowMissingDatabase: true
  }), true);
  assert.throws(() => assertDedicatedAccountResources({
    databases: [], workers: [{ id: "mrai-live-test" }]
  }), /unexpected D1/);
  assert.throws(() => assertDedicatedAccountResources({
    databases: [{ name: "mrai-live-test-db" }, { name: ["myai", "v25", "db"].join("_") }],
    workers: [{ id: "mrai-live-test" }]
  }), /unexpected D1/);
  assert.throws(() => assertDedicatedAccountResources({
    databases: [{ name: "mrai-live-test-db" }],
    workers: [{ id: "mrai-live-test" }, { id: "old-worker" }]
  }), /unexpected Worker/);
});

test("dedicated account tripwire queries both Cloudflare resource inventories", async () => {
  const requested = [];
  const fetchImpl = async url => {
    requested.push(new URL(url).pathname);
    const isDatabase = new URL(url).pathname.endsWith("/d1/database");
    return new Response(JSON.stringify({
      success: true,
      result: isDatabase ? [{ name: "mrai-live-test-db" }] : [{ id: "mrai-live-test" }],
      result_info: { total_pages: 1 }
    }), { status: 200, headers: { "content-type": "application/json" } });
  };
  await guardLiveAccount({
    accountId: "a".repeat(32),
    token: "t".repeat(32),
    fetchImpl
  });
  assert.equal(requested.length, 2);
  assert.ok(requested.some(path => path.endsWith("/d1/database")));
  assert.ok(requested.some(path => path.endsWith("/workers/scripts")));
});

test("live config enables public workers.dev only when explicitly requested", async () => {
  const directory = await mkdtemp(join(tmpdir(), "mrai-live-public-"));
  const output = join(directory, "wrangler.json");
  try {
    const result = spawnSync(process.execPath, ["scripts/prepare-live-config.js"], {
      encoding: "utf8",
      env: {
        ...process.env,
        MRAI_LIVE_D1_DATABASE_ID: "11111111-2222-3333-4444-555555555555",
        MRAI_LIVE_D1_DATABASE_NAME: "mrai-live-test-db",
        MRAI_LIVE_WORKER_NAME: "mrai-live-test",
        MRAI_WRANGLER_CONFIG: output,
        PUBLIC_ENDPOINT: "on"
      }
    });
    assert.equal(result.status, 0, result.stderr);
    const config = JSON.parse(await readFile(output, "utf8"));
    assert.equal(config.workers_dev, true);
    assert.equal(config.preview_urls, false);
  } finally {
    await rm(directory, { recursive: true, force: true });
  }
});

test("Green API config accepts documented HTTPS hosts and rejects unsafe URLs", () => {
  const base = {
    ...process.env,
    GREEN_API_INSTANCE_ID: "1234567890",
    GREEN_API_API_TOKEN: "a".repeat(32),
    GREEN_API_WEBHOOK_TOKEN: "b".repeat(32)
  };
  const valid = spawnSync(process.execPath, ["scripts/validate-green-api-config.js"], {
    encoding: "utf8", env: { ...base, GREEN_API_BASE_URL: "https://1234.api.green-api.com/" }
  });
  assert.equal(valid.status, 0, valid.stderr);
  const universal = spawnSync(process.execPath, ["scripts/validate-green-api-config.js"], {
    encoding: "utf8", env: { ...base, GREEN_API_BASE_URL: "https://api.greenapi.com/" }
  });
  assert.equal(universal.status, 0, universal.stderr);
  const alternateUniversal = spawnSync(process.execPath, ["scripts/validate-green-api-config.js"], {
    encoding: "utf8", env: { ...base, GREEN_API_BASE_URL: "https://api.green-api.com/" }
  });
  assert.equal(alternateUniversal.status, 0, alternateUniversal.stderr);
  for (const unsafe of [
    "http://1234.api.green-api.com/",
    "https://user:pass@1234.api.green-api.com/",
    "https://evil.example/"
  ]) {
    const invalid = spawnSync(process.execPath, ["scripts/validate-green-api-config.js"], {
      encoding: "utf8", env: { ...base, GREEN_API_BASE_URL: unsafe }
    });
    assert.notEqual(invalid.status, 0, unsafe);
  }
});


test("emergency stop cannot reach deploy when exact D1 lookup fails", async () => {
  const workflow = await readFile(new URL("../.github/workflows/live-emergency-stop.yml", import.meta.url), "utf8");
  const lookup = workflow.indexOf("node scripts/resolve-live-database.js");
  const deploy = workflow.indexOf("npx wrangler deploy --config");
  assert.ok(lookup >= 0, "emergency stop must resolve the approved D1 database");
  assert.ok(deploy > lookup, "deployment must be strictly after database resolution");
  const failedLookup = spawnSync(process.execPath, ["scripts/resolve-live-database.js"], {
    encoding: "utf8",
    env: { ...process.env, MRAI_LIVE_D1_DATABASE_NAME: "mrai-live-test-db", CLOUDFLARE_API_TOKEN: "", CLOUDFLARE_ACCOUNT_ID: "" }
  });
  assert.notEqual(failedLookup.status, 0, "an unavailable D1 lookup must fail");
  const lookupStep = workflow.slice(workflow.lastIndexOf("      - name:", lookup), deploy);
  const deployStepStart = workflow.lastIndexOf("      - name:", deploy);
  const deployStep = workflow.slice(deployStepStart, deploy);
  assert.doesNotMatch(deployStep, /if: always|if: failure/);
  assert.match(lookupStep, /set -euo pipefail/);
  assert.match(lookupStep, /output="\$\(node scripts\/resolve-live-database\.js\)"/);
  assert.doesNotMatch(lookupStep, /\|\|/);
  assert.doesNotMatch(workflow, /--var|fallback|wrangler deploy.*database_id/);
  assert.match(workflow, /OUTBOUND_ENABLED: "off"/);
  assert.match(workflow, /PUBLIC_ENDPOINT: "off"/);
  assert.match(workflow, /INTERPRETER_ENABLED: "off"/);
  assert.match(workflow, /CORE_REPLIES: "off"/);
  assert.match(workflow, /CHANNEL_TEST_ACK: "off"/);
});
