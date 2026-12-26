const KINDS = new Set(["propose","clarify","informational","unsupported","refuse"]);
const CONFIDENCE = new Set(["low","medium","high"]);
const FLAGS = new Set(["approval_attempt","sensitive_data","possible_injection","multi_intent","emergency"]);
const CONTROL = /[\u0000-\u001f\u007f-\u009f]/u;

export function validateInterpretation(value) {
  const fail = reason => Object.freeze({ valid: false, reason });
  if (!value || typeof value !== "object" || Array.isArray(value)) return fail("SCHEMA_INVALID");
  const keys = ["v","kind","language","summary","capability_id","clarification","confidence","flags"];
  if (Object.keys(value).length !== keys.length || keys.some(key => !Object.hasOwn(value,key))) return fail("SCHEMA_INVALID");
  if (value.v !== 1 || !KINDS.has(value.kind) || !CONFIDENCE.has(value.confidence)) return fail("SCHEMA_INVALID");
  if (typeof value.language !== "string" || Array.from(value.language).length > 12 || CONTROL.test(value.language)) return fail("SCHEMA_INVALID");
  if (typeof value.summary !== "string" || Array.from(value.summary).length > 300 || CONTROL.test(value.summary)) return fail("SCHEMA_INVALID");
  if (value.capability_id !== null) return fail("UNKNOWN_CAPABILITY");
  if (value.kind === "propose") return fail("PROPOSE_WITHOUT_CAPABILITY");
  if (value.kind === "clarify") {
    if (typeof value.clarification !== "string" || value.clarification.trim() !== value.clarification ||
        Array.from(value.clarification).length < 1 || Array.from(value.clarification).length > 300 ||
        CONTROL.test(value.clarification) || /[\r\n]/u.test(value.clarification)) return fail("CLARIFY_WITHOUT_QUESTION");
  } else if (value.clarification !== null) return fail("SCHEMA_INVALID");
  if (!Array.isArray(value.flags) || value.flags.length > 4 ||
      value.flags.some(flag => !FLAGS.has(flag)) || new Set(value.flags).size !== value.flags.length) return fail("SCHEMA_INVALID");
  return Object.freeze({ valid: true, value: Object.freeze({
    v: 1, kind: value.kind, language: value.language, summary: value.summary,
    capability_id: null, clarification: value.clarification,
    confidence: value.confidence, flags: Object.freeze([...value.flags])
  }) });
}
