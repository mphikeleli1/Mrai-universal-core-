import { assertKnownFields, assertUtcTimestamp } from "./index.js";
export const INBOUND_MESSAGE_TYPES = Object.freeze(["text","voice","photo","document","link","button_reply","list_reply","unsupported"]);
export function inboundEventContract(value) {
  assertKnownFields(value,["inboundEventId","provider","providerMessageId","channelIdentityId","conversationId","messageType","payloadRef","mediaRef","mediaMimeType","mediaSizeBytes","mediaFileName","mediaStatus","status","dedupStatus","receivedAt","normalizedAt","failureCode"],"inbound event");
  for(const key of ["inboundEventId","provider","providerMessageId","channelIdentityId","conversationId","messageType","receivedAt"]) if(typeof value[key]!=="string" || !value[key]) throw new TypeError("Inbound event missing "+key);
  if(!["green-api","meta-cloud-api"].includes(value.provider) || !INBOUND_MESSAGE_TYPES.includes(value.messageType)) throw new TypeError("Unsupported inbound event");
  if(value.mediaSizeBytes!==undefined && value.mediaSizeBytes!==null && (!Number.isSafeInteger(value.mediaSizeBytes)||value.mediaSizeBytes<0)) throw new TypeError("Invalid media size");
  if(value.mediaStatus!==undefined && !["not_applicable","refused_pending_scanner"].includes(value.mediaStatus)) throw new TypeError("Invalid media status");
  if(value.dedupStatus!==undefined && value.dedupStatus!=="new") throw new TypeError("New inbound event cannot be marked duplicate");
  assertUtcTimestamp(value.receivedAt,"inboundEvent.receivedAt"); if(value.normalizedAt) assertUtcTimestamp(value.normalizedAt,"inboundEvent.normalizedAt");
  if(["text","link","button_reply","list_reply"].includes(value.messageType) && !value.payloadRef) throw new TypeError("Non-media message requires a protected payload reference");
  if(["voice","photo","document"].includes(value.messageType) && (value.mediaStatus!=="refused_pending_scanner" || !value.mediaRef || value.payloadRef)) throw new TypeError("Media must be refused pending scanner and never stored");
  return Object.freeze({dedupStatus:"new",status:"received",...value});
}
