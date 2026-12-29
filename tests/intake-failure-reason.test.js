import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { classifyIntakeFailure } from "../src/infrastructure/intake/handler.js";

test("intake failures map only to the fixed safe reason whitelist",()=>{
  assert.equal(classifyIntakeFailure({code:"SQLITE_CONSTRAINT_CHECK"}),"D1_CONSTRAINT");
  assert.equal(classifyIntakeFailure(new Error("CHECK constraint failed: private user text")),"D1_CONSTRAINT");
  assert.equal(classifyIntakeFailure({code:"SQLITE_BUSY"}),"D1_OTHER");
  assert.equal(classifyIntakeFailure({name:"D1Error",message:"private database details"}),"D1_OTHER");
  assert.equal(classifyIntakeFailure({code:"SEAL_FAILED"}),"SEAL_FAILED");
  assert.equal(classifyIntakeFailure(new Error("encryption operation failed")),"SEAL_FAILED");
  assert.equal(classifyIntakeFailure(new Error("unclassified private error")),"UNKNOWN");
});

test("intake failure logging emits only the fixed reason code, never error details",async()=>{
  const source=await readFile(new URL("../src/infrastructure/intake/handler.js",import.meta.url),"utf8");
  assert.match(source,/console\\.warn\\("INTAKE_HANDLE_FAILED reason="\\+classifyIntakeFailure\\(error\\)\\)/);
  assert.doesNotMatch(source,/console\\.warn\\([^\\n]*(?:error\\.message|error\\.stack|interpretationId|ownerUserId)/);
});
