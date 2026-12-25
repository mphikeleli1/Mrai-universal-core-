import { assertKnownFields, assertUtcTimestamp } from "./index.js";
export function conversationContract(value) {
  assertKnownFields(value, ["conversationId","ownerUserId","channel","createdAt","updatedAt","status"], "conversation");
  for (const key of ["conversationId","ownerUserId","channel","createdAt","updatedAt","status"]) {
    if (!value[key]) throw new TypeError("Conversation missing " + key);
  }
  if (!["whatsapp","web","system"].includes(value.channel) || !["active","closed"].includes(value.status)) {
    throw new TypeError("Invalid conversation");
  }
  assertUtcTimestamp(value.createdAt, "conversation.createdAt");
  assertUtcTimestamp(value.updatedAt, "conversation.updatedAt");
  return Object.freeze({ ...value });
}
