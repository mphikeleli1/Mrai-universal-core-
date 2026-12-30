/**
 * Government Services descriptor and rulebook contracts.
 *
 * Pure validation only: this module performs no I/O, routing, interpretation,
 * persistence, consent, approval, task transition, or execution.
 */
export const GOVERNMENT_SERVICE_CONTRACT_VERSION = "2.2";

export const GOVERNMENT_SERVICE_WORKFLOW_KINDS = Object.freeze([
  "guidance_only",
  "prepare_and_self_submit",
  "appointment_or_in_person",
  "status_tracking",
  "partner_integration"
]);

export const GOVERNMENT_SERVICE_OUTCOME_TYPES = Object.freeze([
  "PREPARATION_COMPLETED",
  "SUBMISSION_CONFIRMED",
  "OUTCOME_CONFIRMED"
]);

export const GOVERNMENT_SERVICE_FIELD_TYPES = Object.freeze(["choice", "date", "integer", "free_text"]);
export const GOVERNMENT_SERVICE_FIELD_VALIDATORS = Object.freeze({
  choice: "validate_choice_selection",
  date: "parse_iso_date",
  integer: "parse_safe_integer",
  free_text: "store_sealed_user_text"
});

const WORKFLOWS = new Set(GOVERNMENT_SERVICE_WORKFLOW_KINDS);
const OUTCOMES = new Set(GOVERNMENT_SERVICE_OUTCOME_TYPES);
const FIELD_TYPES = new Set(GOVERNMENT_SERVICE_FIELD_TYPES);
const FIELD_KEY = /^[a-z][a-z0-9_]{0,39}$/u;
const OPTION_ID = /^[a-z0-9_]{1,40}$/u;
const RISK_CLASSES = new Set(["low", "medium", "high", "regulated"]);
const VERIFICATION_KINDS = new Set([
  "official_reference_check",
  "authority_response",
  "signed_document_verification"
]);
const ID = /^[a-z][a-z0-9._-]{0,79}$/u;
const RULEBOOK_VERSION = /^[1-9][0-9]*\.[0-9]+(?:\.[0-9]+)?$/u;
const hasOwn = (value, key) => Object.hasOwn(value, key);
// Contract inputs must be inert data. Inspect property descriptors without
// reading properties, so getters cannot execute during validation or copying.
const hasOnlyDataProperties = value => {
  if (value === null || (typeof value !== "object" && typeof value !== "function")) return false;
  return Reflect.ownKeys(value).every(key => {
    const descriptor = Object.getOwnPropertyDescriptor(value, key);
    return descriptor !== undefined && hasOwn(descriptor, "value") &&
      !hasOwn(descriptor, "get") && !hasOwn(descriptor, "set");
  });
};
const isDataArray = value => {
  if (!Array.isArray(value)) return false;
  const keys = Reflect.ownKeys(value);
  const length = value.length;
  if (!Number.isSafeInteger(length) || length < 0 || keys.length !== length + 1) return false;
  return keys.every(key => {
    if (key === "length") {
      const descriptor = Object.getOwnPropertyDescriptor(value, key);
      return descriptor !== undefined && hasOwn(descriptor, "value") &&
        !hasOwn(descriptor, "get") && !hasOwn(descriptor, "set");
    }
    if (typeof key !== "string" || !/^(0|[1-9][0-9]*)$/u.test(key)) return false;
    const index = Number(key);
    if (!Number.isSafeInteger(index) || index >= length || String(index) !== key) return false;
    const descriptor = Object.getOwnPropertyDescriptor(value, key);
    return descriptor !== undefined && hasOwn(descriptor, "value") &&
      !hasOwn(descriptor, "get") && !hasOwn(descriptor, "set");
  });
};
const isRecord = value => value !== null && typeof value === "object" &&
  !Array.isArray(value) && Object.getPrototypeOf(value) === Object.prototype &&
  hasOnlyDataProperties(value);
const exactKeys = (value, keys) => isRecord(value) &&
  Reflect.ownKeys(value).every(key => typeof key === "string" && keys.includes(key)) &&
  keys.every(key => hasOwn(value, key));
const uniqueList = (value, predicate, max = 40) => isDataArray(value) &&
  value.length <= max && value.every(predicate) && new Set(value).size === value.length;
