import test from "node:test";
import assert from "node:assert/strict";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { spawnSync } from "node:child_process";
import { DatabaseSync } from "node:sqlite";

const runner = new URL("../scripts/apply-migrations.js", import.meta.url);
test("local migration runner applies and records the clean foundation migration exactly once", async () => {
  const folder = await mkdtemp(join(tmpdir(), "mrai-migrations-"));
  const databasePath = join(folder, "test.sqlite");
  const run = () => spawnSync(process.execPath, ["--experimental-sqlite", runner.pathname, databasePath], {
    encoding: "utf8", env: { ...process.env, APP_ENV: "test", NODE_ENV: "test" }
  });
  try {
    const first = run();
    assert.equal(first.status, 0, first.stderr);
    assert.match(first.stdout, /Applied 0001_core_foundation.sql/);
    assert.match(first.stdout, /Applied 0002_channel_ingress.sql/);
    assert.match(first.stdout, /Applied 0003_interpretation.sql/);
    assert.match(first.stdout, /Applied 0004_intake.sql/);
    assert.match(first.stdout, /Applied 0005_usage_metering.sql/);
    assert.match(first.stdout, /Applied 0006_interpretation_runner_diagnostics.sql/);
    assert.match(first.stdout, /Applied 0007_interpretation_handling_reply_kinds.sql/);
    assert.match(first.stdout, /Applied 0008_interpretation_attempt_diagnostics.sql/);
    assert.match(first.stdout, /Applied 0009_user_profile.sql/);
    assert.match(first.stdout, /Applied 0010_erasure.sql/);
    assert.match(first.stdout, /Applied 0011_erasure_confirmations.sql/);
    assert.match(first.stdout, /Applied 0012_jobs_candidate_foundation.sql/);
    assert.match(first.stdout, /Applied 0013_jobs_inbound_route_binding.sql/);
    assert.match(first.stdout, /Applied 0014_jobs_cv_intake_and_retention.sql/);
    const second = run();
    assert.equal(second.status, 0, second.stderr);
    assert.doesNotMatch(second.stdout, /Applied/);
    const db = new DatabaseSync(databasePath);
    try {
      const rows = db.prepare("SELECT migration_name FROM mrai_schema_migrations ORDER BY migration_name").all();
      assert.deepEqual(rows.map(row => row.migration_name), ["0001_core_foundation.sql", "0002_channel_ingress.sql", "0003_interpretation.sql", "0004_intake.sql", "0005_usage_metering.sql", "0006_interpretation_runner_diagnostics.sql", "0007_interpretation_handling_reply_kinds.sql", "0008_interpretation_attempt_diagnostics.sql", "0009_user_profile.sql", "0010_erasure.sql", "0011_erasure_confirmations.sql", "0012_jobs_candidate_foundation.sql", "0013_jobs_inbound_route_binding.sql", "0014_jobs_cv_intake_and_retention.sql"]);
      assert.equal(db.prepare("SELECT COUNT(*) AS n FROM allowed_transitions").get().n, 45);
      assert.equal(db.prepare("PRAGMA foreign_key_check").all().length, 0);
    } finally { db.close(); }
  } finally { await rm(folder, { recursive: true, force: true }); }
});
test("local migration runner rejects checksum drift and production use", async () => {
  const folder = await mkdtemp(join(tmpdir(), "mrai-migrations-"));
  const databasePath = join(folder, "guard.sqlite");
  const run = appEnv => spawnSync(process.execPath, ["--experimental-sqlite", runner.pathname, databasePath], {
    encoding: "utf8", env: { ...process.env, APP_ENV: appEnv, NODE_ENV: appEnv }
  });
  try {
    const first = run("test"); assert.equal(first.status, 0, first.stderr);
    const db = new DatabaseSync(databasePath);
    try { db.prepare("UPDATE mrai_schema_migrations SET checksum_sha256=?").run("invalid-checksum"); }
    finally { db.close(); }
    const drift = run("test"); assert.notEqual(drift.status, 0);
    assert.match(drift.stderr, /Applied migration was modified/);
    const production = run("production"); assert.notEqual(production.status, 0);
    assert.match(production.stderr, /disabled in production/);
  } finally { await rm(folder, { recursive: true, force: true }); }
});
test("local migration runner also blocks production NODE_ENV", async () => {
  const result = spawnSync(process.execPath, ["--experimental-sqlite", runner.pathname], {
    encoding: "utf8", env: { ...process.env, APP_ENV: "development", NODE_ENV: "production" }
  });
  assert.notEqual(result.status, 0);
  assert.match(result.stderr, /disabled in production/);
});
