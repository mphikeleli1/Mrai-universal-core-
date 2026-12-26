import test from "node:test";
import assert from "node:assert/strict";
import { readFile, readdir } from "node:fs/promises";

test("repository has no destination-specific engine directories", async () => {
  const entries = await readdir(new URL("../src/", import.meta.url), { withFileTypes: true });
  const names = entries.filter((entry) => entry.isDirectory()).map((entry) => entry.name);
  assert.deepEqual(names.sort(), ["config", "core", "infrastructure"]);
});

test("architecture constitution requires one universal Core and AI gate", async () => {
  const doc = await readFile(new URL("../docs/ARCHITECTURE.md", import.meta.url), "utf8");
  assert.match(doc, /one universal Core engine/i);
  assert.match(doc, /one AI interpretation gate/i);
  assert.match(doc, /fail closed/i);
});