const MAX_RULEBOOK_PARAMETERS_BYTES = 16 * 1024;
const MAX_RULEBOOK_PARAMETERS_DEPTH = 5;
function isBoundedJsonData(value, depth = 0, ancestors = new Set()) {
  if (depth > MAX_RULEBOOK_PARAMETERS_DEPTH) return false;
  if (value === null || typeof value === "string" || typeof value === "boolean") return true;
  if (typeof value === "number") return Number.isFinite(value);
  if (typeof value !== "object" || ancestors.has(value)) return false;
  if (!Array.isArray(value) && !isRecord(value)) return false;
  if (Array.isArray(value) && !isDataArray(value)) return false;
  ancestors.add(value);
  if (!Array.isArray(value) && !Reflect.ownKeys(value).every(key => typeof key === "string")) {
    ancestors.delete(value);
    return false;
  }
  const values = Array.isArray(value) ? value : Reflect.ownKeys(value).map(key => value[key]);
  const valid = values.every(item => isBoundedJsonData(item, depth + 1, ancestors));
  ancestors.delete(value);
  return valid;
}
function cloneFrozenJsonData(value) {
  if (Array.isArray(value)) return Object.freeze(value.map(cloneFrozenJsonData));
  if (value !== null && typeof value === "object") {
    const copy = {};
    for (const key of Reflect.ownKeys(value)) Object.defineProperty(copy, key, {
      value: cloneFrozenJsonData(value[key]), enumerable: true, writable: false, configurable: false
    });
    return Object.freeze(copy);
  }
  return value;
}
function validateRulebookParameters(value) {
  if (!isRecord(value) || !isBoundedJsonData(value)) return false;
  let encoded;
  try { encoded = JSON.stringify(value); } catch { return false; }
  return typeof encoded === "string" && new TextEncoder().encode(encoded).byteLength <= MAX_RULEBOOK_PARAMETERS_BYTES;
}
const code = value => typeof value === "string" && ID.test(value);
const validDate = value => {
  if (typeof value !== "string" || !/^\d{4}-\d{2}-\d{2}$/u.test(value)) return false;
  const [year, month, day] = value.split("-").map(Number);
  const date = new Date(Date.UTC(year, month - 1, day));
  return date.getUTCFullYear() === year && date.getUTCMonth() === month - 1 &&
    date.getUTCDate() === day;
};
const fail = reason => Object.freeze({ valid: false, reason });
const pass = value => Object.freeze({ valid: true, value: Object.freeze(value) });

function validateRequiredDetails(value) {
  if (!isDataArray(value) || value.length > 24) return false;
  const seen = new Set();
  for (const field of value) {
    if (!isRecord(field) || typeof field.key !== "string" || !FIELD_KEY.test(field.key) ||
        !FIELD_TYPES.has(field.type) || typeof field.required !== "boolean" ||
        typeof field.rule_input !== "boolean" || seen.has(field.key)) return false;
    const typeKeys = { choice: ["options"], date: ["min", "max"],
      integer: ["min", "max"], free_text: ["max_length"] }[field.type];
    if (!exactKeys(field, ["key", "type", "required", "rule_input", ...typeKeys])) return false;
    if (field.type === "free_text" && field.rule_input) return false;
    if (field.type === "choice") {
      if (!isDataArray(field.options) || field.options.length < 1 || field.options.length > 10) return false;
      const ids = new Set();
      for (const option of field.options) {
        if (!exactKeys(option, ["id", "label"]) || typeof option.id !== "string" ||
            !OPTION_ID.test(option.id) || ids.has(option.id) || typeof option.label !== "string" ||
            option.label.length < 1 || option.label.length > 24 ||
            /[\u0000-\u001f\u007f-\u009f]/u.test(option.label)) return false;
        ids.add(option.id);
      }
    } else if (field.type === "date") {
      if (hasOwn(field, "min") && !validDate(field.min)) return false;
      if (hasOwn(field, "max") && !validDate(field.max)) return false;
      if (hasOwn(field, "min") && hasOwn(field, "max") && field.min > field.max) return false;
    } else if (field.type === "integer") {
      if (hasOwn(field, "min") && !Number.isSafeInteger(field.min)) return false;
      if (hasOwn(field, "max") && !Number.isSafeInteger(field.max)) return false;
      if (hasOwn(field, "min") && hasOwn(field, "max") && field.min > field.max) return false;
    } else if (!Number.isSafeInteger(field.max_length) || field.max_length < 1 || field.max_length > 4000) return false;
    seen.add(field.key);
  }
  return true;
}
function validateVerificationMethods(value) {
  if (!isDataArray(value) || value.length > 20) return false;
  const ids = new Set();
  for (const method of value) {
    if (!exactKeys(method, ["id", "kind", "authority_id"]) ||
        !code(method.id) || !VERIFICATION_KINDS.has(method.kind) ||
        !code(method.authority_id) || ids.has(method.id)) return false;
    ids.add(method.id);
  }
  return true;
}

