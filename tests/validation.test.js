import test from "node:test";
import assert from "node:assert/strict";
import { requirePlainObject, requireNonEmptyString } from "../src/core/security/validation.js";

test("accepts plain objects and rejects arrays", () => {
  assert.equal(requirePlainObject({ ok: true }).ok, true);
  assert.throws(() => requirePlainObject([]), /object/);
});

test("accepts bounded non-empty strings and rejects unsafe values", () => {
  assert.equal(requireNonEmptyString(" hello "), "hello");
  assert.throws(() => requireNonEmptyString("  "), /non-empty/);
  assert.throws(() => requireNonEmptyString("12345", "value", 4), /length/);
});

test("rejects invalid maximum string lengths", () => {
  assert.throws(() => requireNonEmptyString("ok", "value", 0), /maxLength/);
  assert.throws(() => requireNonEmptyString("ok", "value", 1.5), /maxLength/);
});
