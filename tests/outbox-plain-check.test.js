import test from "node:test";
import assert from "node:assert/strict";
import { createChannelOutboxDrainer } from "../src/infrastructure/channel/outbox-drainer.js";
import { withSignature } from "../src/core/messages/signature.js";
import { MESSAGES } from "../src/core/messages/message-catalogue.js";
import { REPLY_TEMPLATES_V1 } from "../src/core/intake/reply-templates.v1.js";

const ACCEPTED = { outcome: "accepted", providerMessageId: "provider-1" };

function build(text, providerResult = ACCEPTED) {
  const sent = [];
  const settled = [];
  let claimed = false;
  let counter = 0;
  const drain = createChannelOutboxDrainer({
    outboxRepository: {
      async claimPending() {
        if (claimed) return null;
        claimed = true;
        return { outboundMessageId: "o1", ownerUserId: "u1", conversationId: "c1", deliveryClass: "session" };
      },
      async getClaimedPayload({ fencingToken }) {
        return { ownerUserId: "u1", conversationId: "c1", deliveryClass: "session", fencingToken,
          sealed: { ownerUserId: "u1", purpose: "whatsapp-outbound" } };
      },
      async settle(value) { settled.push(value); return { applied: true }; }
    },
    routeRepository: {
      async getActiveAddressForOwner() { return { ownerUserId: "u1", purpose: "whatsapp-route-address" }; }
    },
    payloadSealer: {
      async open(sealed) {
        if (sealed.purpose === "whatsapp-outbound") return JSON.stringify({ v: 1, text });
        if (sealed.purpose === "whatsapp-route-address") return JSON.stringify({ v: 1, chatId: "27820001111@c.us" });
        throw new Error("unexpected sealed purpose");
      }
    },
    channelPort: { async send(message) { sent.push(message); return providerResult; } },
    clock: { now: () => "2027-01-01T00:00:00.000Z" },
    idGenerator: { next: () => "id-" + (++counter) },
    enabled: "on"
  });
  return { drain, sent, settled };
}

async function withWarnings(run) {
  const original = console.warn;
  const lines = [];
  console.warn = (...values) => lines.push(values.map(String).join(" "));
  try { await run(); } finally { console.warn = original; }
  return lines;
}

test("plain text is sent unchanged", async () => {
  const { drain, sent } = build("Got your message. I haven't started anything yet.");
  const lines = await withWarnings(() => drain(1));
  assert.equal(sent.length, 1);
  assert.equal(sent[0].text, withSignature("Got your message. I haven't started anything yet."));
  assert.equal(lines.includes("OUTBOX_TEXT_REPLACED"), false);
});

test("text with hard wording is replaced by the safe fallback, sent once, and never leaks the original", async () => {
  const original = "Please provide the requisite documentation for PRIVATE-DETAIL.";
  const { drain, sent, settled } = build(original);
  const lines = await withWarnings(() => drain(1));
  assert.equal(sent.length, 1);
  assert.equal(sent[0].text, withSignature(MESSAGES.reply_fallback));
  assert.equal(sent[0].text.includes("PRIVATE-DETAIL"), false);
  assert.equal(settled.length, 1);
  assert.equal(settled[0].outcome, "accepted");
  assert.ok(lines.includes("OUTBOX_TEXT_REPLACED"));
  for (const line of lines) assert.equal(line.includes("PRIVATE-DETAIL"), false);
});

test("an over-long sentence is replaced by the safe fallback", async () => {
  const { drain, sent } = build("x ".repeat(30).trim() + ".");
  await withWarnings(() => drain(1));
  assert.equal(sent[0].text, withSignature(MESSAGES.reply_fallback));
});

test("the exact emergency message is sent unchanged", async () => {
  const { drain, sent } = build(REPLY_TEMPLATES_V1.emergency);
  const lines = await withWarnings(() => drain(1));
  assert.equal(sent.length, 1);
  assert.equal(sent[0].text, withSignature(REPLY_TEMPLATES_V1.emergency));
  assert.equal(lines.includes("OUTBOX_TEXT_REPLACED"), false);
});

test("a changed copy of the emergency message is not exempt", async () => {
  const { drain, sent } = build(REPLY_TEMPLATES_V1.emergency + " Please stay calm and wait for help to arrive.");
  await withWarnings(() => drain(1));
  assert.equal(sent[0].text, withSignature(MESSAGES.reply_fallback));
});

test("an unknown provider outcome stays unknown and is never sent again", async () => {
  const { drain, sent, settled } = build("Got your message. I haven't started anything yet.", null);
  await withWarnings(() => drain(1));
  assert.equal(settled[0].outcome, "unknown");
  assert.equal((await drain(1)).processed, 0);
  assert.equal(sent.length, 1);
});
