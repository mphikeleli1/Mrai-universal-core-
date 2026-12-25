import test from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { createRequire } from "node:module";
import { existsSync, mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { delimiter, dirname, join, relative, resolve } from "node:path";
import { pathToFileURL } from "node:url";

function resolveWranglerModule() {
  for (const directory of process.env.PATH.split(delimiter)) {
    const executable = join(directory, process.platform === "win32" ? "wrangler.cmd" : "wrangler");
    if (!existsSync(executable)) continue;
    let realExecutable;
    try { realExecutable = realpathSync(executable); } catch { continue; }
    const packageRoot = dirname(dirname(realExecutable));
    try {
      const requireFromWrangler = createRequire(join(packageRoot, "package.json"));
      return requireFromWrangler.resolve("wrangler");
    } catch { /* Continue through PATH entries. */ }
  }
  throw new Error("Wrangler package was not found on PATH. Run this test through npm run test:d1.");
}

const wranglerModule = await import(pathToFileURL(resolveWranglerModule()).href);
const getPlatformProxy = wranglerModule.getPlatformProxy;
if (typeof getPlatformProxy !== "function") {
  throw new Error("Installed Wrangler does not expose getPlatformProxy.");
}

const root = resolve(new URL("../..", import.meta.url).pathname);
const localRoot = join(root, ".local");
mkdirSync(localRoot, { recursive: true });
const runRoot = mkdtempSync(join(localRoot, "batch-a-d1-"));
const configPath = join(runRoot, "wrangler.jsonc");
const persistPath = join(runRoot, "state");
const migrationPath = relative(runRoot, join(root, "migrations")).split("\\").join("/");
writeFileSync(configPath, JSON.stringify({
  name: "mrai-batch-a-d1-test",
  compatibility_date: "2026-12-25",
  migrations_dir: migrationPath,
  d1_databases: [{
    binding: "DB",
    database_name: "mrai-batch-a-d1-test",
    database_id: "00000000-0000-0000-0000-000000000001"
  }]
}, null, 2));

let proxy;
try {
  execFileSync("wrangler", [
    "d1", "migrations", "apply", "mrai-batch-a-d1-test",
    "--local", "--config", configPath, "--persist-to", persistPath
  ], { cwd: root, stdio: "inherit", env: { ...process.env, CLOUDFLARE_SEND_METRICS: "false" } });

  proxy = await getPlatformProxy({
    configPath,
    persist: { path: persistPath },
    remoteBindings: false
  });
  const db = proxy.env.DB;

  async function seedTask() {
    await db.prepare(
      "INSERT INTO identities(user_id,lookup_hash,lookup_key_id,status,created_at,updated_at) VALUES(?,?,?,?,?,?)"
    ).bind("user-1", "lookup-hash", "key-1", "active", "2026-12-25T00:00:00.000Z", "2026-12-25T00:00:00.000Z").run();
    await db.prepare(
      "INSERT INTO core_tasks(task_id,status,lifecycle_status,created_at,updated_at,owner_user_id) VALUES(?,?,?,?,?,?)"
    ).bind("task-1", "received", "RECEIVED", "2026-12-25T00:00:00.000Z", "2026-12-25T00:00:00.000Z", "user-1").run();
  }

  async function transition({ eventId, version, fromStatus = "CLARIFYING", legacyStatus = "clarifying" }) {
    return db.prepare(
      "UPDATE core_tasks SET lifecycle_status=?,status=?,updated_at=?,version=?,transition_event_id=?,transition_type=?,transition_actor=?,transition_payload_json=?,transition_integrity_hash=? WHERE task_id=? AND version=?"
    ).bind(
      fromStatus, legacyStatus, `2026-12-25T00:00:0${version}.000Z`, version,
      eventId, `TASK_${fromStatus}`, "user", "{}", `hash-${eventId}`, "task-1", version - 1
    ).run();
  }

  test("Wrangler D1 rolls back task changes when the atomic event insert fails", async () => {
    await seedTask();

    await assert.rejects(
      db.prepare("UPDATE core_tasks SET lifecycle_status='CLARIFYING',status='clarifying',version=2 WHERE task_id='task-1'").run(),
      /transition event metadata required/
    );
    let task = await db.prepare("SELECT version,lifecycle_status FROM core_tasks WHERE task_id='task-1'").first();
    let events = await db.prepare("SELECT COUNT(*) AS count FROM core_task_events WHERE task_id='task-1'").first();
    assert.equal(task.version, 1);
    assert.equal(task.lifecycle_status, "RECEIVED");
    assert.equal(events.count, 0);

    await transition({ eventId: "event-1", version: 2 });
    task = await db.prepare("SELECT version,lifecycle_status FROM core_tasks WHERE task_id='task-1'").first();
    events = await db.prepare("SELECT COUNT(*) AS count FROM core_task_events WHERE task_id='task-1'").first();
    assert.equal(task.version, 2);
    assert.equal(task.lifecycle_status, "CLARIFYING");
    assert.equal(events.count, 1);

    await assert.rejects(
      transition({ eventId: "event-1", version: 3, fromStatus: "READY_FOR_REVIEW", legacyStatus: "proposed" }),
      /UNIQUE constraint failed/
    );
    task = await db.prepare("SELECT version,lifecycle_status FROM core_tasks WHERE task_id='task-1'").first();
    events = await db.prepare("SELECT COUNT(*) AS count FROM core_task_events WHERE task_id='task-1'").first();
    assert.equal(task.version, 2);
    assert.equal(task.lifecycle_status, "CLARIFYING");
    assert.equal(events.count, 1);
  });

  test("Wrangler D1 enforces owner-bound approvals and one pending approval", async () => {
    await db.prepare(
      "INSERT INTO approvals(approval_id,task_id,owner_user_id,plan_hash,request_nonce,presented_summary_hash,status,created_at,expires_at) VALUES(?,?,?,?,?,?,?,?,?)"
    ).bind("approval-1", "task-1", "user-1", "plan-hash", "nonce-1", "summary-hash", "pending", "2026-12-25T00:00:00.000Z", "2026-12-26T00:00:00.000Z").run();

    await assert.rejects(
      db.prepare(
        "INSERT INTO approvals(approval_id,task_id,owner_user_id,plan_hash,request_nonce,presented_summary_hash,status,created_at,expires_at) VALUES(?,?,?,?,?,?,?,?,?)"
      ).bind("approval-2", "task-1", "user-1", "plan-hash", "nonce-2", "summary-hash", "pending", "2026-12-25T00:00:00.000Z", "2026-12-26T00:00:00.000Z").run(),
      /UNIQUE constraint failed/
    );
    const count = await db.prepare("SELECT COUNT(*) AS count FROM approvals WHERE task_id='task-1' AND status='pending'").first();
    assert.equal(count.count, 1);
  });
} finally {
  await proxy?.dispose?.();
  rmSync(runRoot, { recursive: true, force: true });
}
