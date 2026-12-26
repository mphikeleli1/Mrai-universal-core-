import { outboundMessageContract } from "../../core/contracts/outbound-message.js";

function inboundType(plaintext, row) {
  let value;
  try { value = JSON.parse(plaintext); } catch { throw new TypeError("Invalid sealed inbound acknowledgement payload"); }
  if (!value || typeof value !== "object" || Array.isArray(value) ||
      Object.getPrototypeOf(value) !== Object.prototype || typeof value.type !== "string") {
    throw new TypeError("Invalid sealed inbound acknowledgement payload");
  }
  if (row.sealed.ownerUserId !== row.ownerUserId || row.sealed.purpose !== "whatsapp-inbound") {
    throw new TypeError("Inbound acknowledgement payload ownership or purpose mismatch");
  }
  if (value.type === "text" || value.type === "location") return value.type;
  if (value.type === "unsupported") return value.type;
  throw new TypeError("Unsupported sealed inbound acknowledgement type");
}

function acknowledgementText(type) {
  return type === "unsupported"
    ? "That kind of message isn't supported yet. Nothing has been started or changed."
    : "✅ mrAI test mode: I received your message. Nothing has been started or changed.";
}

export function createChannelAcknowledgementService({
  inboundRepository, outboxRepository, payloadSealer, activeSealKeyId, clock, idGenerator
}) {
  for (const [name, target, methods] of [
    ["inboundRepository", inboundRepository, ["listPendingAcknowledgements"]],
    ["outboxRepository", outboxRepository, ["enqueue"]],
    ["payloadSealer", payloadSealer, ["open", "seal"]],
    ["clock", clock, ["now"]],
    ["idGenerator", idGenerator, ["next"]]
  ]) {
    if (!target || methods.some(method => typeof target[method] !== "function")) {
      throw new TypeError("Incomplete " + name);
    }
  }
  if (typeof activeSealKeyId !== "string" || !/^[a-z0-9][a-z0-9-]{2,31}$/.test(activeSealKeyId)) {
    throw new TypeError("Active seal key ID is required");
  }

  return Object.freeze({
    async enqueuePending({ limit = 10, eventId = null } = {}) {
      const now = Date.parse(clock.now());
      if (!Number.isFinite(now)) throw new TypeError("Clock must return a valid timestamp");
      const receivedAfter = new Date(now - 24 * 60 * 60 * 1000).toISOString();
      const rows = await inboundRepository.listPendingAcknowledgements({ limit, eventId, receivedAfter });
      let enqueued = 0;
      for (const row of rows) {
        const type = inboundType(await payloadSealer.open(row.sealed), row);
        const outboundMessageId = idGenerator.next();
        const payloadId = idGenerator.next();
        const createdAt = clock.now();
        const text = acknowledgementText(type);
        const sealed = await payloadSealer.seal({
          ownerUserId: row.ownerUserId,
          payloadId,
          purpose: "whatsapp-outbound",
          plaintext: JSON.stringify({ v: 1, text }),
          keyId: activeSealKeyId
        });
        const message = outboundMessageContract({
          outboundMessageId,
          conversationId: row.conversationId,
          ownerUserId: row.ownerUserId,
          payloadId,
          idempotencyKey: "ack:" + row.eventId,
          deliveryClass: "session",
          status: "PENDING",
          createdAt
        });
        const result = await outboxRepository.enqueue({ message, sealed });
        if (result.queued) enqueued++;
      }
      return Object.freeze({ examined: rows.length, enqueued });
    }
  });
}
