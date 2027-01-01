import test from "node:test";
import assert from "node:assert/strict";
import { inboundDedupeKey } from "../src/core/channel/dedupe-policy.js";
import { normalizeChannelMessage } from "../src/core/channel/message-normalizer.js";
import { claimPendingMessage, settleSend, expiredSendingOutcome } from "../src/core/channel/outbox-state.js";
import { inboundEventContract } from "../src/core/contracts/inbound-event.js";
import { outboundMessageContract } from "../src/core/contracts/outbound-message.js";
import { deliveryEvidenceContract } from "../src/core/contracts/delivery-evidence.js";
import { createChannelIngress } from "../src/core/channel/ingress-orchestrator.js";
import { isAuthenticatedChannelIdentityContext } from "../src/core/channel/ingress-orchestrator.js";

const at = "2026-12-26T08:00:00.000Z";

test("inbound event contract rejects unknown fields and invalid provider states", () => {
  const valid = {
    eventId: "e1", channel: "whatsapp", provider: "GREEN_API", providerMessageId: "m1",
    eventType: "incomingMessageReceived", providerStatus: null, ownerUserId: "u1",
    conversationId: "c1", payloadId: "p1", providerTimestamp: 1800000000, receivedAt: at
  };
  assert.equal(inboundEventContract(valid).eventId, "e1");
  assert.throws(() => inboundEventContract({ ...valid, plaintext: "private" }), /Unknown field/);
  assert.throws(() => inboundEventContract({ ...valid, providerStatus: "delivered" }), /cannot have providerStatus/);
});

test("outbound and delivery evidence contracts are closed and bind delivery class", () => {
  const outbound = {
    outboundMessageId: "o1", conversationId: "c1", ownerUserId: "u1", payloadId: "p1",
    idempotencyKey: "idem-1", deliveryClass: "session", status: "PENDING", createdAt: at
  };
  assert.equal(outboundMessageContract(outbound).deliveryClass, "session");
  assert.throws(() => outboundMessageContract({ ...outbound, deliveryClass: "bulk" }));
  assert.throws(() => outboundMessageContract({ ...outbound, phoneNumber: "2782" }), /Unknown field/);
  assert.throws(() => deliveryEvidenceContract({
    evidenceId: "d1", channel: "whatsapp", providerMessageId: "p1", providerStatus: "read",
    outboundMessageId: "o1", conversationId: null, receivedAt: at
  }), /bind both/);
});

test("dedupe keys distinguish messages and each status transition", () => {
  assert.equal(inboundDedupeKey({ kind: "message", providerMessageId: "m1" }), "message:m1");
  assert.equal(inboundDedupeKey({ kind: "status", providerMessageId: "m1", providerStatus: "sent" }), "status:m1:sent");
  assert.notEqual(
    inboundDedupeKey({ kind: "status", providerMessageId: "m1", providerStatus: "sent" }),
    inboundDedupeKey({ kind: "status", providerMessageId: "m1", providerStatus: "delivered" })
  );
});

test("normalizer seals no media URL and preserves safe location metadata", () => {
  assert.deepEqual(normalizeChannelMessage({
    kind: "message", contentType: "text", content: { text: "  hello  " }
  }), { type: "text", text: "hello" });
  assert.equal(normalizeChannelMessage({
    kind: "message", contentType: "unsupported",
    content: { providerType: "imageMessage", mimeType: "image/jpeg", fileName: "x.jpg", fileSize: 3, url: "https://private.invalid" }
  }).url, undefined);
});

test("outbox fencing permits one claim and unknown never returns to pending", () => {
  const pending = {
    outboundMessageId: "o1", status: "PENDING", attemptCount: 0, version: 1
  };
  const claimed = claimPendingMessage(pending, { leaseExpiresAt: at, fencingToken: "fence-1" });
  assert.equal(claimPendingMessage(pending, { leaseExpiresAt: at, fencingToken: "fence-2" }).fencingToken, "fence-2");
  assert.equal(claimed.status, "SENDING");
  assert.equal(settleSend(claimed, { fencingToken: "stale", outcome: "accepted", providerMessageId: "p1" }).applied, false);
  const unknown = settleSend(claimed, { fencingToken: "fence-1", outcome: "unknown" });
  assert.equal(unknown.message.status, "UNKNOWN");
  assert.equal(expiredSendingOutcome(claimed, "2026-12-26T08:01:00.000Z").status, "UNKNOWN");
  assert.equal(expiredSendingOutcome(unknown.message, "2026-12-26T08:01:00.000Z"), null);
});


test("ingress checks every configured HMAC key and seals with the active seal key", async () => {
  const at = "2026-12-26T08:00:30.000Z";
  let sequence = 0;
  let sealedInput;
  let lookedUp;
  let rateWindow;
  const ingress = createChannelIngress({
    channelPort: {
      parseInbound: () => ({
        kind: "message", contentType: "text", content: { text: "hello" },
        senderChatId: "27820001111@c.us", providerMessageId: "provider-1",
        providerTimestamp: 1798272030
      })
    },
    hmac: { digest: async (keyId, sender) => keyId + ":" + sender },
    routeRepository: {
      findActiveByLookupHashes: async hashes => {
        lookedUp = hashes;
        return { ownerUserId: "user-1", status: "active", payloadKeyId: "old-seal" };
      }
    },
    conversationRepository: {
      findOrCreateActive: async () => ({ conversationId: "conversation-1", ownerUserId: "user-1" })
    },
    payloadSealer: {
      seal: async input => {
        sealedInput = input;
        return {
          payloadId: input.payloadId, ownerUserId: input.ownerUserId,
          purpose: input.purpose, keyId: input.keyId,
          algorithm: "AES-256-GCM", nonceB64: "nonce",
          ciphertextB64: "ciphertext", authTagB64: "tag"
        };
      }
    },
    inboundRepository: {
      countRecentMessages: async input => { rateWindow = input; return 0; },
      insertMessage: async () => ({ inserted: true }),
      insertStatus: async () => ({ inserted: true })
    },
    clock: { now: () => at },
    idGenerator: { next: () => "generated-" + (++sequence) },
    lookupKeyIds: ["hmac-old", "hmac-new"],
    activeSealKeyId: "seal-new"
  });
  const result = await ingress.receive({});
  assert.equal(result.status, "received");
  assert.equal(isAuthenticatedChannelIdentityContext(result.identityContext), true);
  assert.equal(result.identityContext.ownerUserId, "user-1");
  assert.equal(result.identityContext.conversationId, "conversation-1");
  assert.equal(isAuthenticatedChannelIdentityContext({ ...result.identityContext }), false);
  assert.deepEqual(lookedUp, [
    { keyId: "hmac-old", lookupHash: "hmac-old:27820001111" },
    { keyId: "hmac-new", lookupHash: "hmac-new:27820001111" }
  ]);
  assert.equal(sealedInput.keyId, "seal-new");
  assert.equal(sealedInput.purpose, "whatsapp-inbound");
  assert.deepEqual(rateWindow, {
    conversationId: "conversation-1",
    since: "2026-12-26T07:59:30.000Z"
  });
});
