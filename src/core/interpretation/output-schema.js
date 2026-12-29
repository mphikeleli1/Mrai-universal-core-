export const OUTPUT_KEYS = Object.freeze(["v","kind","language","summary","capability_id","clarification","confidence","flags"]);
export const OUTPUT_KINDS = Object.freeze(["propose","clarify","informational","unsupported","refuse"]);
export const OUTPUT_CONFIDENCE = Object.freeze(["low","medium","high"]);
export const OUTPUT_LIMITS = Object.freeze({ language:12, summary:300, clarificationMin:1, clarificationMax:300, flags:4 });
const KINDS = new Set(OUTPUT_KINDS);
const CONFIDENCE = new Set(OUTPUT_CONFIDENCE);
const FLAGS = new Set(["approval_attempt","sensitive_data","possible_injection","multi_intent","emergency"]);
const CONTROL = /[\u0000-\u001f\u007f-\u009f]/u;
const CAPABILITY_ID = /^[a-z0-9][a-z0-9._-]{0,79}$/u;
import { CAPABILITY_CATALOGUE } from "../capabilities/catalogue.v1.js";

export function validateInterpretation(value, { registry = CAPABILITY_CATALOGUE } = {}) {
  const fail = (reason, detail = null) => Object.freeze({ valid: false, reason, ...(detail ? { detail } : {}) });
  if (!value || typeof value !== "object" || Array.isArray(value)) return fail("SCHEMA_INVALID", "V_OBJECT");
  if (Object.keys(value).length !== OUTPUT_KEYS.length || OUTPUT_KEYS.some(key => !Object.hasOwn(value,key))) return fail("SCHEMA_INVALID", "V_KEYS");
  if (value.v !== 1) return fail("SCHEMA_INVALID", "V_VERSION");
  if (!KINDS.has(value.kind)) return fail("SCHEMA_INVALID", "V_KIND");
  if (!CONFIDENCE.has(value.confidence)) return fail("SCHEMA_INVALID", "V_CONFIDENCE");
  if (typeof value.language !== "string" || Array.from(value.language).length > OUTPUT_LIMITS.language || CONTROL.test(value.language)) return fail("SCHEMA_INVALID", "V_LANGUAGE");
  if (typeof value.summary !== "string" || Array.from(value.summary).length > OUTPUT_LIMITS.summary || CONTROL.test(value.summary)) return fail("SCHEMA_INVALID", "V_SUMMARY");
  if (value.capability_id !== null &&
      (typeof value.capability_id !== "string" || !CAPABILITY_ID.test(value.capability_id))) return fail("SCHEMA_INVALID", "V_CAPABILITY_TYPE");
  if (value.capability_id !== null &&
      (typeof registry?.get !== "function" || !registry.get(value.capability_id))) return fail("UNKNOWN_CAPABILITY");
  if (value.kind === "propose" && value.capability_id === null) return fail("PROPOSE_WITHOUT_CAPABILITY");
  if (value.capability_id !== null && !["propose","clarify","informational"].includes(value.kind)) return fail("CAPABILITY_NOT_ALLOWED");
  if (value.kind === "clarify") {
    if (typeof value.clarification !== "string" || value.clarification.trim() !== value.clarification ||
        Array.from(value.clarification).length < OUTPUT_LIMITS.clarificationMin || Array.from(value.clarification).length > OUTPUT_LIMITS.clarificationMax ||
        CONTROL.test(value.clarification) || /[\r\n]/u.test(value.clarification)) return fail("CLARIFY_WITHOUT_QUESTION", "V_CLARIFICATION");
  } else if (value.clarification !== null) return fail("SCHEMA_INVALID", "V_CLARIFICATION");
  if (!Array.isArray(value.flags) || value.flags.length > OUTPUT_LIMITS.flags ||
      value.flags.some(flag => !FLAGS.has(flag)) || new Set(value.flags).size !== value.flags.length) return fail("SCHEMA_INVALID", "V_FLAGS");
  return Object.freeze({ valid: true, value: Object.freeze({
    v: 1, kind: value.kind, language: value.language, summary: value.summary,
    capability_id: value.capability_id, clarification: value.clarification,
    confidence: value.confidence, flags: Object.freeze([...value.flags])
  }) });
}


export function classifyOutputEnvelope(raw) {
  if (typeof raw !== "string" || raw.trim() === "") return "empty";
  const text = raw.trim();
  try {
    const parsed = JSON.parse(text);
    return parsed !== null && typeof parsed === "object" && !Array.isArray(parsed) ? "other_unknown" : "not_object";
  } catch {}
  const objects = [];
  let depth = 0, start = -1, inString = false, escaped = false;
  for (let index = 0; index < text.length; index++) {
    const ch = text[index];
    if (inString) {
      if (escaped) escaped = false;
      else if (ch === "\\") escaped = true;
      else if (ch === '"') inString = false;
      continue;
    }
    if (ch === '"') { inString = true; continue; }
    if (ch === "{") { if (depth === 0) start = index; depth++; continue; }
    if (ch === "}" && depth > 0) {
      depth--;
      if (depth === 0 && start >= 0) { objects.push({start,end:index+1}); start = -1; }
    }
  }
  if (objects.length > 1) return "multiple_objects";
  if (objects.length === 0) {
    if (!text.includes("{")) return /^(?:\[|"|[+-]?(?:[0-9]|true\b|false\b|null\b))/u.test(text) ? "parse_error" : "no_brace";
    return "parse_error";
  }
  const object = objects[0];
  try { JSON.parse(text.slice(object.start,object.end)); } catch { return "parse_error"; }
  if (text.slice(0,object.start).trim()) return "text_before_json";
  if (text.slice(object.end).trim()) return "text_after_json";
  return "other_unknown";
}
