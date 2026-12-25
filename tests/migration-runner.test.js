import test from "node:test";
import assert from "node:assert/strict";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { spawnSync } from "node:child_process";
import { DatabaseSync } from "node:sqlite";

const runner = new URL("../scripts/apply-migrations.js", import.meta.url);

test("local migration runner records versions and safely reruns", async () => {
  const folder = await mkdtemp(join(tmpdir(), "mrai-migrations-"));
  const databasePath = join(folder, "test.sqlite");
  const run = () => spawnSync(process.execPath, ["--experimental-sqlite", runner.pathname, databasePath], {
    encoding: "utf8",
    env: { ...process.env, APP_ENV: "test" }
  });

  try {
    const first = run();
    assert.equal(first.status, 0, first.stderr);
    assert.match(first.stdout, /Applied 0001_core_foundation.sql/);

    const second = run();
    assert.equal(second.status, 0, second.stderr);
    assert.doesNotMatch(second.stdout, /Applied/);

    const db = new DatabaseSync(databasePath);
    try {
      const rows = db.prepare("SELECT migration_name FROM mrai_schema_migrations").all();
      assert.deepEqual(rows.map((row) => row.migration_name), ["0001_core_foundation.sql"]);
    } finally {
      db.close();
    }
  } finally {
    await rm(folder, { recursive: true, force: true });
  }
});
