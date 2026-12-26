import { assertKnownFields, assertUtcTimestamp } from "./index.js";

export function outboundMessageContract(value) {
  assertKnownFields(value, [
    "outboundMessageId","conversationId","ownerUserId","payloadId","idempotencyKey",
    "deliveryClass","status","createdAt","recipient","text"
  ], "outbound message");
  for (const key of ["outboundMessageId","conversationId","ownerUserId","payloadId","idempotencyKey","deliveryClass","status","createdAt"]) {
    if (value[key] === undefined || value[key] === null || value[key] === "") throw new TypeError("Outbound message missing " + key);
  }
  if (!["session","template"].includes(value.deliveryClass)) throw new TypeError("Invalid deliveryClass");
  if (!["PENDING","SENDING","SENT_ACCEPTED","FAILED_FINAL","UNKNOWN"].includes(value.status)) throw new TypeError("Invalid outbound status");
  if (value.recipient !== undefined && (typeof value.recipient !== "string" || !value.recipient)) throw new TypeError("Invalid ephemeral recipient");
  if (value.text !== undefined && typeof value.text !== "string") throw new TypeError("Invalid ephemeral text");
  assertUtcTimestamp(value.createdAt, "outboundMessage.createdAt");
  return Object.freeze({ ...value });
}
