import { assertKnownFields, assertUtcTimestamp } from "./index.js";

export const OUTBOUND_MESSAGE_TYPES = Object.freeze(["text","buttons","list","file","template"]);
export const OUTBOUND_MESSAGE_STATUSES = Object.freeze(["queued","sent","delivered","read","failed","outcome_unknown"]);
export function outboundMessageContract(value) {
  assertKnownFields(value, ["outboundMessageId","clientMessageId","conversationId","taskId","messageType","payloadRef","providerMessageId","requestHash","providerAttemptStartedAt","status","reconciliationAttempts","reconciledAt","createdAt","sentAt","lastErrorCode"], "outbound message");
  for (const key of ["outboundMessageId","clientMessageId","conversationId","messageType","requestHash","status","createdAt"]) {
    if (typeof value[key] !== "string" || !value[key]) throw new TypeError("Outbound message missing " + key);
  }
  if (!OUTBOUND_MESSAGE_TYPES.includes(value.messageType) || !OUTBOUND_MESSAGE_STATUSES.includes(value.status)) throw new TypeError("Invalid outbound message");
  if (!Number.isSafeInteger(value.reconciliationAttempts ?? 0) || (value.reconciliationAttempts ?? 0) < 0) throw new TypeError("Invalid reconciliation attempts");
  assertUtcTimestamp(value.createdAt, "outboundMessage.createdAt");
  if (value.sentAt) assertUtcTimestamp(value.sentAt, "outboundMessage.sentAt");
  if (value.reconciledAt) assertUtcTimestamp(value.reconciledAt, "outboundMessage.reconciledAt");
  return Object.freeze({ reconciliationAttempts:0, ...value });
}
