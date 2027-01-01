const OPERATIONS = Object.freeze(["READ", "UPDATE", "DELETE", "REQUEST_APPLICATION_APPROVAL", "APPROVE_APPLICATION"]);

/**
 * Core-side owner guard for Jobs records.
 *
 * authenticatedOwnerUserId MUST come from the shared ingress route after its
 * HMAC lookup and active-identity check. Never pass a phone number, AI field,
 * message text, or caller-supplied owner ID here.
 *
 * This is a pure policy evaluator, not authentication or persistence. Runtime
 * integration must obtain the authenticated owner from the trusted Core path.
 */
export function evaluateJobsOwnerAccess(input) {
  if (!input || typeof input !== "object" || Array.isArray(input) ||
      (Object.getPrototypeOf(input) !== Object.prototype && Object.getPrototypeOf(input) !== null)) {
    throw new TypeError("Jobs owner-access input is invalid");
  }
  const allowed = new Set(["authenticatedOwnerUserId", "recordOwnerUserId", "recordStatus", "operation"]);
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

  const { authenticatedOwnerUserId, recordOwnerUserId, recordStatus, operation } = input;
  if (typeof authenticatedOwnerUserId !== "string" || !authenticatedOwnerUserId.trim() ||
      typeof recordOwnerUserId !== "string" || !recordOwnerUserId.trim()) {
    throw new TypeError("Trusted owner identities are required");
  }
  if (recordStatus !== "ACTIVE" && recordStatus !== "DELETED" && recordStatus !== "SUSPENDED") {
    throw new TypeError("Jobs record status is invalid");
  }
  if (!OPERATIONS.includes(operation)) throw new TypeError("Jobs operation is invalid");

  if (authenticatedOwnerUserId !== recordOwnerUserId) {
    return Object.freeze({ allowed: false, reason: "OWNER_MISMATCH" });
  }
  if (recordStatus !== "ACTIVE") {
    return Object.freeze({ allowed: false, reason: "RECORD_NOT_ACTIVE" });
  }
  return Object.freeze({ allowed: true, reason: "OWNER_MATCH" });
}
