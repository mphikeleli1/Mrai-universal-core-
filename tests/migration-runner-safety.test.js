import test from "node:test";
import assert from "node:assert/strict";
import { mkdtemp, mkdir, rm, writeFile, copyFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { spawn, spawnSync } from "node:child_process";
import { DatabaseSync } from "node:sqlite";

const sourceRunner = new URL("../scripts/apply-migrations.js", import.meta.url);

async function fixture(migrations) {
  const folder = await mkdtemp(join(tmpdir(), "mrai-safety-"));
  await mkdir(join(folder, "scripts"));
  await mkdir(join(folder, "migrations"));
  const runner = join(folder, "scripts", "apply-migrations.js");
  await copyFile(sourceRunner, runner);

  for (const [name, sql] of Object.entries(migrations)) {
    await writeFile(join(folder, "migrations", name), sql);
  }

  return { folder, runner, database: join(folder, "test.sqlite") };
}

test("runner accepts the repository migration filename convention and rejects invalid names", async () => {
  const valid = await fixture({
    "0001_rollback_test.sql": "CREATE TABLE valid_marker (id TEXT PRIMARY KEY);"
  });

  try {
    const accepted = run(valid.runner, valid.database);
    assert.equal(accepted.status, 0, accepted.stderr);
  } finally {
    await rm(valid.folder, { recursive: true, force: true });
  }

  const invalid = await fixture({
    "0001-Invalid-Name.sql": "CREATE TABLE invalid_marker (id TEXT PRIMARY KEY);"
  });

  try {
    const rejected = run(invalid.runner, invalid.database);
    assert.notEqual(rejected.status, 0);
    assert.match(rejected.stderr, /Invalid migration filename/);
  } finally {
    await rm(invalid.folder, { recursive: true, force: true });
  }
});

function run(runner, database) {
  return spawnSync(process.execPath, [
    "--experimental-sqlite", runner, database
  ], {
    encoding: "utf8",
    env: { ...process.env, APP_ENV: "test", NODE_ENV: "test" }
  });
}

function runAsync(runner, database) {
  return new Promise((resolve) => {
    const child = spawn(process.execPath, [
      "--experimental-sqlite", runner, database
    ], {
      env: { ...process.env, APP_ENV: "test", NODE_ENV: "test" }
    });

    let stdout = "";
    let stderr = "";
    child.stdout.on("data", data => stdout += data);
    child.stderr.on("data", data => stderr += data);
    child.on("close", status => resolve({ status, stdout, stderr }));
  });
}

test("failed migration rolls back schema changes and migration record", async () => {
  const f = await fixture({
    "0001_rollback_test.sql": `
      CREATE TABLE should_rollback (id TEXT PRIMARY KEY);
      INVALID SQL STATEMENT;
    `
  });

  try {
    const result = run(f.runner, f.database);
    assert.notEqual(result.status, 0);

    const db = new DatabaseSync(f.database);
    try {
      const table = db.prepare(
        "SELECT name FROM sqlite_master WHERE type='table' AND name='should_rollback'"
      ).get();
      assert.equal(table, undefined);

      const applied = db.prepare(
        "SELECT migration_name FROM mrai_schema_migrations"
      ).all();
      assert.deepEqual(applied, []);
    } finally {
      db.close();
    }
  } finally {
    await rm(f.folder, { recursive: true, force: true });
  }
});

test("runner detects existing foreign-key violations", async () => {
  const f = await fixture({
    "0001_fk_test.sql": "CREATE TABLE fixture_marker (id TEXT PRIMARY KEY);"
  });

  try {
    const db = new DatabaseSync(f.database);
    try {
      db.exec("PRAGMA foreign_keys = OFF");
      db.exec("CREATE TABLE parents (id TEXT PRIMARY KEY)");
      db.exec("CREATE TABLE children (parent_id TEXT REFERENCES parents(id))");
      db.prepare("INSERT INTO children (parent_id) VALUES (?)").run("missing-parent");
    } finally {
      db.close();
    }

    const result = run(f.runner, f.database);
    assert.notEqual(result.status, 0);
    assert.match(result.stderr, /Foreign-key integrity check failed/);
  } finally {
    await rm(f.folder, { recursive: true, force: true });
  }
});

test("concurrent migration attempts do not apply a migration twice", async () => {
  const f = await fixture({
    "0001_concurrent_test.sql": `
      CREATE TABLE concurrent_marker (id TEXT PRIMARY KEY);
    `
  });

  try {
    const results = await Promise.all([
      runAsync(f.runner, f.database),
      runAsync(f.runner, f.database)
    ]);

    assert.deepEqual(
      results.map(result => result.status),
      [0, 0],
      results.map(result => result.stderr).join("\n")
    );

    const db = new DatabaseSync(f.database);
    try {
      const rows = db.prepare(
        "SELECT migration_name FROM mrai_schema_migrations"
      ).all();
      assert.deepEqual(rows.map(row => row.migration_name), [
        "0001_concurrent_test.sql"
      ]);
    } finally {
      db.close();
    }
  } finally {
    await rm(f.folder, { recursive: true, force: true });
  }
});

test("runner rejects a previously applied migration whose file disappeared", async () => {
  const f = await fixture({
    "0001_first_test.sql": "CREATE TABLE first_marker (id TEXT PRIMARY KEY);"
  });

  try {
    const first = run(f.runner, f.database);
    assert.equal(first.status, 0, first.stderr);

    await writeFile(
      join(f.folder, "migrations", "0002_second_test.sql"),
      "CREATE TABLE second_marker (id TEXT PRIMARY KEY);"
    );

    await rm(join(f.folder, "migrations", "0001_first_test.sql"));

    const result = run(f.runner, f.database);
    assert.notEqual(result.status, 0);
    assert.match(result.stderr, /Applied migration file is missing/);
  } finally {
    await rm(f.folder, { recursive: true, force: true });
  }
});
