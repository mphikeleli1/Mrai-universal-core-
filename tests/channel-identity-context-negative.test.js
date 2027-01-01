import test from "node:test";
import assert from "node:assert/strict";
import * as ingressModule from "../src/core/channel/ingress-orchestrator.js";
import { createChannelIngress, matchesAuthenticatedChannelConsentPhrase } from "../src/core/channel/ingress-orchestrator.js";

function ingressFor({ route = { ownerUserId: "owner-1", status: "active" }, inserted = true, recentCount = 0, event } = {}) {
  let sequence = 0;
  return createChannelIngress({
    channelPort: { parseInbound: () => event ?? ({
      kind: "message", contentType: "text", content: { text: "hello" },
      senderChatId: "27820001111@c.us", providerMessageId: "provider-1", providerTimestamp: 1798797600
    }) },
    hmac: { digest: async () => "digest" },
    routeRepository: { findActiveByLookupHashes: async () => route },
    conversationRepository: { findOrCreateActive: async () => ({ conversationId: "conversation-1" }) },
    payloadSealer: { seal: async input => ({ payloadId: input.payloadId }) },
    inboundRepository: {
      countRecentMessages: async () => recentCount,
      insertMessage: async () => ({ inserted }),
      insertStatus: async () => ({ inserted: true })
    },
    clock: { now: () => "2027-01-01T10:00:00.000Z" },
    idGenerator: { next: () => "event-" + (++sequence) },
    lookupKeyIds: ["hmac-key"], activeSealKeyId: "seal-key"
  });
}

test("unallowlisted inbound events never receive trusted identity context", async () => {
  const result = await ingressFor({ route: null }).receive({});
  assert.equal(result.status, "not_allowlisted");
  assert.equal("identityContext" in result, false);
});

test("duplicate inbound events never receive trusted identity context", async () => {
  const result = await ingressFor({ inserted: false }).receive({});
  assert.equal(result.status, "duplicate");
  assert.equal("identityContext" in result, false);
});

test("rate-limited inbound events never receive trusted identity context", async () => {
  const result = await ingressFor({ recentCount: 30 }).receive({});
  assert.equal(result.status, "rate_limited");
  assert.equal("identityContext" in result, false);
});

test("status-only provider events never receive trusted identity context", async () => {
  const result = await ingressFor({ event: {
    kind: "status", providerMessageId: "provider-out", providerStatus: "delivered", providerTimestamp: 1798797600
  }}).receive({});
  assert.equal(result.status, "status_recorded");
  assert.equal("identityContext" in result, false);
});

test("raw inbound message text is not exported; ingress exposes only a consent-phrase predicate", async () => {
  const result = await ingressFor({}).receive({});
  assert.equal(result.status, "received");
  assert.equal("getAuthenticatedChannelMessageText" in ingressModule, false);
  assert.equal(matchesAuthenticatedChannelConsentPhrase(result.identityContext, "HELLO"), true);
  assert.equal(matchesAuthenticatedChannelConsentPhrase(result.identityContext, "hello changed"), false);
});
