import test from "node:test";
import assert from "node:assert/strict";
import { runtimePolicy } from "../src/config/runtime-policy.js";

test("runtime policies are separated by environment", () => {
  assert.equal(runtimePolicy("development").exposeDetailedErrors, true);
  assert.equal(runtimePolicy("test").allowDebugLogs, true);
  assert.equal(runtimePolicy("preview").exposeDetailedErrors, false);
  assert.equal(runtimePolicy("production").exposeDetailedErrors, false);
  assert.equal(runtimePolicy("production").allowDebugLogs, false);
});

test("unknown runtime environments fail closed", () => {
  assert.throws(() => runtimePolicy("staging"), /valid application environment/);
});
