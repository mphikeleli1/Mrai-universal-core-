import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { DatabaseSync } from "node:sqlite";

test("0002 channel migration creates private, deduplicated and append-only channel storage", async () => {
  const sql = await readFile(new URL("../migrations/0002_channel_ingress.sql", import.meta.url), "utf8");
  const db = new DatabaseSync(":memory:");
  try {
    db.exec(await readFile(new URL("../migrations/0001_core_foundation.sql", import.meta.url), "utf8"));
    db.exec(sql);
    const tables = db.prepare("SELECT name FROM sqlite_master WHERE type='table'").all().map(row => row.name);
    for (const name of ["conversations","channel_routes","inbound_events","outbound_messages","outbound_attempts","delivery_evidence"]) {
      assert.ok(tables.includes(name), name);
    }
    const columns = table => db.prepare("PRAGMA table_info(" + table + ")").all().map(row => row.name);
    for (const table of ["conversations","channel_routes","inbound_events","outbound_messages","outbound_attempts","delivery_evidence"]) {
      const names = columns(table);
      assert.equal(names.some(name => /phone|message_text|body_text|plaintext/i.test(name)), false, table);
    }
    assert.ok(sql.includes("idx_inbound_message_dedupe"));
    assert.ok(sql.includes("idx_inbound_status_dedupe"));
    assert.ok(sql.includes("idx_delivery_evidence_matched_dedupe"));
    assert.match(sql, /CREATE TRIGGER delivery_evidence_no_update BEFORE UPDATE ON delivery_evidence/);
    assert.match(sql, /delivery evidence is append-only/);
  } finally {
    db.close();
  }
});
