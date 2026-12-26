import { assertKnownFields, assertUtcTimestamp } from "./index.js";

export function deliveryEvidenceContract(value) {
  assertKnownFields(value, [
    "evidenceId","channel","providerMessageId","providerStatus","outboundMessageId","conversationId","receivedAt"
  ], "delivery evidence");
  for (const key of ["evidenceId","channel","providerMessageId","providerStatus","receivedAt"]) {
    if (value[key] === undefined || value[key] === null || value[key] === "") throw new TypeError("Delivery evidence missing " + key);
  }
  if (value.channel !== "whatsapp") throw new TypeError("Invalid evidence channel");
  for (const key of ["outboundMessageId","conversationId"]) if (value[key] !== null && value[key] !== undefined && typeof value[key] !== "string") throw new TypeError("Invalid " + key);
  if ((value.outboundMessageId == null) !== (value.conversationId == null)) throw new TypeError("Evidence match must bind both outbound message and conversation");
  assertUtcTimestamp(value.receivedAt, "deliveryEvidence.receivedAt");
  return Object.freeze({ ...value });
}
