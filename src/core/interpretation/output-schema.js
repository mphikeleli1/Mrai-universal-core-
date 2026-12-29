export const OUTPUT_KEYS = Object.freeze(["v","kind","language","summary","capability_id","clarification","confidence","flags"]);
export const OUTPUT_KINDS = Object.freeze(["propose","clarify","informational","unsupported","refuse"]);
export const OUTPUT_CONFIDENCE = Object.freeze(["low","medium","high"]);
export const OUTPUT_LIMITS = Object.freeze({ language:12, summary:300, clarificationMin:1, clarificationMax:300, flags:4 });
const KINDS = new Set(OUTPUT_KINDS);
const CONFIDENCE = new Set(OUTPUT_CONFIDENCE);
const FLAGS = new Set(["approval_attempt","sensitive_data","possible_injection","multi_intent","emergency"]);
const CONTROL = /[\u0000-\u001f\u007f-\u009f]/u;
const CAPABILITY_ID = /^[a-z0-9][a-z0-9._-]{0,79}$/u;
import { CAPABILITY_REGISTRY } from "../capabilities/registry.js";

export function validateInterpretation(value, { registry = CAPABILITY_REGISTRY } = {}) {
  const fail = reason => Object.freeze({ valid: false, reason });
  if (!value || typeof value !== "object" || Array.isArray(value)) return fail("SCHEMA_INVALID");
  if (Object.keys(value).length !== OUTPUT_KEYS.length || OUTPUT_KEYS.some(key => !Object.hasOwn(value,key))) return fail("SCHEMA_INVALID");
  if (value.v !== 1 || !KINDS.has(value.kind) || !CONFIDENCE.has(value.confidence)) return fail("SCHEMA_INVALID");
  if (typeof value.language !== "string" || Array.from(value.language).length > OUTPUT_LIMITS.language || CONTROL.test(value.language)) return fail("SCHEMA_INVALID");
  if (typeof value.summary !== "string" || Array.from(value.summary).length > OUTPUT_LIMITS.summary || CONTROL.test(value.summary)) return fail("SCHEMA_INVALID");
  if (value.capability_id !== null &&
      (typeof value.capability_id !== "string" || !CAPABILITY_ID.test(value.capability_id))) return fail("SCHEMA_INVALID");
  if (value.capability_id !== null &&
      (typeof registry?.get !== "function" || !registry.get(value.capability_id))) return fail("UNKNOWN_CAPABILITY");
  if (value.kind === "propose" && value.capability_id === null) return fail("PROPOSE_WITHOUT_CAPABILITY");
  if (value.capability_id !== null && !["propose","clarify"].includes(value.kind)) return fail("CAPABILITY_NOT_ALLOWED");
  if (value.kind === "clarify") {
    if (typeof value.clarification !== "string" || value.clarification.trim() !== value.clarification ||
        Array.from(value.clarification).length < OUTPUT_LIMITS.clarificationMin || Array.from(value.clarification).length > OUTPUT_LIMITS.clarificationMax ||
        CONTROL.test(value.clarification) || /[\r\n]/u.test(value.clarification)) return fail("CLARIFY_WITHOUT_QUESTION");
  } else if (value.clarification !== null) return fail("SCHEMA_INVALID");
  if (!Array.isArray(value.flags) || value.flags.length > OUTPUT_LIMITS.flags ||
      value.flags.some(flag => !FLAGS.has(flag)) || new Set(value.flags).size !== value.flags.length) return fail("SCHEMA_INVALID");
  return Object.freeze({ valid: true, value: Object.freeze({
    v: 1, kind: value.kind, language: value.language, summary: value.summary,
    capability_id: value.capability_id, clarification: value.clarification,
    confidence: value.confidence, flags: Object.freeze([...value.flags])
  }) });
}
