import test from "node:test";
import assert from "node:assert/strict";
import {
  LIVE_FLAG_NAMES,
  resolveWorkersDevEnabled,
  safeD1FailureCategory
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


test("D1 report exposes only allowlisted failure categories", () => {
  assert.equal(safeD1FailureCategory({ code: "HTTP_403" }), "HTTP_403");
  assert.equal(safeD1FailureCategory({ code: "HTTP_500" }), "HTTP_500");
  assert.equal(safeD1FailureCategory({ code: "API_REJECTED" }), "API_REJECTED");
  assert.equal(safeD1FailureCategory({ code: "D1_RESPONSE_SHAPE" }), "D1_RESPONSE_SHAPE");
  assert.equal(safeD1FailureCategory({ code: "DATABASE_NOT_UNIQUE" }), "DATABASE_NOT_UNIQUE");
  assert.equal(safeD1FailureCategory({ code: "secret-or-provider-text" }), "NETWORK_OR_UNEXPECTED");
  assert.equal(safeD1FailureCategory(new Error("sensitive response body")), "NETWORK_OR_UNEXPECTED");
});


test("D1 provider diagnostics retain only a bounded numeric provider code", async () => {
  const originalFetch = globalThis.fetch;
  globalThis.fetch = async () => new Response(JSON.stringify({
    success: false,
    errors: [{ code: 7500, message: "private provider response text" }]
  }), { status: 400, headers: { "Content-Type": "application/json" } });
  try {
    const { default: unused } = await import("node:assert/strict");
    const { safeD1FailureCategory: category } = await import("../scripts/report-live-pipeline-state.js");
    assert.equal(category({ code: "HTTP_400", providerCode: 7500 }), "HTTP_400");
    assert.equal(category({ code: "HTTP_400", providerCode: "private text" }), "HTTP_400");
  } finally {
    globalThis.fetch = originalFetch;
  }
});