function validateRulebookRefs(value) {
  if (!isDataArray(value) || value.length > 20) return false;
  const refs = new Set();
  for (const ref of value) {
    if (!exactKeys(ref, ["id", "version"]) || !code(ref.id) ||
        typeof ref.version !== "string" || !RULEBOOK_VERSION.test(ref.version)) return false;
    const key = ref.id + "@" + ref.version;
    if (refs.has(key)) return false;
    refs.add(key);
  }
  return true;
}

function validateOutcomes(value, verificationMethods) {
  if (!isDataArray(value) || value.length < 1 || value.length > 3) return false;
  const methods = new Set(verificationMethods.map(method => method.id));
  const seen = new Set();
  for (const outcome of value) {
    if (!exactKeys(outcome, ["type", "verification_method_ids"]) ||
        !OUTCOMES.has(outcome.type) || seen.has(outcome.type) ||
        !uniqueList(outcome.verification_method_ids, code, 20)) return false;
    seen.add(outcome.type);
    if (outcome.type === "PREPARATION_COMPLETED") {
      if (outcome.verification_method_ids.length !== 0) return false;
    } else if (outcome.verification_method_ids.length === 0 ||
        outcome.verification_method_ids.some(id => !methods.has(id))) {
      return false;
    }
  }
  return seen.has("PREPARATION_COMPLETED");
}

/**
 * Validates v1 and v2 descriptors. v1 is deliberately normalised to
 * PREPARATION_COMPLETED only; it cannot imply submission or outcome
 * verification. v2 must declare every reachable outcome explicitly.
 */
export function validateGovernmentServiceDescriptor(descriptor) {
  if (!isRecord(descriptor) ||
      !["v1", "v2"].includes(descriptor.schema_version)) {
    return fail("GOV_SERVICE_DESCRIPTOR_VERSION_INVALID");
  }
  const isV1 = descriptor.schema_version === "v1";
  const keys = [
    "schema_version", "service_id", "authority_id", "jurisdiction",
    "risk_class", "workflow_kind", "required_details", "consent_scopes",
    "verification_methods", "rulebook_refs",
    ...(isV1 ? [] : ["outcomes"])
  ];
  if (!exactKeys(descriptor, keys)) return fail("GOV_SERVICE_DESCRIPTOR_SHAPE_INVALID");
  if (!code(descriptor.service_id) || !code(descriptor.authority_id) ||
      typeof descriptor.jurisdiction !== "string" ||
      !/^[A-Z]{2}$/u.test(descriptor.jurisdiction) ||
      !RISK_CLASSES.has(descriptor.risk_class) ||
      !WORKFLOWS.has(descriptor.workflow_kind)) {
    return fail("GOV_SERVICE_DESCRIPTOR_METADATA_INVALID");
  }
  if (!validateRequiredDetails(descriptor.required_details)) {
    return fail("GOV_SERVICE_REQUIRED_DETAILS_INVALID");
  }
  if (!uniqueList(descriptor.consent_scopes, code, 20)) {
    return fail("GOV_SERVICE_CONSENT_SCOPES_INVALID");
  }
  if (!validateVerificationMethods(descriptor.verification_methods)) {
    return fail("GOV_SERVICE_VERIFICATION_METHODS_INVALID");
  }
  if (descriptor.verification_methods.some(method =>
    method.authority_id !== descriptor.authority_id)) {
    return fail("GOV_SERVICE_VERIFICATION_AUTHORITY_MISMATCH");
  }
  if (!validateRulebookRefs(descriptor.rulebook_refs)) {
    return fail("GOV_SERVICE_RULEBOOK_REFS_INVALID");
  }

  const outcomes = isV1
    ? [{ type: "PREPARATION_COMPLETED", verification_method_ids: [] }]
    : descriptor.outcomes;
  if (!validateOutcomes(outcomes, descriptor.verification_methods)) {
    return fail("GOV_SERVICE_OUTCOMES_INVALID");
  }

  return pass({
    schema_version: descriptor.schema_version,
    service_id: descriptor.service_id,
    authority_id: descriptor.authority_id,
    jurisdiction: descriptor.jurisdiction,
    risk_class: descriptor.risk_class,
    workflow_kind: descriptor.workflow_kind,
    required_details: Object.freeze(descriptor.required_details.map(field => Object.freeze({ ...field, ...(field.options ? { options: Object.freeze(field.options.map(option => Object.freeze({ ...option }))) } : {}) }))),
    consent_scopes: Object.freeze([...descriptor.consent_scopes]),
    verification_methods: Object.freeze(descriptor.verification_methods.map(method => Object.freeze({ ...method }))),
    rulebook_refs: Object.freeze(descriptor.rulebook_refs.map(ref => Object.freeze({ ...ref }))),
    outcomes: Object.freeze(outcomes.map(outcome => Object.freeze({
      type: outcome.type,
      verification_method_ids: Object.freeze([...outcome.verification_method_ids])
    })))
  });
}

