import test from "node:test";
import assert from "node:assert/strict";
import { readConfig } from "../src/config/index.js";

test("configuration combines validated environment and its matching safe policy", () => {
  assert.deepEqual(readConfig({ APP_ENV: "production" }), {
    appEnv: "production",
    logLevel: "info",
    exposeDetailedErrors: false,
    allowDebugLogs: false
  });
});
