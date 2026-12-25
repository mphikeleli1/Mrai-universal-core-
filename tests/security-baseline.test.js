import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";

test("local secrets, databases, and runtime files are ignored", async () => {
  const ignore = await readFile(new URL("../.gitignore", import.meta.url), "utf8");
  for (const pattern of [".env", ".env.*", "!.env.example", ".dev.vars", ".local/"]) {
    assert.ok(ignore.split(/\r?\n/).includes(pattern), `missing ignore rule: ${pattern}`);
  }
});

test("security baseline requires upload scanning and fail-closed behavior", async () => {
  const policy = await readFile(new URL("../docs/SECURITY_BASELINE.md", import.meta.url), "utf8");
  assert.match(policy, /malware scanning succeeds/i);
  assert.match(policy, /fail closed/i);
  assert.match(policy, /not document authenticity verification/i);
});
