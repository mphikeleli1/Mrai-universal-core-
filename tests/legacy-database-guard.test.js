import test from "node:test";
import assert from "node:assert/strict";
import { mkdtemp, mkdir, readdir, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, relative } from "node:path";

// The legacy WhatsApp system's databases must never be referenced by this repository.
// The values are assembled from parts so this guard file does not contain them itself.
const NAME_RULES = [
  ["legacy production database name", new RegExp(["myai", "v25", "db"].join("[-_]"), "i")],
  ["legacy preview database name", new RegExp(["mrai", "preview", "db"].join("[-_]"), "i")]
];
const ID_RULES = [
  ["legacy production database id", ["2cdfc577", "13bd", "4997", "94ff", "84ebdfed07dc"].join("-")],
  ["legacy preview database id", ["3f27a16f", "9582", "4e93", "89f3", "c0c2ab3f5acc"].join("-")]
];
const SKIPPED_DIRECTORIES = new Set([".git", "node_modules", ".wrangler"]);

async function listFiles(root, directory = root) {
  const files = [];
  for (const entry of await readdir(directory, { withFileTypes: true })) {
    if (entry.isDirectory()) {
      if (!SKIPPED_DIRECTORIES.has(entry.name)) files.push(...await listFiles(root, join(directory, entry.name)));
    } else if (entry.isFile()) {
      files.push(join(directory, entry.name));
    }
  }
  return files;
}

export async function findLegacyDatabaseReferences(root) {
  const findings = [];
  for (const file of await listFiles(root)) {
    const text = (await readFile(file)).toString("latin1");
    const lowered = text.toLowerCase();
    for (const [label, pattern] of NAME_RULES) if (pattern.test(text)) findings.push(`${relative(root, file)}: ${label}`);
    for (const [label, id] of ID_RULES) if (lowered.includes(id)) findings.push(`${relative(root, file)}: ${label}`);
  }
  return findings.sort();
}

test("repository never references the legacy databases by name or id", async () => {
  const root = new URL("../", import.meta.url).pathname;
  assert.deepEqual(await findLegacyDatabaseReferences(root), []);
});

test("the guard detects names and ids, including inside nested folders", async () => {
  const root = await mkdtemp(join(tmpdir(), "mrai-guard-"));
  try {
    await mkdir(join(root, "nested"));
    await writeFile(join(root, "nested", "config.json"), `{"database_name":"${["myai", "v25", "db"].join("-")}"}`);
    await writeFile(join(root, "notes.txt"), `id ${["3f27a16f", "9582", "4e93", "89f3", "c0c2ab3f5acc"].join("-").toUpperCase()}`);
    await writeFile(join(root, "clean.txt"), "nothing to see here");
    assert.deepEqual(await findLegacyDatabaseReferences(root), [
      "nested/config.json: legacy production database name",
      "notes.txt: legacy preview database id"
    ]);
  } finally { await rm(root, { recursive: true, force: true }); }
});
