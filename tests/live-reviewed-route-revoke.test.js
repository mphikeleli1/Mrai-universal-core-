import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { DatabaseSync } from "node:sqlite";

const sql = await readFile(new URL("../sql/live-reviewed/20261228-revoke-wrong-route.sql", import.meta.url), "utf8");

function database() {
  const db = new DatabaseSync(":memory:");
  db.exec(`
    CREATE TABLE channel_routes (
      route_id TEXT PRIMARY KEY,
      channel TEXT NOT NULL CHECK(channel = 'whatsapp'),
      status TEXT NOT NULL CHECK(status IN ('active','revoked')),
      updated_at TEXT NOT NULL
    );
  `);
  return db;
}

test("reviewed revoke SQL revokes the sole active route and updates its timestamp", () => {
  const db = database();
  try {
    db.prepare("INSERT INTO channel_routes VALUES(?,?,?,?)")
      .run("route-1", "whatsapp", "active", "2026-12-27T00:00:00.000Z");
    db.exec(sql);
    assert.deepEqual(
      db.prepare("SELECT route_id, status, updated_at FROM channel_routes").all().map((row) => ({ ...row })),
      [{
        route_id: "route-1",
        status: "revoked",
        updated_at: "2026-12-28T00:00:00.000Z"
      }]
    );
  } finally {
    db.close();
  }
});

test("reviewed revoke SQL fails closed when more than one route is active", () => {
  const db = database();
  try {
    db.prepare("INSERT INTO channel_routes VALUES(?,?,?,?)").run("route-1", "whatsapp", "active", "old-1");
    db.prepare("INSERT INTO channel_routes VALUES(?,?,?,?)").run("route-2", "whatsapp", "active", "old-2");
    db.exec(sql);
    assert.deepEqual(
      db.prepare("SELECT route_id, status, updated_at FROM channel_routes ORDER BY route_id").all().map((row) => ({ ...row })),
      [
        { route_id: "route-1", status: "active", updated_at: "old-1" },
        { route_id: "route-2", status: "active", updated_at: "old-2" }
      ]
    );
  } finally {
    db.close();
  }
});

test("reviewed revoke SQL leaves already-revoked routes untouched", () => {
  const db = database();
  try {
    db.prepare("INSERT INTO channel_routes VALUES(?,?,?,?)").run("route-old", "whatsapp", "revoked", "old-time");
    db.exec(sql);
    assert.deepEqual(
      db.prepare("SELECT route_id, status, updated_at FROM channel_routes").all().map((row) => ({ ...row })),
      [{
        route_id: "route-old",
        status: "revoked",
        updated_at: "old-time"
      }]
    );
  } finally {
    db.close();
  }
});
