/**
 * Pure Government Services rulebook resolution and evaluation.
 * No I/O, clock access, routing, persistence, or Core-service access.
 */
import {
  validateGovernmentServiceDescriptor,
  validateGovernmentServiceRulebook
} from "./government-service-contract.js";

const DATE = /^\d{4}-\d{2}-\d{2}$/u;
const MAX_OUTPUT_BYTES = 16 * 1024;
const MAX_OUTPUT_DEPTH = 5;
const hasOwn = (value, key) => Object.hasOwn(value, key);

function validUtcDate(value) {
  if (typeof value !== "string" || !DATE.test(value)) return false;
  const [year, month, day] = value.split("-").map(Number);
  const leap = year % 4 === 0 && (year % 100 !== 0 || year % 400 === 0);
  const days = [31, leap ? 29 : 28, 31, 30, 31, 30, 31, 31, 30, 31, 30, 31];
  return year >= 1 && month >= 1 && month <= 12 && day >= 1 && day <= days[month - 1];
}
function isSafeArray(value) {
  if (!Array.isArray(value)) return false;
  const keys = Reflect.ownKeys(value);
  if (keys.length !== value.length + 1) return false;
  return keys.every(key => {
    if (key === "length") return true;
    if (typeof key !== "string" || !/^(0|[1-9][0-9]*)$/u.test(key)) return false;
    const index = Number(key);
    const descriptor = Object.getOwnPropertyDescriptor(value, key);
    return Number.isSafeInteger(index) && index < value.length &&
      descriptor !== undefined && hasOwn(descriptor, "value");
  });
}
function isPlainDataRecord(value) {
  if (value === null || typeof value !== "object" || Array.isArray(value) ||
      Object.getPrototypeOf(value) !== Object.prototype) return false;
  return Reflect.ownKeys(value).every(key => {
    const descriptor = Object.getOwnPropertyDescriptor(value, key);
    return typeof key === "string" && descriptor !== undefined && hasOwn(descriptor, "value");
  });
}
function isBoundedData(value, depth = 0, ancestors = new Set()) {
  if (depth > MAX_OUTPUT_DEPTH) return false;
  if (value === null || typeof value === "string" || typeof value === "boolean") return true;
  if (typeof value === "number") return Number.isFinite(value);
  if (typeof value !== "object" || ancestors.has(value)) return false;
  if (Array.isArray(value) ? !isSafeArray(value) : !isPlainDataRecord(value)) return false;
  ancestors.add(value);
  const values = Array.isArray(value) ? value : Reflect.ownKeys(value).map(key => value[key]);
  const valid = values.every(item => isBoundedData(item, depth + 1, ancestors));
  ancestors.delete(value);
  return valid;
}
function freezeData(value) {
  if (Array.isArray(value)) return Object.freeze(value.map(freezeData));
  if (value !== null && typeof value === "object") {
    const copy = {};
    for (const key of Reflect.ownKeys(value)) Object.defineProperty(copy, key, {
      value: freezeData(value[key]), enumerable: true, writable: false, configurable: false
    });
    return Object.freeze(copy);
  }
  return value;
}
function boundedData(value) {
  if (!isBoundedData(value)) return false;
  let encoded;
  try { encoded = JSON.stringify(value); } catch { return false; }
  return typeof encoded === "string" && new TextEncoder().encode(encoded).byteLength <= MAX_OUTPUT_BYTES;
}
function unavailable(reason) {
  return Object.freeze({ status: "UNAVAILABLE", reason });
}
function safeRulebooks(rulebooks) {
  return isSafeArray(rulebooks) ? rulebooks.map(item => {
    const checked = validateGovernmentServiceRulebook(item);
    return checked.valid ? checked.value : null;
  }) : null;
}
function safeDescriptors(descriptors) {
  return isSafeArray(descriptors) ? descriptors.map(item => {
    const checked = validateGovernmentServiceDescriptor(item);
    return checked.valid ? checked.value : null;
  }) : null;
}
function deepEqualKeys(value, allowed) {
  return isPlainDataRecord(value) &&
    Reflect.ownKeys(value).every(key => allowed.has(key));
}

/**
 * Selects the single latest-effective version. Same-day competing versions
 * are ambiguous and therefore unavailable. checkedAt is an explicit UTC date.
 */
