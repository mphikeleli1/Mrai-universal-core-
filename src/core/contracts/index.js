export { REASON_CODES } from "./reason-codes.js";

export const CONTRACT_VERSION = 1;
export const TASK_STATUSES = Object.freeze([
  "RECEIVED","CLARIFYING","READY_FOR_REVIEW","AWAITING_APPROVAL","APPROVED","EXECUTING",
  "PAUSED","OUTCOME_UNKNOWN","FAILED_RETRYABLE","NEEDS_HUMAN","COMPLETED","REJECTED",
  "FAILED_FINAL","CANCELLED","EXPIRED"
]);
export const INTENT_TYPES = Object.freeze([
  "CREATE_TASK","CLARIFY_TASK","READ_TASK","PAUSE_TASK","RESUME_TASK","SWITCH_TASK","CANCEL_TASK"
]);
export const RULEBOOK_STATUSES = Object.freeze(["active","draft","retired"]);
export const CAPABILITY_STATUSES = Object.freeze(["available","preparation_only","not_configured","retired"]);
export const UTC_TIMESTAMP = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/;
export function assertUtcTimestamp(value, label="timestamp") {
  if (typeof value !== "string" || !UTC_TIMESTAMP.test(value) || !Number.isFinite(Date.parse(value)) || new Date(Date.parse(value)).toISOString() !== value) {
    throw new TypeError(label + " must be a valid UTC timestamp with milliseconds");
  }
  return value;
}
export function taskEventPayloadContract(value) {
  assertKnownFields(value, ["interpretationId","reason"], "task event payload");
  if (value.interpretationId !== undefined &&
      (typeof value.interpretationId !== "string" ||
       !/^[A-Za-z0-9][A-Za-z0-9._:-]{0,127}$/.test(value.interpretationId))) {
    throw new TypeError("task event interpretationId must be a bounded opaque identifier");
  }
  if (value.reason !== undefined && value.reason !== "CLARIFICATION_EXPIRED") {
    throw new TypeError("task event reason is not an approved fixed code");
  }
  if (value.interpretationId !== undefined && value.reason !== undefined) {
    throw new TypeError("task event payload may contain only one approved field");
  }
  return Object.freeze({
    ...(value.interpretationId === undefined ? {} : { interpretationId:value.interpretationId }),
    ...(value.reason === undefined ? {} : { reason:value.reason })
  });
}

export function assertKnownFields(value, allowed, label="input") {
  if (!value || typeof value !== "object" || Array.isArray(value) ||
      (Object.getPrototypeOf(value) !== Object.prototype && Object.getPrototypeOf(value) !== null)) {
    throw new TypeError(label + " must be a plain object");
  }
  for (const key of Object.keys(value)) {
    if (!allowed.includes(key)) throw Object.assign(new TypeError("Unknown field: " + key), { code: "UNKNOWN_FIELD" });
  }
  return value;
}
function required(value, keys, label) {
  for (const key of keys) if (value[key] === undefined || value[key] === null || value[key] === "") {
    throw new TypeError(label + " missing " + key);
  }
}
export function identityContract(value) {
  assertKnownFields(value, ["userId","lookupHash","lookupKeyId","status","createdAt","updatedAt","version"], "identity");
  required(value, ["userId","lookupHash","lookupKeyId","status","createdAt","updatedAt","version"], "identity");
  if (!["active","suspended","closed"].includes(value.status) || !Number.isSafeInteger(value.version) || value.version < 1) throw new TypeError("Invalid identity");
  assertUtcTimestamp(value.createdAt, "identity.createdAt"); assertUtcTimestamp(value.updatedAt, "identity.updatedAt");
  return Object.freeze({ ...value });
}
export function taskContract(value) {
  assertKnownFields(value, ["taskId","ownerUserId","status","createdAt","updatedAt","version","planHash"], "task");
  required(value, ["taskId","ownerUserId","status","createdAt","updatedAt","version"], "task");
  if (!TASK_STATUSES.includes(value.status) || !Number.isSafeInteger(value.version) || value.version < 1) throw new TypeError("Invalid task");
  assertUtcTimestamp(value.createdAt, "task.createdAt"); assertUtcTimestamp(value.updatedAt, "task.updatedAt");
  if (value.planHash !== undefined && value.planHash !== null && typeof value.planHash !== "string") throw new TypeError("Invalid task plan hash");
  return Object.freeze({ ...value });
}
export function intentProposalContract(value) {
  assertKnownFields(value, ["intent","taskId","parameters","confidence","clarification"], "intent proposal");
  required(value, ["intent"], "intent proposal");
  if (!INTENT_TYPES.includes(value.intent)) throw new TypeError("Unknown intent");
  if (value.confidence !== undefined && (!Number.isFinite(value.confidence) || value.confidence < 0 || value.confidence > 1)) throw new TypeError("Invalid confidence");
  if (value.parameters !== undefined && (!value.parameters || typeof value.parameters !== "object" || Array.isArray(value.parameters) || Object.getPrototypeOf(value.parameters) !== Object.prototype)) throw new TypeError("Invalid parameters");
  if (value.clarification !== undefined && typeof value.clarification !== "string") throw new TypeError("Invalid clarification");
  return Object.freeze({ ...value });
}
export function rulebookContract(value) {
  assertKnownFields(value, ["rulebookId","version","jurisdiction","status","contentHash"], "rulebook");
  required(value, ["rulebookId","version","jurisdiction","status","contentHash"], "rulebook");
  if (!RULEBOOK_STATUSES.includes(value.status)) throw new TypeError("Invalid rulebook");
  return Object.freeze({ ...value });
}
export function capabilityContract(value) {
  assertKnownFields(value, ["capabilityId","version","status","inputSchemaHash","outputSchemaHash"], "capability");
  required(value, ["capabilityId","version","status","inputSchemaHash","outputSchemaHash"], "capability");
  if (!CAPABILITY_STATUSES.includes(value.status)) throw new TypeError("Invalid capability");
  return Object.freeze({ ...value });
}
export function approvalContract(value) {
  assertKnownFields(value, ["approvalId","taskId","ownerUserId","planHash","requestNonce","presentedSummaryHash","status","createdAt","expiresAt"], "approval");
  required(value, ["approvalId","taskId","ownerUserId","planHash","requestNonce","presentedSummaryHash","status","createdAt","expiresAt"], "approval");
  if (!["pending","approved","rejected","superseded","expired"].includes(value.status)) throw new TypeError("Invalid approval");
  assertUtcTimestamp(value.createdAt, "approval.createdAt"); assertUtcTimestamp(value.expiresAt, "approval.expiresAt");
  if (Date.parse(value.expiresAt) <= Date.parse(value.createdAt)) throw new TypeError("Approval expiry must follow creation");
  return Object.freeze({ ...value });
}
