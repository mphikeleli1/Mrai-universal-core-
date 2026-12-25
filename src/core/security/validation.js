export function requirePlainObject(value, label = "input") {
  if (value === null || typeof value !== "object" || Array.isArray(value)) {
    throw new TypeError(`${label} must be an object`);
  }
  const prototype = Object.getPrototypeOf(value);
  if (prototype !== Object.prototype && prototype !== null) {
    throw new TypeError(`${label} must be a plain object`);
  }
  return value;
}

export function requireNonEmptyString(value, label = "value", maxLength = 4096) {
  if (!Number.isSafeInteger(maxLength) || maxLength < 1) {
    throw new TypeError("maxLength must be a positive safe integer");
  }
  if (typeof value !== "string" || value.trim().length === 0 || value.length > maxLength) {
    throw new TypeError(`${label} must be a non-empty string within the allowed length`);
  }
  return value.trim();
}