/**
 * Validates declarative rulebook metadata only. Evaluator ids are references,
 * not executable code, and are not resolved or invoked here.
 */
export function validateGovernmentServiceRulebook(rulebook) {
  if (!isRecord(rulebook) || !["v1", "v2"].includes(rulebook.schema_version)) {
    return fail("GOV_SERVICE_RULEBOOK_SHAPE_INVALID");
  }
  const isV1 = rulebook.schema_version === "v1";
  const keys = [
    "schema_version", "rulebook_id", "service_id", "authority_id",
    "jurisdiction", "version", "source_url", "source_authority",
    "effective_from", "reviewed_at", "review_expires", "evaluator_ids",
    ...(isV1 ? [] : ["parameters"])
  ];
  if (!exactKeys(rulebook, keys)) return fail("GOV_SERVICE_RULEBOOK_SHAPE_INVALID");
  if (!isV1 && !validateRulebookParameters(rulebook.parameters)) {
    return fail("GOV_SERVICE_RULEBOOK_PARAMETERS_INVALID");
  }
  if (!code(rulebook.rulebook_id) || !code(rulebook.service_id) ||
      !code(rulebook.authority_id) ||
      typeof rulebook.jurisdiction !== "string" || !/^[A-Z]{2}$/u.test(rulebook.jurisdiction) ||
      typeof rulebook.version !== "string" || !RULEBOOK_VERSION.test(rulebook.version) ||
      typeof rulebook.source_authority !== "string" ||
      rulebook.source_authority.length < 1 || rulebook.source_authority.length > 160 ||
      /[\u0000-\u001f\u007f-\u009f]/u.test(rulebook.source_authority)) {
    return fail("GOV_SERVICE_RULEBOOK_METADATA_INVALID");
  }
  let source;
  try {
    source = new URL(rulebook.source_url);
  } catch {
    return fail("GOV_SERVICE_RULEBOOK_SOURCE_INVALID");
  }
  if (source.protocol !== "https:" || !source.hostname || source.username || source.password) {
    return fail("GOV_SERVICE_RULEBOOK_SOURCE_INVALID");
  }
  if (![rulebook.effective_from, rulebook.reviewed_at, rulebook.review_expires].every(validDate) ||
      rulebook.effective_from > rulebook.reviewed_at ||
      rulebook.reviewed_at > rulebook.review_expires) {
    return fail("GOV_SERVICE_RULEBOOK_DATES_INVALID");
  }
  if (!uniqueList(rulebook.evaluator_ids, code, 40)) {
    return fail("GOV_SERVICE_RULEBOOK_EVALUATORS_INVALID");
  }
  return pass({
    schema_version: rulebook.schema_version,
    parameters: cloneFrozenJsonData(isV1 ? {} : rulebook.parameters),
    rulebook_id: rulebook.rulebook_id,
    service_id: rulebook.service_id,
    authority_id: rulebook.authority_id,
    jurisdiction: rulebook.jurisdiction,
    version: rulebook.version,
    source_url: source.href,
    source_authority: rulebook.source_authority,
    effective_from: rulebook.effective_from,
    reviewed_at: rulebook.reviewed_at,
    review_expires: rulebook.review_expires,
    evaluator_ids: Object.freeze([...rulebook.evaluator_ids])
  });
}
