import test from "node:test";
import assert from "node:assert/strict";
import { DatabaseSync } from "node:sqlite";
import { readdir, readFile } from "node:fs/promises";
import { join } from "node:path";
import { LIVE_PIPELINE_D1_QUERIES } from "../scripts/report-live-pipeline-state.js";

test("live usage diagnostics execute against the complete migrated schema", async () => {
  const db = new DatabaseSync(":memory:");
  try {
    const directory = new URL("../migrations/", import.meta.url);
    const names = (await readdir(directory)).filter(name => name.endsWith(".sql")).sort();
    for (const name of names) db.exec(await readFile(join(directory.pathname, name), "utf8"));

    const usageQueries = LIVE_PIPELINE_D1_QUERIES.filter(query => [
      "platform_cost_windows",
      "usage_periods",
      "usage_configuration_counts",
      "usage_cost_reconciliations",
      "usage_ledger"
    ].includes(query.name));
    assert.deepEqual(usageQueries.map(query => query.name), [
      "platform_cost_windows",
      "usage_periods",
      "usage_configuration_counts",
      "usage_cost_reconciliations",
      "usage_ledger"
    ]);

    for (const query of usageQueries) {
      assert.match(query.sql, /^SELECT /);
      assert.doesNotMatch(query.sql, /\\b(INSERT|UPDATE|DELETE|REPLACE|DROP|ALTER|CREATE)\\b/i);
      const rows = db.prepare(query.sql).all();
      for (const row of rows) {
        assert.equal(typeof row.metric, "string");
        assert.equal(typeof row.status, "string");
        assert.ok(Number.isSafeInteger(Number(row.count)));
        assert.ok(Number(row.count) >= 0);
      }
    }

    const windows = db.prepare(usageQueries[0].sql).all();
    assert.deepEqual(windows.map(row => row.status).sort(), ["day", "month"]);
    assert.ok(windows.every(row =>
      Number.isSafeInteger(Number(row.actual_cost_micro_zar)) &&
      Number.isSafeInteger(Number(row.reserved_cost_micro_zar))
    ));

    const periods = db.prepare(usageQueries[1].sql).all();
    assert.equal(periods.length, 1);
    assert.equal(Number(periods[0].included_milli), 0);
    assert.equal(Number(periods[0].used_milli), 0);
    assert.equal(Number(periods[0].reserved_milli), 0);

    const configCounts = db.prepare(usageQueries[2].sql).all();
    assert.deepEqual(configCounts.map(row => row.metric).sort(), [
      "operation_weights", "usage_policies", "usage_policy_versions"
    ]);
  } finally {
    db.close();
  }
});
