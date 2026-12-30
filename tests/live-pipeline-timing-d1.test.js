import test from "node:test";
import assert from "node:assert/strict";
import { readdir, readFile } from "node:fs/promises";
import { DatabaseSync } from "node:sqlite";
import {
  LIVE_PIPELINE_TIMING_JOBS_QUERY,
  LIVE_PIPELINE_TIMING_OUTBOUND_ATTEMPTS_QUERY,
  LIVE_PIPELINE_TIMING_DELIVERY_QUERY,
  LIVE_WORKPLACE_FAILURE_ATTEMPTS_QUERY
} from "../scripts/live-pipeline-timing-report.js";

test("all timing report SELECTs prepare and execute against the migrated schema", async () => {
  const db = new DatabaseSync(":memory:");
  try {
    const migrationDirectory = new URL("../migrations/", import.meta.url);
    const names = (await readdir(migrationDirectory))
      .filter(name => name.endsWith(".sql"))
      .sort();
    assert.ok(names.length > 0);
    for (const name of names) {
      db.exec(await readFile(new URL(name, migrationDirectory), "utf8"));
    }
    for (const sql of [
      LIVE_PIPELINE_TIMING_JOBS_QUERY,
      LIVE_PIPELINE_TIMING_OUTBOUND_ATTEMPTS_QUERY,
      LIVE_PIPELINE_TIMING_DELIVERY_QUERY,
      LIVE_WORKPLACE_FAILURE_ATTEMPTS_QUERY
    ]) {
      assert.doesNotThrow(() => db.prepare(sql).all());
    }
  } finally {
    db.close();
  }
});
