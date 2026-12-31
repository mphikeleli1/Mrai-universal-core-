import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { DatabaseSync } from "node:sqlite";
import { createD1ProfileRepository } from "../src/infrastructure/d1/profile-repository.js";

function d1(db) {
  return {
    prepare(sql) {
      return {
        bind(...args) {
          return {
            first: async () => db.prepare(sql).get(...args) ?? null,
            run: async () => { db.prepare(sql).run(...args); return { success: true }; }
          };
        }
      };
    },
    batch: async statements => { for (const statement of statements) await statement.run(); }
  };
}

async function setup() {
  const sql = await readFile(new URL("../migrations/0009_user_profile.sql", import.meta.url), "utf8");
  const db = new DatabaseSync(":memory:");
  db.exec("CREATE TABLE identities (user_id TEXT PRIMARY KEY)");
  db.exec(sql);
  db.prepare("INSERT INTO identities (user_id) VALUES (?)").run("user-1");
  const adapter = d1(db);
  return { db, adapter, repo: createD1ProfileRepository(adapter) };
}

const NOW = "2026-12-31T17:00:00.000Z";

test("a new user has no profile", async () => {
  const { db, repo } = await setup();
  try { assert.equal(await repo.get("user-1"), null); } finally { db.close(); }
});

test("asking, saving, updating and forgetting a name", async () => {
  const { db, adapter, repo } = await setup();
  try {
    await adapter.batch([repo.prepareMarkAsked("user-1", NOW)]);
    assert.deepEqual(await repo.get("user-1"), { preferredName: null, nameAsked: true, awaitingName: true });

    await adapter.batch([repo.prepareSetName("user-1", "Sipho", NOW)]);
    assert.deepEqual(await repo.get("user-1"), { preferredName: "Sipho", nameAsked: true, awaitingName: false });

    await adapter.batch([repo.prepareSetName("user-1", "Sip", NOW)]);
    assert.equal((await repo.get("user-1")).preferredName, "Sip");

    await adapter.batch([repo.prepareForgetName("user-1", NOW)]);
    assert.deepEqual(await repo.get("user-1"), { preferredName: null, nameAsked: true, awaitingName: false });
  } finally { db.close(); }
});

test("skipping stops the waiting and does not re-ask", async () => {
  const { db, adapter, repo } = await setup();
  try {
    await adapter.batch([repo.prepareMarkAsked("user-1", NOW)]);
    await adapter.batch([repo.prepareClearAwaiting("user-1", NOW)]);
    assert.deepEqual(await repo.get("user-1"), { preferredName: null, nameAsked: true, awaitingName: false });
  } finally { db.close(); }
});

test("marking as asked never erases a saved name", async () => {
  const { db, adapter, repo } = await setup();
  try {
    await adapter.batch([repo.prepareSetName("user-1", "Thandi", NOW)]);
    await adapter.batch([repo.prepareMarkAsked("user-1", NOW)]);
    assert.equal((await repo.get("user-1")).preferredName, "Thandi");
  } finally { db.close(); }
});

test("the database refuses over-long names and unknown users", async () => {
  const { db, adapter, repo } = await setup();
  try {
    await assert.rejects(adapter.batch([repo.prepareSetName("user-1", "x".repeat(41), NOW)]));
    await assert.rejects(adapter.batch([repo.prepareSetName("nobody", "Sipho", NOW)]));
  } finally { db.close(); }
});
