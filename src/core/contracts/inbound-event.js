import { assertKnownFields, assertUtcTimestamp } from "./index.js";

export function inboundEventContract(value) {
  assertKnownFields(value, [
    "eventId","channel","provider","providerMessageId","eventType","providerStatus",
    "ownerUserId","conversationId","payloadId","providerTimestamp","receivedAt"
  ], "inbound event");
  for (const key of ["eventId","channel","provider","providerMessageId","eventType","providerTimestamp","receivedAt"]) {
    if (value[key] === undefined || value[key] === null || value[key] === "") throw new TypeError("Inbound event missing " + key);
  }
  if (value.channel !== "whatsapp" || value.provider !== "GREEN_API") throw new TypeError("Invalid inbound channel/provider");
  if (!["incomingMessageReceived","outgoingMessageStatus"].includes(value.eventType)) throw new TypeError("Invalid provider event type");
  if (!Number.isSafeInteger(value.providerTimestamp) || value.providerTimestamp <= 0) throw new TypeError("Invalid provider timestamp");
  if (value.eventType === "outgoingMessageStatus" && (typeof value.providerStatus !== "string" || !value.providerStatus)) throw new TypeError("Status event requires providerStatus");
  if (value.eventType === "incomingMessageReceived" && value.providerStatus !== null) throw new TypeError("Message event cannot have providerStatus");
  for (const key of ["ownerUserId","conversationId","payloadId"]) if (value[key] !== null && value[key] !== undefined && typeof value[key] !== "string") throw new TypeError("Invalid " + key);
  assertUtcTimestamp(value.receivedAt, "inboundEvent.receivedAt");
  return Object.freeze({ ...value });
}
