import test from "node:test";
import assert from "node:assert/strict";
import { readEnvironment } from "../src/config/environment.js";

test("environment defaults safely to development", () => {
  assert.deepEqual(readEnvironment({}), { appEnv: "development", logLevel: "info" });
});

test("unknown environments are rejected", () => {
  assert.throws(() => readEnvironment({ APP_ENV: "prod" }), /APP_ENV/);
});

test("invalid log levels are rejected", () => {
  assert.throws(() => readEnvironment({ LOG_LEVEL: "trace" }), /LOG_LEVEL/);
});
