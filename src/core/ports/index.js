export const PORT_NAMES = Object.freeze([
  "taskRepository","identityRepository","approvalRepository","idempotencyRepository",
  "protectedPayloadRepository","clock","idGenerator","hmac","sealer","keyProvider"
]);
export function requirePort(value, name, methods) {
  if (!value || methods.some(method => typeof value[method] !== "function")) {
    throw new TypeError("Port " + name + " is incomplete");
  }
  return value;
}
export function utcTimestamp(clock) {
  const value = clock?.now?.();
  if (typeof value !== "string" || !/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/.test(value) ||
      !Number.isFinite(Date.parse(value)) || new Date(Date.parse(value)).toISOString() !== value) {
    throw new TypeError("Clock must return a valid canonical UTC timestamp");
  }
  return value;
}
