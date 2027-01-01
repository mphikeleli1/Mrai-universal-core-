import test from "node:test";
import assert from "node:assert/strict";
import { createChannelIdentityContextIssuer } from "../src/core/channel/identity-context.js";
import { evaluateJobsOwnerAccess } from "../src/core/jobs/owner-access.js";

const issuer = createChannelIdentityContextIssuer();
const identityContext = issuer.issue({
  ownerUserId: "user-a",
  conversationId: "conversation-a",
  inboundEventId: "inbound-a"
});
const base = Object.freeze({
  identityContext,
  recordOwnerUserId: "user-a",
  recordStatus: "ACTIVE",
  operation: "READ"
});

test("allows an active Jobs record owned by the trusted ingress identity", () => {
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

test("rejects a caller-created identity object and raw owner ID", () => {
  assert.throws(() => evaluateJobsOwnerAccess({
    ...base, identityContext: {
      version: 1, channel: "whatsapp", ownerUserId: "user-a",
      conversationId: "conversation-a", inboundEventId: "inbound-a"
    }
  }), /trusted ingress identity context is required/u);
  assert.throws(() => evaluateJobsOwnerAccess({
    ...base, identityContext: "user-a"
  }), /trusted ingress identity context is required/u);
});

test("rejects missing or non-string record owner identities", () => {
  for (const patch of [
    { recordOwnerUserId: "" },
    { recordOwnerUserId: null },
    { recordOwnerUserId: 42 }
  ]) {
    assert.throws(() => evaluateJobsOwnerAccess({ ...base, ...patch }), /Record owner identity is required/u);
  }
});

test("rejects sender and AI fields instead of treating them as identity", () => {
  assert.throws(() => evaluateJobsOwnerAccess({
    ...base, senderPhone: "+27820000000"
  }), /unexpected field/u);
  assert.throws(() => evaluateJobsOwnerAccess({
    ...base, aiCandidateId: "user-a"
  }), /unexpected field/u);
});

test("rejects accessors, symbol keys and non-plain objects", () => {
  const accessor = { ...base };
  Object.defineProperty(accessor, "recordOwnerUserId", {
    enumerable: true, get() { return "user-a"; }
  });
  assert.throws(() => evaluateJobsOwnerAccess(accessor), /unexpected field/u);
  assert.throws(() => evaluateJobsOwnerAccess({ ...base, [Symbol("owner")]: "user-a" }), /unexpected field/u);
  assert.throws(() => evaluateJobsOwnerAccess(new Date()), /input is invalid/u);
});
