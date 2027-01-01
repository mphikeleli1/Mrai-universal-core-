const STEPS = Object.freeze([
  ["nameProvided", "name"],
  ["workHistoryComplete", "work_history"],
  ["educationComplete", "education"],
  ["skillsComplete", "skills"]
]);

/**
 * Return the next CV-intake stage from Core-owned completion flags.
 *
 * The helper returns stable stage identifiers only. It does not generate
 * wording, collect answers, mutate state, persist data or trigger actions.
 * An empty section is complete only when its explicit completion flag is true.
 */
export function getNextCvIntakeStep(progress = {}) {
  if (!progress || typeof progress !== "object" || Array.isArray(progress)) {
    throw new TypeError("CV intake progress has an invalid shape");
  }

  const prototype = Object.getPrototypeOf(progress);
  if (prototype !== Object.prototype && prototype !== null) {
    throw new TypeError("CV intake progress has an invalid shape");
  }

  const values = Object.create(null);
  for (const key of Reflect.ownKeys(progress)) {
    const descriptor = Object.getOwnPropertyDescriptor(progress, key);
    if (typeof key !== "string" || !STEPS.some(([field]) => field === key) ||
        !descriptor || !descriptor.enumerable ||
        !Object.prototype.hasOwnProperty.call(descriptor, "value") ||
        typeof descriptor.value !== "boolean") {
      throw new TypeError("CV intake progress has an invalid shape");
    }
    values[key] = descriptor.value;
  }

  for (const [field, step] of STEPS) {
    if (values[field] !== true) return step;
  }
  return "review";
}
