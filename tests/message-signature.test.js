import test from "node:test";
import assert from "node:assert/strict";
import { SIGNATURE, withSignature } from "../src/core/messages/signature.js";
import { createChannelOutboxDrainer } from "../src/infrastructure/channel/outbox-drainer.js";

test("the signature is the globe, bold mrAI and the trademark sign", () => {
  assert.equal(SIGNATURE, "\u{1F30D} *mrAI\u2122*");
});

test("a message gets a blank line and then the signature", () => {
  assert.equal(withSignature("Hello"), "Hello\n\n" + SIGNATURE);
  assert.equal(withSignature("Hello  \n"), "Hello\n\n" + SIGNATURE);
});

test("a message that already ends with the signature is not signed twice", () => {
  const once = withSignature("Hello");
  assert.equal(withSignature(once), once);
});

test("an over-long message is shortened so the signature always fits", () => {
  const signed = withSignature("a".repeat(5000));
  assert.ok(Array.from(signed).length <= 4096);
  assert.ok(signed.endsWith(SIGNATURE));
});

test("only text is accepted", () => {
  assert.throws(() => withSignature(null), TypeError);
  assert.throws(() => withSignature(42), TypeError);
});

test("every message the sender hands to the channel carries the signature", async () => {
  const sent = [];
  const claims = [{ outboundMessageId: "o1", ownerUserId: "u1", conversationId: "c1", deliveryClass: "session" }];
  let counter = 0;
  const drain = createChannelOutboxDrainer({
    outboxRepository: {
      claimPending: async () => claims.shift() ?? null,
      getClaimedPayload: async ({ fencingToken }) => ({
        ownerUserId: "u1", conversationId: "c1", deliveryClass: "session", fencingToken,
        sealed: { ownerUserId: "u1", purpose: "whatsapp-outbound" }
      }),
      settle: async () => ({ applied: true })
    },
    routeRepository: {
      getActiveAddressForOwner: async () => ({ ownerUserId: "u1", purpose: "whatsapp-route-address" })
    },
    payloadSealer: {
      open: async sealed => sealed.purpose === "whatsapp-outbound"
        ? JSON.stringify({ v: 1, text: "Hello" })
        : JSON.stringify({ v: 1, chatId: "27820000000@c.us" })
    },
    channelPort: { send: async message => { sent.push(message); return { outcome: "accepted", providerMessageId: "pm1" }; } },
    clock: { now: () => "2026-12-31T18:00:00.000Z" },
    idGenerator: { next: () => "id-" + (++counter) },
    enabled: "on"
  });
  const outcome = await drain(5);
  assert.equal(outcome.processed, 1);
  assert.equal(sent.length, 1);
  assert.equal(sent[0].text, "Hello\n\n" + SIGNATURE);
});
