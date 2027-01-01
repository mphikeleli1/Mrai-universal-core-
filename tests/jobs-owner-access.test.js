import test from "node:test";
import assert from "node:assert/strict";
import { createChannelIngress } from "../src/core/channel/ingress-orchestrator.js";
import { isAuthenticatedChannelIdentityContext } from "../src/core/channel/ingress-orchestrator.js";
import { evaluateJobsOwnerAccess } from "../src/core/jobs/owner-access.js";

async function receiveTrustedContext() {
  let sequence = 0;
  const ingress = createChannelIngress({
    channelPort: { parseInbound: () => ({
      kind: "message", contentType: "text", content: { text: "start CV" },
      senderChatId: "27820001111@c.us", providerMessageId: "provider-1",
      providerTimestamp: 1798797600
    }) },
    hmac: { digest: async keyId => keyId + ":digest" },
    routeRepository: { findActiveByLookupHashes: async () => ({
      ownerUserId: "user-a", status: "active"
    }) },
    conversationRepository: { findOrCreateActive: async () => ({
      conversationId: "conversation-a", ownerUserId: "user-a"
    }) },
    payloadSealer: { seal: async input => ({
      payloadId: input.payloadId, ownerUserId: input.ownerUserId,
      purpose: input.purpose, keyId: input.keyId, algorithm: "AES-256-GCM",
      nonceB64: "nonce", ciphertextB64: "ciphertext", authTagB64: "tag"
    }) },
    inboundRepository: {
      countRecentMessages: async () => 0,
      insertMessage: async () => ({ inserted: true }),
      insertStatus: async () => ({ inserted: true })
    },
    clock: { now: () => "2027-01-01T10:00:00.000Z" },
    idGenerator: { next: () => "generated-" + (++sequence) },
    lookupKeyIds: ["hmac-key"],
    activeSealKeyId: "seal-key"
  });
  const result = await ingress.receive({});
  assert.equal(result.status, "received");
  assert.equal(isAuthenticatedChannelIdentityContext(result.identityContext), true);
  return result.identityContext;
}

let base;
test.before(async () => {
  base = Object.freeze({
    identityContext: await receiveTrustedContext(),
    recordOwnerUserId: "user-a",
    recordStatus: "ACTIVE",
    operation: "READ"
  });
});

test("allows an active Jobs record owned by the trusted shared-ingress identity", () => {
  assert.deepEqual(evaluateJobsOwnerAccess(base), { allowed: true, reason: "OWNER_MATCH" });
});

test("denies a record belonging to another candidate", () => {
  assert.deepEqual(evaluateJobsOwnerAccess({
    ...base, recordOwnerUserId: "user-b"
  }), { allowed: false, reason: "OWNER_MISMATCH" });
});

test("denies deleted and suspended records even when owner matches", () => {
  for (const recordStatus of ["PAUSED", "CLOSED"]) {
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