export function resolveRulebook(rulebookId, rulebooks, checkedAt) {
  if (!validUtcDate(checkedAt)) return Object.freeze({ status: "UNKNOWN", reason: "CHECKED_AT_INVALID" });
  if (typeof rulebookId !== "string" || rulebookId.length < 1) {
    return Object.freeze({ status: "UNKNOWN", reason: "RULEBOOK_UNKNOWN" });
  }
  const validated = safeRulebooks(rulebooks);
  if (!validated || validated.some(item => item === null)) {
    return Object.freeze({ status: "UNKNOWN", reason: "RULEBOOK_SET_INVALID" });
  }
  const matches = validated.filter(item => item.rulebook_id === rulebookId);
  if (matches.length === 0) return Object.freeze({ status: "UNKNOWN", reason: "RULEBOOK_UNKNOWN" });
  const candidates = matches.filter(item => item.effective_from <= checkedAt);
  if (candidates.length === 0) {
    return Object.freeze({ status: "NOT_YET_EFFECTIVE", reason: "NOT_YET_EFFECTIVE" });
  }
  const latestDate = candidates.reduce((latest, item) =>
    item.effective_from > latest ? item.effective_from : latest, candidates[0].effective_from);
  const latest = candidates.filter(item => item.effective_from === latestDate);
  if (latest.length !== 1) return Object.freeze({ status: "UNKNOWN", reason: "RULEBOOK_VERSION_AMBIGUOUS" });
  const selected = latest[0];
  if (checkedAt > selected.review_expires) {
    return Object.freeze({ status: "REVIEW_EXPIRED", reason: "REVIEW_EXPIRED", rulebook: selected });
  }
  return Object.freeze({ status: "CURRENT", rulebook: selected });
}

function validateRuleInputs(descriptor, inputs) {
  if (!isPlainDataRecord(inputs)) return null;
  const fields = descriptor.required_details.filter(field => field.rule_input === true);
  const byKey = new Map(fields.map(field => [field.key, field]));
  if (!deepEqualKeys(inputs, new Set(byKey.keys()))) return null;
  for (const field of fields) {
    if (field.required && !hasOwn(inputs, field.key)) return null;
  }
  for (const key of Reflect.ownKeys(inputs)) {
    const field = byKey.get(key);
    if (!field) return null;
    const value = inputs[key];
    if (field.type === "choice") {
      if (typeof value !== "string" || !field.options.some(option => option.id === value)) return null;
    } else if (field.type === "date") {
      if (!validUtcDate(value) || (field.min && value < field.min) || (field.max && value > field.max)) return null;
    } else if (field.type === "integer") {
      if (!Number.isSafeInteger(value) || (hasOwn(field, "min") && value < field.min) ||
          (hasOwn(field, "max") && value > field.max)) return null;
    } else {
      return null;
    }
  }
  return freezeData(inputs);
}

/**
 * Production contains no destination evaluators until reviewed Core code
 * explicitly supplies them through createGovernmentRuleRuntime.
 */
export const GOVERNMENT_SERVICE_EVALUATORS = Object.freeze({});

function evaluateWithRegistry({
  descriptor,
  rulebooks,
  rulebookId,
  evaluatorId,
  inputs,
  checkedAt
} = {}, evaluators) {
  const resolution = resolveRulebook(rulebookId, rulebooks, checkedAt);
  if (resolution.status !== "CURRENT") return unavailable(resolution.reason);
  const rulebook = resolution.rulebook;
  if (!rulebook.evaluator_ids.includes(evaluatorId)) return unavailable("EVALUATOR_NOT_DECLARED");
  const evaluator = hasOwn(evaluators, evaluatorId) ? evaluators[evaluatorId] : undefined;
  if (typeof evaluator !== "function") return unavailable("EVALUATOR_NOT_REGISTERED");
  const checkedDescriptor = validateGovernmentServiceDescriptor(descriptor);
  if (!checkedDescriptor.valid) return unavailable("DESCRIPTOR_INVALID");
  if (!checkedDescriptor.value.rulebook_refs.some(ref =>
    ref.id === rulebook.rulebook_id && ref.version === rulebook.version)) {
    return unavailable("RULEBOOK_NOT_REFERENCED");
  }
  if (rulebook.service_id !== checkedDescriptor.value.service_id ||
      rulebook.authority_id !== checkedDescriptor.value.authority_id ||
      rulebook.jurisdiction !== checkedDescriptor.value.jurisdiction) {
    return unavailable("RULEBOOK_DESCRIPTOR_MISMATCH");
  }
  const safeInputs = validateRuleInputs(checkedDescriptor.value, inputs);
  if (safeInputs === null) return unavailable("RULE_INPUTS_INVALID");
  try {
    const result = evaluator(freezeData(rulebook.parameters), safeInputs,
      Object.freeze({ checkedAt }));
    if (!isPlainDataRecord(result) || !boundedData(result)) return unavailable("EVALUATOR_OUTPUT_INVALID");
    return Object.freeze({
      status: "OK",
      provenance: Object.freeze({
        rulebook_id: rulebook.rulebook_id,
        version: rulebook.version,
        source_url: rulebook.source_url,
        source_authority: rulebook.source_authority,
        reviewed_at: rulebook.reviewed_at,
        review_expires: rulebook.review_expires
      }),
      result: freezeData(result)
    });
  } catch {
    return unavailable("EVALUATOR_FAILED");
  }
}

