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

test("production requires explicit and consistent environment configuration", () => {
  assert.throws(() => readEnvironment({ NODE_ENV: "production" }), /explicitly set/);
  assert.throws(() => readEnvironment({ NODE_ENV: "production", APP_ENV: "preview" }), /must be production/);
  assert.deepEqual(
    readEnvironment({ NODE_ENV: "production", APP_ENV: "production" }),
    { appEnv: "production", logLevel: "info" }
  );
});
