import test from "node:test";
import assert from "node:assert/strict";
import {
  LIVE_FLAG_NAMES,
  resolveWorkersDevEnabled
} from "../scripts/report-live-pipeline-state.js";

test("live flag report excludes PUBLIC_ENDPOINT because workers_dev reports it", () => {
  assert.deepEqual(LIVE_FLAG_NAMES, [
    "INTERPRETER_ENABLED",
    "CORE_REPLIES",
    "CHANNEL_TEST_ACK",
    "OUTBOUND_ENABLED"
  ]);
});

test("workers.dev state prefers the Worker settings response", () => {
  assert.equal(resolveWorkersDevEnabled({ workers_dev: true }, { enabled: false }), true);
  assert.equal(resolveWorkersDevEnabled({ settings: { workers_dev: false } }, { enabled: true }), false);
});

test("workers.dev state falls back to the script subdomain enabled field", () => {
  assert.equal(resolveWorkersDevEnabled({}, { enabled: true }), true);
  assert.equal(resolveWorkersDevEnabled({ workers_dev: null }, { enabled: false }), false);
});

test("workers.dev state remains unknown when neither source provides a boolean", () => {
  assert.equal(resolveWorkersDevEnabled({}, {}), null);
  assert.equal(resolveWorkersDevEnabled(null, { enabled: "yes" }), null);
});
