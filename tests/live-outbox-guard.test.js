import test from "node:test";
import assert from "node:assert/strict";
import { mkdtemp, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { spawnSync } from "node:child_process";
import { OUTBOX_BLOCKING_STATUSES, OUTBOX_GUARD_SQL } from "../scripts/live-outbox-guard.js";

const stub = new URL("./live-outbox-fake-fetch.js", import.meta.url).href;

function runGuard(extraEnv) {
  return spawnSync(process.execPath, ["--import", stub, "scripts/check-live-outbox.js"], {
    encoding: "utf8",
    env: {
      ...process.env,
      CLOUDFLARE_ACCOUNT_ID: "a".repeat(32),
      CLOUDFLARE_API_TOKEN: "t".repeat(32),
      MRAI_LIVE_D1_DATABASE_ID: "11111111-2222-3333-4444-555555555555",
      MRAI_LIVE_D1_DATABASE_NAME: "mrai-live-test-db",
      ...extraEnv
    }
  });
}

test("outbound guard blocks PENDING, SENDING and UNKNOWN messages", () => {
  assert.deepEqual([...OUTBOX_BLOCKING_STATUSES], ["PENDING", "SENDING", "UNKNOWN"]);
  assert.ok(Object.isFrozen(OUTBOX_BLOCKING_STATUSES));
  for (const status of OUTBOX_BLOCKING_STATUSES) assert.ok(OUTBOX_GUARD_SQL.includes("'" + status + "'"));
});

test("outbound guard passes only when no blocking message exists and asks about UNKNOWN", async () => {
  const directory = await mkdtemp(join(tmpdir(), "mrai-outbox-guard-"));
  const sqlFile = join(directory, "sql.txt");
  try {
    const result = runGuard({ FAKE_BLOCKING_COUNT: "0", FAKE_SQL_FILE: sqlFile });
    assert.equal(result.status, 0, result.stderr);
    assert.match(await readFile(sqlFile, "utf8"), /'UNKNOWN'/);
  } finally {
    await rm(directory, { recursive: true, force: true });
  }
});

test("outbound guard refuses when a blocking message exists or the count is unreadable", () => {
  assert.notEqual(runGuard({ FAKE_BLOCKING_COUNT: "1" }).status, 0);
  assert.notEqual(runGuard({ FAKE_BLOCKING_COUNT: "not-a-number" }).status, 0);
});
