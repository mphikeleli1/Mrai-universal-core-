import { isAuthenticatedChannelIdentityContext } from "../channel/ingress-orchestrator.js";
import { isVerifiedPersistedJobsEventProof } from "./persisted-event-authority.js";

const OPERATIONS = Object.freeze(["READ", "UPDATE", "DELETE", "REQUEST_APPLICATION_APPROVAL", "APPROVE_APPLICATION"]);

/**
 * Core-side owner guard for Jobs records.
 *
 * identityContext must be the opaque context issued by the shared ingress
 * after HMAC route lookup, active identity verification and successful
 * inbound persistence. A phone number, AI field, message text, raw owner ID
 * or caller-created object is not an authenticated identity.
 *
 * This is a pure policy evaluator, not persistence. Every Jobs repository
 * operation must call it using the trusted context returned by ingress.
 */
export function evaluateJobsOwnerAccess(input) {
  if (!input || typeof input !== "object" || Array.isArray(input) ||
      (Object.getPrototypeOf(input) !== Object.prototype && Object.getPrototypeOf(input) !== null)) {
    throw new TypeError("Jobs owner-access input is invalid");
  }
  const allowed = new Set(["identityContext", "recordOwnerUserId", "recordStatus", "operation"]);
  for (const key of Reflect.ownKeys(input)) {
    const descriptor = Object.getOwnPropertyDescriptor(input, key);
    if (typeof key !== "string" || !allowed.has(key) || !descriptor ||
        !descriptor.enumerable || !Object.prototype.hasOwnProperty.call(descriptor, "value")) {
      throw new TypeError("Jobs owner-access input has an unexpected field");
    }
  }
  for (const key of allowed) if (!Object.hasOwn(input, key)) {
    throw new TypeError("Jobs owner-access input is missing " + key);
  }

  const { identityContext, recordOwnerUserId, recordStatus, operation } = input;
  if (!isAuthenticatedChannelIdentityContext(identityContext) && !isVerifiedPersistedJobsEventProof(identityContext)) {
    throw new TypeError("A trusted ingress identity context is required");
  }
  if (typeof recordOwnerUserId !== "string" || !recordOwnerUserId.trim()) {
    throw new TypeError("Record owner identity is required");
  }
  if (!["ACTIVE", "PAUSED", "CLOSED"].includes(recordStatus)) {
    throw new TypeError("Jobs record status is invalid");
  }
  if (!OPERATIONS.includes(operation)) throw new TypeError("Jobs operation is invalid");

  if (identityContext.ownerUserId !== recordOwnerUserId) {
    return Object.freeze({ allowed: false, reason: "OWNER_MISMATCH" });
  }
  if (recordStatus !== "ACTIVE") {
    return Object.freeze({ allowed: false, reason: "RECORD_NOT_ACTIVE" });
  }
  return Object.freeze({ allowed: true, reason: "OWNER_MATCH" });
}
