import test from "node:test";
import assert from "node:assert/strict";
import { evaluateJobsOwnerAccess } from "../src/core/jobs/owner-access.js";

const base = Object.freeze({
  authenticatedOwnerUserId: "user-a",
  recordOwnerUserId: "user-a",
  recordStatus: "ACTIVE",
  operation: "READ"
});

test("allows an active Jobs record owned by the authenticated Core identity", () => {
  assert.deepEqual(evaluateJobsOwnerAccess(base), { allowed: true, reason: "OWNER_MATCH" });
});

test("denies a record belonging to another candidate", () => {
  assert.deepEqual(evaluateJobsOwnerAccess({
    ...base, recordOwnerUserId: "user-b"
  }), { allowed: false, reason: "OWNER_MISMATCH" });
});

test("denies deleted and suspended records even when owner matches", () => {
  for (const recordStatus of ["DELETED", "SUSPENDED"]) {
    assert.deepEqual(evaluateJobsOwnerAccess({ ...base, recordStatus }), {
      allowed: false, reason: "RECORD_NOT_ACTIVE"
    });
  }
});

test("supports each explicitly enumerated owner-scoped operation", () => {
  for (const operation of ["READ", "UPDATE", "DELETE", "REQUEST_APPLICATION_APPROVAL", "APPROVE_APPLICATION"]) {
    assert.deepEqual(evaluateJobsOwnerAccess({ ...base, operation }), {
      allowed: true, reason: "OWNER_MATCH"
    });
  }
});

test("rejects unrecognised operations and statuses", () => {
  assert.throws(() => evaluateJobsOwnerAccess({ ...base, operation: "SUBMIT_APPLICATION" }), /operation is invalid/u);
  assert.throws(() => evaluateJobsOwnerAccess({ ...base, recordStatus: "PENDING" }), /status is invalid/u);
});

test("rejects missing, empty, or non-string trusted owner identities", () => {
  for (const patch of [
    { authenticatedOwnerUserId: "" },
    { recordOwnerUserId: null },
    { authenticatedOwnerUserId: 42 }
  ]) {
    assert.throws(() => evaluateJobsOwnerAccess({ ...base, ...patch }), /owner identities are required/u);
  }
});

test("rejects caller-supplied sender and AI fields instead of treating them as identity", () => {
  assert.throws(() => evaluateJobsOwnerAccess({
    ...base, senderPhone: "+27820000000"
  }), /unexpected field/u);
  assert.throws(() => evaluateJobsOwnerAccess({
    ...base, aiCandidateId: "user-a"
  }), /unexpected field/u);
});

test("rejects accessors, symbol keys and non-plain objects", () => {
  const accessor = { ...base };
  Object.defineProperty(accessor, "authenticatedOwnerUserId", {
    enumerable: true, get() { return "user-a"; }
  });
  assert.throws(() => evaluateJobsOwnerAccess(accessor), /unexpected field/u);
  assert.throws(() => evaluateJobsOwnerAccess({ ...base, [Symbol("owner")]: "user-a" }), /unexpected field/u);
  assert.throws(() => evaluateJobsOwnerAccess(new Date()), /input is invalid/u);
});
