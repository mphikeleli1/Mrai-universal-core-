import test from "node:test";
import assert from "node:assert/strict";
import { DatabaseSync } from "node:sqlite";
import { readdir, readFile } from "node:fs/promises";
import { join } from "node:path";
import { LIVE_PIPELINE_D1_QUERIES, formatUsageDiagnosticRow } from "../scripts/report-live-pipeline-state.js";

test("platform cost report matches the gate's full ISO UTC window stamps and prints exact costs", async () => {
  const db = new DatabaseSync(":memory:");
  try {
    const directory = new URL("../migrations/", import.meta.url);
    const names = (await readdir(directory)).filter(name => name.endsWith(".sql")).sort();
    for (const name of names) db.exec(await readFile(join(directory.pathname, name), "utf8"));

    const insert = db.prepare("INSERT INTO platform_cost_windows(kind,window_start,actual_cost_micro_zar,reserved_cost_micro_zar) VALUES(?,?,?,?)");
    const windows = [
      ["day", "strftime('%Y-%m-%dT00:00:00.000Z','now')", 1234567, 2345678],
      ["month", "strftime('%Y-%m-01T00:00:00.000Z','now')", 3456789, 4567890]
    ];
    for (const [kind, expression, actual, reserved] of windows) {
      const stamp = db.prepare("SELECT " + expression + " AS value").get().value;
      insert.run(kind, stamp, actual, reserved);
    }

    const query = LIVE_PIPELINE_D1_QUERIES.find(item => item.name === "platform_cost_windows");
    const rows = db.prepare(query.sql).all();
    assert.equal(rows.length, 2);
    const byKind = new Map(rows.map(row => [row.status, row]));
    for (const [kind, , actual, reserved] of windows) {
      const row = byKind.get(kind);
      assert.equal(Number(row.actual_cost_micro_zar), actual);
      assert.equal(Number(row.reserved_cost_micro_zar), reserved);
      const printed = formatUsageDiagnosticRow(query.name, row);
      assert.ok(printed.includes("actual_cost_micro_zar=" + actual), printed);
      assert.ok(printed.includes("reserved_cost_micro_zar=" + reserved), printed);
      assert.ok(actual > 0 && reserved > 0);
    }
  } finally {
    db.close();
  }
});

test("live usage diagnostics execute against the complete migrated schema", async () => {
  const db = new DatabaseSync(":memory:");
  try {
    const directory = new URL("../migrations/", import.meta.url);
    const names = (await readdir(directory)).filter(name => name.endsWith(".sql")).sort();
    for (const name of names) db.exec(await readFile(join(directory.pathname, name), "utf8"));

    const usageQueries = LIVE_PIPELINE_D1_QUERIES.filter(query => [
      "runner_gate_denials",
      "platform_cost_windows",
      "usage_periods",
      "usage_configuration_counts",
      "usage_cost_reconciliations",
      "usage_ledger"
    ].includes(query.name));
    assert.deepEqual(usageQueries.map(query => query.name), [
      "runner_gate_denials",
      "platform_cost_windows",
      "usage_periods",
      "usage_configuration_counts",
      "usage_cost_reconciliations",
      "usage_ledger"
    ]);

    for (const query of usageQueries) {
      assert.match(query.sql, /^SELECT /);
      assert.doesNotMatch(query.sql, /\b(INSERT|UPDATE|DELETE|REPLACE|DROP|ALTER|CREATE)\b/i);
      const rows = db.prepare(query.sql).all();
      for (const row of rows) {
        assert.equal(typeof row.metric, "string");
        assert.equal(typeof row.status, "string");
        assert.ok(Number.isSafeInteger(Number(row.count)));
        assert.ok(Number(row.count) >= 0);
      }
    }

    const windowsQuery = usageQueries.find(query => query.name === "platform_cost_windows");
    const windows = db.prepare(windowsQuery.sql).all();
    assert.deepEqual(windows.map(row => row.status).sort(), ["day", "month"]);
    assert.ok(windows.every(row =>
      Number.isSafeInteger(Number(row.actual_cost_micro_zar)) &&
      Number.isSafeInteger(Number(row.reserved_cost_micro_zar))
    ));

    const periodsQuery = usageQueries.find(query => query.name === "usage_periods");
    const periods = db.prepare(periodsQuery.sql).all();
    assert.equal(periods.length, 1);
    assert.equal(Number(periods[0].included_milli), 0);
    assert.equal(Number(periods[0].used_milli), 0);
    assert.equal(Number(periods[0].reserved_milli), 0);

    const configCountsQuery = usageQueries.find(query => query.name === "usage_configuration_counts");
    const configCounts = db.prepare(configCountsQuery.sql).all();
    assert.deepEqual(configCounts.map(row => row.metric).sort(), [
      "operation_weights", "usage_policies", "usage_policy_versions"
    ]);
  } finally {
    db.close();
  }
});
