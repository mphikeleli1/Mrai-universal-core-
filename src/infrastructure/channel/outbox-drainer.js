import { withSignature } from "../../core/messages/signature.js";
import { MESSAGES } from "../../core/messages/message-catalogue.js";
import { checkPlainText } from "../../core/messages/wording-rules.js";
import { REPLY_TEMPLATES_V1 } from "../../core/intake/reply-templates.v1.js";

function parseClosedPayload(plaintext, allowedFields, label) {
  let value;
  try { value = JSON.parse(plaintext); } catch { throw new TypeError("Invalid " + label + " payload"); }
  if (!value || typeof value !== "object" || Array.isArray(value) ||
      Object.getPrototypeOf(value) !== Object.prototype ||
      Object.keys(value).some(key => !allowedFields.includes(key))) {
    throw new TypeError("Invalid " + label + " payload");
  }
  return value;
}

function readOutboundText(plaintext) {
  const value = parseClosedPayload(plaintext, ["v", "text"], "outbound");
  if (value.v !== 1 || typeof value.text !== "string" || !value.text.trim()) {
    throw new TypeError("Invalid outbound payload");
  }
  return value.text;
}

// The one plain-language check before anything is sent. The fixed emergency message is the
// only exemption and is matched exactly. Any other text that breaks the wording rules is
// replaced by the safe fixed reply, so a user is never sent hard-to-read wording.
function approvedText(text) {
  if (text === REPLY_TEMPLATES_V1.emergency || checkPlainText(text).ok) return { text, replaced: false };
  return { text: MESSAGES.reply_fallback, replaced: true };
}

function readRouteChatId(plaintext, ownerUserId, payload) {
  if (payload.ownerUserId !== ownerUserId || payload.purpose !== "whatsapp-route-address") {
    throw new TypeError("Route address ownership or purpose mismatch");
  }
  const value = parseClosedPayload(plaintext, ["v", "chatId"], "route address");
  if (value.v !== 1 || typeof value.chatId !== "string" || !/^\d{8,15}@c\.us$/.test(value.chatId)) {
    throw new TypeError("Invalid route address");
  }
  return value.chatId;
}

export function createChannelOutboxDrainer({
  outboxRepository, routeRepository, payloadSealer, channelPort, clock, idGenerator,
  enabled = "off"
}) {
  for (const [name, target, methods] of [
    ["outboxRepository", outboxRepository, ["claimPending", "getClaimedPayload", "settle"]],
    ["routeRepository", routeRepository, ["getActiveAddressForOwner"]],
    ["payloadSealer", payloadSealer, ["open"]],
    ["channelPort", channelPort, ["send"]],
    ["clock", clock, ["now"]],
    ["idGenerator", idGenerator, ["next"]]
  ]) {
    if (!target || methods.some(method => typeof target[method] !== "function")) {
      throw new TypeError("Incomplete " + name);
    }
  }

  const outboundEnabled = enabled === "on";

  return async function drain(limit = 10) {
    if (!Number.isSafeInteger(limit) || limit < 1 || limit > 50) throw new TypeError("Invalid drain limit");
    if (!outboundEnabled) return Object.freeze({ processed: 0, disabled: true });
    let processed = 0;
    for (; processed < limit; processed++) {
      const now = clock.now();
      const nowMs = Date.parse(now);
      if (!Number.isFinite(nowMs)) throw new TypeError("Clock must return a UTC timestamp");
      const leaseExpiresAt = new Date(nowMs + 60_000).toISOString();
      const fencingToken = idGenerator.next();
      const claim = await outboxRepository.claimPending({ now, leaseExpiresAt, fencingToken });
      if (!claim) break;

      let outcome = "unknown";
      let providerMessageId = null;
      try {
        const stored = await outboxRepository.getClaimedPayload({
          outboundMessageId: claim.outboundMessageId,
          ownerUserId: claim.ownerUserId,
          fencingToken
        });
        if (!stored || stored.ownerUserId !== claim.ownerUserId ||
            stored.conversationId !== claim.conversationId ||
            stored.deliveryClass !== claim.deliveryClass ||
            stored.fencingToken !== fencingToken ||
            stored.sealed?.ownerUserId !== claim.ownerUserId ||
            stored.sealed?.purpose !== "whatsapp-outbound") {
          throw new TypeError("Outbound payload ownership or purpose mismatch");
        }
        const checked = approvedText(readOutboundText(await payloadSealer.open(stored.sealed)));
        // Fixed line only: never the message text or anything the user wrote.
        if (checked.replaced) console.warn("OUTBOX_TEXT_REPLACED");
        const addressPayload = await routeRepository.getActiveAddressForOwner(claim.ownerUserId);
        if (!addressPayload) throw new TypeError("Active route address unavailable");
        const chatId = readRouteChatId(await payloadSealer.open(addressPayload), claim.ownerUserId, addressPayload);
        const sent = await channelPort.send({
          deliveryClass: claim.deliveryClass,
          recipient: chatId,
          text: withSignature(checked.text)
        });
        if (sent?.outcome === "accepted" && typeof sent.providerMessageId === "string" && sent.providerMessageId) {
          outcome = "accepted";
          providerMessageId = sent.providerMessageId;
        } else if (sent?.outcome === "rejected") {
          outcome = "rejected";
        } else {
          outcome = "unknown";
        }
      } catch {
        outcome = "unknown";
      }

      const settled = await outboxRepository.settle({
        outboundMessageId: claim.outboundMessageId,
        fencingToken,
        attemptId: idGenerator.next(),
        outcome,
        providerMessageId,
        attemptedAt: clock.now()
      });
      if (settled?.applied === false) console.warn("SETTLE_STALE");
    }
    return Object.freeze({ processed });
  };
}
