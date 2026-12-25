import { assertKnownFields, assertUtcTimestamp } from "./index.js";

export function channelIdentityContract(value) {
  assertKnownFields(value, ["channelIdentityId","userId","channel","externalId","provider","assuranceLevel","verifiedAt","revokedAt","createdAt"], "channel identity");
  for (const key of ["channelIdentityId","userId","channel","externalId","provider","createdAt"]) {
    if (typeof value[key] !== "string" || !value[key]) throw new TypeError("Channel identity missing " + key);
  }
  if (value.channel !== "whatsapp" || !["green-api","meta-cloud-api"].includes(value.provider)) throw new TypeError("Unsupported channel identity");
  if (!/^\+[1-9]\d{7,14}$/.test(value.externalId)) throw new TypeError("WhatsApp number must be E.164");
  if (value.assuranceLevel !== undefined && value.assuranceLevel !== 1) throw new TypeError("WhatsApp channel control is assurance level 1");
  assertUtcTimestamp(value.createdAt, "channelIdentity.createdAt");
  if (value.verifiedAt) assertUtcTimestamp(value.verifiedAt, "channelIdentity.verifiedAt");
  if (value.revokedAt) assertUtcTimestamp(value.revokedAt, "channelIdentity.revokedAt");
  return Object.freeze({ assuranceLevel:1, ...value });
}
