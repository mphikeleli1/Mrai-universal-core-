import test from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { classifyMasterSecret, validateMasterSecret } from "../src/infrastructure/crypto/master-key-derivation.js";

const validSecret = "aB3cD7eF2gH9jK4mN6pQ8rS1tU5vW0xY3zA7bC2dE9fG4hJ6kL8";
const repeatedBlock = "Ab1Cd2Ef3Gh4Ij5K";
const repeatedSecret = repeatedBlock.repeat(3);
const lowDiversitySecret = "Aa1Bb2Cc3Dd4Ee5".repeat(4);

test("master secret shape accepts a valid value", () => {
  assert.equal(classifyMasterSecret(validSecret), "PASS");
  assert.doesNotThrow(() => validateMasterSecret(validSecret));
});

test("master secret shape reports TOO_SHORT", () => {
  assert.equal(classifyMasterSecret("abc123"), "TOO_SHORT");
});

test("master secret shape reports CONTAINS_WHITESPACE", () => {
  assert.equal(classifyMasterSecret(validSecret + "\n"), "CONTAINS_WHITESPACE");
  assert.equal(classifyMasterSecret(" " + validSecret), "CONTAINS_WHITESPACE");
});

test("master secret shape reports CONTAINS_DISALLOWED_CHARACTER", () => {
  assert.equal(classifyMasterSecret(validSecret + "!"), "CONTAINS_DISALLOWED_CHARACTER");
});

test("master secret shape reports LOW_DIVERSITY", () => {
  assert.equal(classifyMasterSecret(lowDiversitySecret), "LOW_DIVERSITY");
});

test("master secret shape reports REPEATED_PATTERN", () => {
  assert.equal(classifyMasterSecret(repeatedSecret), "REPEATED_PATTERN");
});

test("required-secret diagnostic reports categories without echoing secret input", () => {
  const input = validSecret + "\n";
  const result = spawnSync(
    process.execPath,
    ["scripts/check-required-secrets.js", "MRAI_MASTER_SECRET_V1"],
    {
      cwd: new URL("..", import.meta.url),
      encoding: "utf8",
      env: { PATH: process.env.PATH, MRAI_MASTER_SECRET_V1: input }
    }
  );
  assert.equal(result.status, 1);
  assert.match(result.stdout, /MRAI_MASTER_SECRET_V1: CONTAINS_WHITESPACE/);
  assert.equal((result.stdout + result.stderr).includes(validSecret), false);
  assert.doesNotMatch(result.stdout + result.stderr, /length|position|characters received/i);
});

test("optional V2 and V3 master secrets are checked when present", () => {
  const invalidV3 = validSecret + "!";
  const result = spawnSync(
    process.execPath,
    ["scripts/check-required-secrets.js", "MRAI_MASTER_SECRET_V1"],
    {
      cwd: new URL("..", import.meta.url),
      encoding: "utf8",
      env: {
        PATH: process.env.PATH,
        MRAI_MASTER_SECRET_V1: validSecret,
        MRAI_MASTER_SECRET_V2: validSecret,
        MRAI_MASTER_SECRET_V3: invalidV3
      }
    }
  );
  assert.equal(result.status, 1);
  assert.match(result.stdout, /MRAI_MASTER_SECRET_V1: PASS/);
  assert.match(result.stdout, /MRAI_MASTER_SECRET_V2: PASS/);
  assert.match(result.stdout, /MRAI_MASTER_SECRET_V3: CONTAINS_DISALLOWED_CHARACTER/);
  assert.equal((result.stdout + result.stderr).includes(invalidV3), false);
});