export function evaluateGovernmentRule(args = {}) {
  return evaluateWithRegistry(args, GOVERNMENT_SERVICE_EVALUATORS);
}

function verifyServiceSetWithRegistry(descriptors, rulebooks, evaluators) {
  const safeDescriptorSet = safeDescriptors(descriptors);
  const safeRulebookSet = safeRulebooks(rulebooks);
  if (!safeDescriptorSet || !safeRulebookSet ||
      safeDescriptorSet.some(item => item === null) ||
      safeRulebookSet.some(item => item === null)) {
    return Object.freeze({ valid: false, reason: "GOVERNMENT_SERVICE_SET_INVALID" });
  }
  if (safeRulebookSet.some(rulebook =>
    rulebook.evaluator_ids.some(id => (!hasOwn(evaluators, id) || typeof evaluators[id] !== "function")))) {
    return Object.freeze({ valid: false, reason: "RULEBOOK_EVALUATOR_UNREGISTERED" });
  }
  for (const descriptor of safeDescriptorSet) {
    for (const ref of descriptor.rulebook_refs) {
      const matches = safeRulebookSet.filter(item =>
        item.rulebook_id === ref.id && item.version === ref.version);
      if (matches.length !== 1) return Object.freeze({ valid: false, reason: "RULEBOOK_REFERENCE_UNRESOLVED" });
      const rulebook = matches[0];
      if (rulebook.service_id !== descriptor.service_id) {
        return Object.freeze({ valid: false, reason: "RULEBOOK_SERVICE_MISMATCH" });
      }
      if (rulebook.authority_id !== descriptor.authority_id) {
        return Object.freeze({ valid: false, reason: "RULEBOOK_AUTHORITY_MISMATCH" });
      }
      if (rulebook.jurisdiction !== descriptor.jurisdiction) {
        return Object.freeze({ valid: false, reason: "RULEBOOK_JURISDICTION_MISMATCH" });
      }
      if (rulebook.evaluator_ids.some(id => typeof evaluators[id] !== "function")) {
        return Object.freeze({ valid: false, reason: "RULEBOOK_EVALUATOR_UNREGISTERED" });
      }
    }
  }
  return Object.freeze({ valid: true });
}

export function verifyGovernmentServiceSet(descriptors, rulebooks) {
  return verifyServiceSetWithRegistry(descriptors, rulebooks, GOVERNMENT_SERVICE_EVALUATORS);
}

/**
 * Creates an isolated Core runtime with an explicitly supplied, frozen
 * evaluator table. Production's default runtime is bound to the empty table.
 */
export function createGovernmentRuleRuntime({ evaluators = {} } = {}) {
  if (!isPlainDataRecord(evaluators) ||
      Reflect.ownKeys(evaluators).some(key =>
        typeof key !== "string" ||
        typeof Object.getOwnPropertyDescriptor(evaluators, key)?.value !== "function")) {
    throw new TypeError("Evaluator registry must be a plain record of functions");
  }
  const registry = Object.freeze(Object.fromEntries(
    Reflect.ownKeys(evaluators).map(key => [key, evaluators[key]])
  ));
  return Object.freeze({
    resolveRulebook,
    evaluateGovernmentRule: args => evaluateWithRegistry(args, registry),
    verifyGovernmentServiceSet: (descriptors, rulebooks) =>
      verifyServiceSetWithRegistry(descriptors, rulebooks, registry)
  });
}
