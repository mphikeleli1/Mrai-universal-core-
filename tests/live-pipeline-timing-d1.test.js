import test from "node:test";
import assert from "node:assert/strict";
import { readdir, readFile } from "node:fs/promises";
import { DatabaseSync } from "node:sqlite";
import {
  LIVE_PIPELINE_TIMING_JOBS_QUERY,
  LIVE_PIPELINE_TIMING_OUTBOUND_ATTEMPTS_QUERY,
  LIVE_PIPELINE_TIMING_DELIVERY_QUERY,
  LIVE_LATEST_FAILED_JOB_ATTEMPTS_QUERY
} from "../scripts/live-pipeline-timing-report.js";
import { buildTimingCohortParams } from "../scripts/report-live-pipeline-state.js";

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
      LIVE_LATEST_FAILED_JOB_ATTEMPTS_QUERY
    ]) {
      assert.doesNotThrow(() => db.prepare(sql).all());
    }
  } finally {
    db.close();
  }
});

test("one-job cohort executes both dependent SELECTs with five real D1 bindings", async () => {
  const db = new DatabaseSync(":memory:");
  try {
    const migrationDirectory = new URL("../migrations/", import.meta.url);
    const names = (await readdir(migrationDirectory))
      .filter(name => name.endsWith(".sql"))
      .sort();
    for (const name of names) db.exec(await readFile(new URL(name, migrationDirectory), "utf8"));
    const params = buildTimingCohortParams([{job_id:"d1-bound-job"}]);
    assert.equal(params.length, 5);
    assert.deepEqual(params, ["d1-bound-job","__no_matching_job__","__no_matching_job__","__no_matching_job__","__no_matching_job__"]);
    assert.deepEqual(db.prepare(LIVE_PIPELINE_TIMING_OUTBOUND_ATTEMPTS_QUERY).all(...params), []);
    assert.deepEqual(db.prepare(LIVE_PIPELINE_TIMING_DELIVERY_QUERY).all(...params), []);
  } finally {
    db.close();
  }
});
