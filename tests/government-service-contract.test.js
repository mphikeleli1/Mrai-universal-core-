import test from "node:test";
import assert from "node:assert/strict";
import {
  GOVERNMENT_SERVICE_CONTRACT_VERSION,
  GOVERNMENT_SERVICE_WORKFLOW_KINDS,
  GOVERNMENT_SERVICE_FIELD_VALIDATORS,
  validateGovernmentServiceDescriptor,
  validateGovernmentServiceRulebook
} from "../src/core/capabilities/government-service-contract.js";

const base = {
  schema_version: "v2",
  service_id: "sample_service",
  authority_id: "sample_authority",
  jurisdiction: "ZA",
  risk_class: "medium",
  workflow_kind: "guidance_only",
  required_details: [],
  consent_scopes: [],
  verification_methods: [],
  rulebook_refs: [],
  outcomes: [{ type: "PREPARATION_COMPLETED", verification_method_ids: [] }]
};

const fixture = workflow_kind => ({ ...base, workflow_kind });

test("G1 contract is versioned and workflow kinds are Core-owned and closed", () => {
  assert.equal(GOVERNMENT_SERVICE_CONTRACT_VERSION, "2.2");
  assert.deepEqual(Object.keys(GOVERNMENT_SERVICE_FIELD_VALIDATORS), ["choice", "date", "integer", "free_text"]);
  assert.deepEqual(GOVERNMENT_SERVICE_WORKFLOW_KINDS, [
    "guidance_only",
    "prepare_and_self_submit",
    "appointment_or_in_person",
    "status_tracking",
    "partner_integration"
  ]);
});

test("one descriptor contract accepts guidance, appointment and preparation fixtures", () => {
  for (const descriptor of [
    fixture("guidance_only"),
    fixture("appointment_or_in_person"),
    fixture("prepare_and_self_submit")
  ]) {
    assert.equal(validateGovernmentServiceDescriptor(descriptor).valid, true);
  }
});

test("unknown workflow kinds, unknown fields and unknown outcome types fail closed", () => {
  assert.equal(
    validateGovernmentServiceDescriptor(fixture("independent_nsfas_engine")).reason,
    "GOV_SERVICE_DESCRIPTOR_METADATA_INVALID"
  );
  assert.equal(
    validateGovernmentServiceDescriptor({ ...base, destination_router: "legacy" }).reason,
    "GOV_SERVICE_DESCRIPTOR_SHAPE_INVALID"
  );
  assert.equal(
    validateGovernmentServiceDescriptor({
      ...base,
      outcomes: [
        { type: "PREPARATION_COMPLETED", verification_method_ids: [] },
        { type: "AUTO_APPROVED", verification_method_ids: [] }
      ]
    }).reason,
    "GOV_SERVICE_OUTCOMES_INVALID"
  );
});

test("confirmed outcomes require registered verification methods", () => {
  const noMethod = {
    ...base,
    outcomes: [
      { type: "PREPARATION_COMPLETED", verification_method_ids: [] },
      { type: "SUBMISSION_CONFIRMED", verification_method_ids: [] }
    ]
  };
  assert.equal(validateGovernmentServiceDescriptor(noMethod).reason, "GOV_SERVICE_OUTCOMES_INVALID");

  const method = { id: "official_receipt_check", kind: "official_reference_check", authority_id: "sample_authority" };
  const withMethod = {
    ...base,
    verification_methods: [method],
    outcomes: [
      { type: "PREPARATION_COMPLETED", verification_method_ids: [] },
      { type: "SUBMISSION_CONFIRMED", verification_method_ids: ["official_receipt_check"] }
    ]
  };
  assert.equal(validateGovernmentServiceDescriptor(withMethod).valid, true);
  assert.equal(validateGovernmentServiceDescriptor({
    ...withMethod,
    outcomes: [
      { type: "PREPARATION_COMPLETED", verification_method_ids: [] },
      { type: "OUTCOME_CONFIRMED", verification_method_ids: ["unknown_check"] }
    ]
  }).reason, "GOV_SERVICE_OUTCOMES_INVALID");
});

test("v1 descriptors remain valid under contract v2.1 and cannot imply official outcomes", () => {
  const v1 = {
    schema_version: "v1",
    service_id: "legacy_service",
    authority_id: "legacy_authority",
    jurisdiction: "ZA",
    risk_class: "low",
    workflow_kind: "guidance_only",
    required_details: [],
    consent_scopes: [],
    verification_methods: [],
    rulebook_refs: []
  };
  const result = validateGovernmentServiceDescriptor(v1);
  assert.equal(result.valid, true);
  assert.deepEqual(result.value.outcomes, [
    { type: "PREPARATION_COMPLETED", verification_method_ids: [] }
  ]);
});

test("required detail fields use only the closed field type set", () => {
  assert.equal(validateGovernmentServiceDescriptor({
    ...base,
    required_details: [{ key: "appeal_reason", type: "free_text", required: true, rule_input: false, max_length: 500 }]
  }).valid, true);
  assert.equal(validateGovernmentServiceDescriptor({
    ...base,
    required_details: [{ key: "appeal_reason", type: "model_extracted", required: true, rule_input: false }]
  }).reason, "GOV_SERVICE_REQUIRED_DETAILS_INVALID");
});

test("verification methods must belong to the descriptor authority", () => {
  assert.equal(validateGovernmentServiceDescriptor({
    ...base,
    verification_methods: [{
      id: "official_check",
      kind: "official_reference_check",
      authority_id: "different_authority"
    }]
  }).reason, "GOV_SERVICE_VERIFICATION_AUTHORITY_MISMATCH");
});

test("rulebook contract requires HTTPS provenance and ordered review dates", () => {
  const rulebook = {
    schema_version: "v1",
    rulebook_id: "nsfas_student_support",
    service_id: "nsfas",
    authority_id: "nsfas",
    jurisdiction: "ZA",
    version: "1.0",
    source_url: "https://www.nsfas.org.za/",
    source_authority: "National Student Financial Aid Scheme",
    effective_from: "2026-01-01",
    reviewed_at: "2026-02-01",
    review_expires: "2026-06-01",
    evaluator_ids: ["nsfas_appeal_window"]
  };
  assert.equal(validateGovernmentServiceRulebook(rulebook).valid, true);
  assert.equal(validateGovernmentServiceRulebook({
    ...rulebook,
    source_url: "http://www.nsfas.org.za/"
  }).reason, "GOV_SERVICE_RULEBOOK_SOURCE_INVALID");
  assert.equal(validateGovernmentServiceRulebook({
    ...rulebook,
    reviewed_at: "2025-12-31"
  }).reason, "GOV_SERVICE_RULEBOOK_DATES_INVALID");
  assert.equal(validateGovernmentServiceRulebook({
    ...rulebook,
    evaluator_ids: ["not valid"]
  }).reason, "GOV_SERVICE_RULEBOOK_EVALUATORS_INVALID");
});

import { readFileSync } from "node:fs";
const validField = (type, extra = {}) => ({ key: "field_" + type, type, required: true, rule_input: type !== "free_text", ...extra });
test("all field types validate with bounded parameters", () => {
  const d = { ...base, required_details: [
    validField("choice", { options: [{ id: "yes", label: "Yes" }] }),
    validField("date", { min: "2026-01-01", max: "2026-12-31" }),
    validField("integer", { min: 0, max: 99 }),
    validField("free_text", { rule_input: false, max_length: 500 })
  ] };
  assert.equal(validateGovernmentServiceDescriptor(d).valid, true);
});
test("unknown validator and executable keys fail closed", () => {
  for (const key of ["validator", "pattern", "regex", "fn", "code", "accepts", "text_fallback"])
    assert.equal(validateGovernmentServiceDescriptor({ ...base, required_details: [
      validField("integer", { min: 1, [key]: "x" })
    ] }).valid, false, key);
});
test("choice options enforce count, unique ids, id format and label bounds", () => {
  const f = validField("choice", { options: [{ id: "a", label: "A" }] });
  const bad = [
    { ...f, options: [] },
    { ...f, options: Array.from({ length: 11 }, (_, i) => ({ id: "id_" + i, label: "x" })) },
    { ...f, options: [{ id: "a", label: "A" }, { id: "a", label: "B" }] },
    { ...f, options: [{ id: "Bad-ID", label: "A" }] },
    { ...f, options: [{ id: "a", label: "x".repeat(25) }] }
  ];
  for (const field of bad) assert.equal(validateGovernmentServiceDescriptor({ ...base, required_details: [field] }).valid, false);
});
test("free text cannot be a rule input", () => {
  assert.equal(validateGovernmentServiceDescriptor({ ...base, required_details: [
    validField("free_text", { rule_input: true, max_length: 200 })
  ] }).valid, false);
});
test("date and integer bounds reject invalid or inverted ranges", () => {
  for (const field of [
    validField("date", { min: "2026-02-30" }),
    validField("date", { min: "2026-12-31", max: "2026-01-01" }),
    validField("integer", { min: 1.5 }),
    validField("integer", { min: 10, max: 1 }),
    validField("integer", { max: Number.MAX_SAFE_INTEGER + 1 })
  ]) assert.equal(validateGovernmentServiceDescriptor({ ...base, required_details: [field] }).valid, false);
});
test("duplicate field keys within one service are rejected", () => {
  assert.equal(validateGovernmentServiceDescriptor({ ...base, required_details: [
    validField("integer", { key: "same" }), validField("date", { key: "same" })
  ] }).valid, false);
});
test("descriptor functions and RegExp values are rejected", () => {
  assert.equal(validateGovernmentServiceDescriptor({ ...base, required_details: [
    validField("integer", { validator: () => true })
  ] }).valid, false);
  assert.equal(validateGovernmentServiceDescriptor({ ...base, required_details: [
    validField("integer", { pattern: /x/ })
  ] }).valid, false);
});

test("accessor array elements are rejected without executing getters", () => {
  let executions = 0;
  const arrayWithGetter = items => {
    const result = [...items];
    Object.defineProperty(result, "0", { enumerable: true, configurable: true, get() {
      executions += 1;
      return items[0];
    } });
    return result;
  };

  assert.equal(validateGovernmentServiceDescriptor({
    ...base, consent_scopes: arrayWithGetter(["nsfas.read"])
  }).reason, "GOV_SERVICE_CONSENT_SCOPES_INVALID");

  const choiceField = validField("choice", {
    options: arrayWithGetter([{ id: "yes", label: "Yes" }])
  });
  assert.equal(validateGovernmentServiceDescriptor({
    ...base, required_details: [choiceField]
  }).reason, "GOV_SERVICE_REQUIRED_DETAILS_INVALID");

  const rulebook = {
    schema_version: "v1", rulebook_id: "nsfas_student_support", service_id: "nsfas",
    authority_id: "nsfas", jurisdiction: "ZA", version: "1.0",
    source_url: "https://www.nsfas.org.za/",
    source_authority: "National Student Financial Aid Scheme",
    effective_from: "2026-01-01", reviewed_at: "2026-02-01",
    review_expires: "2026-06-01",
    evaluator_ids: arrayWithGetter(["nsfas_appeal_window"])
  };
  assert.equal(validateGovernmentServiceRulebook(rulebook).reason, "GOV_SERVICE_RULEBOOK_EVALUATORS_INVALID");

  const withMethod = {
    ...base,
    verification_methods: [{
      id: "official_receipt_check", kind: "official_reference_check",
      authority_id: "sample_authority"
    }],
    outcomes: [
      { type: "PREPARATION_COMPLETED", verification_method_ids: [] },
      { type: "SUBMISSION_CONFIRMED", verification_method_ids: arrayWithGetter(["official_receipt_check"]) }
    ]
  };
  assert.equal(validateGovernmentServiceDescriptor(withMethod).reason, "GOV_SERVICE_OUTCOMES_INVALID");
  assert.equal(executions, 0);
});

test("accessor properties are rejected without executing getters", () => {
  let executions = 0;
  const withGetter = (value, key, getter) => {
    const result = { ...value };
    Object.defineProperty(result, key, { enumerable: true, configurable: true, get() {
      executions += 1;
      return getter();
    } });
    return result;
  };

  const descriptor = withGetter(base, "schema_version", () => "v2");
  assert.equal(validateGovernmentServiceDescriptor(descriptor).valid, false);

  const field = withGetter(validField("integer", { min: 0 }), "key", () => "safe");
  assert.equal(validateGovernmentServiceDescriptor({ ...base, required_details: [field] }).valid, false);

  const option = withGetter({ id: "yes", label: "Yes" }, "id", () => "yes");
  const choice = validField("choice", { options: [option] });
  assert.equal(validateGovernmentServiceDescriptor({ ...base, required_details: [choice] }).valid, false);

  const rulebook = {
    schema_version: "v1",
    rulebook_id: "nsfas_student_support",
    service_id: "nsfas",
    authority_id: "nsfas",
    jurisdiction: "ZA",
    version: "1.0",
    source_url: "https://www.nsfas.org.za/",
    source_authority: "National Student Financial Aid Scheme",
    effective_from: "2026-01-01",
    reviewed_at: "2026-02-01",
    review_expires: "2026-06-01",
    evaluator_ids: ["nsfas_appeal_window"]
  };
  const rulebookWithGetter = withGetter(rulebook, "schema_version", () => "v1");
  assert.equal(validateGovernmentServiceRulebook(rulebookWithGetter).valid, false);
  assert.equal(executions, 0);
});
test("contract source has no dynamic execution, dynamic RegExp or infrastructure import", () => {
  const source = readFileSync(new URL("../src/core/capabilities/government-service-contract.js", import.meta.url), "utf8");
  assert.equal(source.includes("eval("), false);
  assert.equal(source.includes("new Function"), false);
  assert.equal(source.includes("new RegExp"), false);
  assert.equal(source.includes('from "../infrastructure'), false);
});

const v2Rulebook = parameters => ({
  schema_version: "v2",
  rulebook_id: "sample_rules",
  service_id: "sample_service",
  authority_id: "sample_authority",
  jurisdiction: "ZA",
  version: "2.0",
  source_url: "https://authority.example/rules",
  source_authority: "Sample Authority",
  effective_from: "2026-01-01",
  reviewed_at: "2026-01-02",
  review_expires: "2026-12-31",
  evaluator_ids: [],
  parameters
});
test("rulebook v2 accepts bounded JSON parameters and preserves frozen data", () => {
  const checked = validateGovernmentServiceRulebook(v2Rulebook({
    windows: [15, 30],
    enabled: true,
    metadata: { ground: "appeal", threshold: null }
  }));
  assert.equal(checked.valid, true);
  assert.deepEqual(checked.value.parameters, {
    windows: [15, 30], enabled: true, metadata: { ground: "appeal", threshold: null }
  });
  assert.equal(Object.isFrozen(checked.value.parameters), true);
  assert.equal(Object.isFrozen(checked.value.parameters.windows), true);
});
test("rulebook v2 rejects accessor, over-deep, oversized, non-finite and non-JSON parameters", () => {
  let getterRuns = 0;
  const accessor = {};
  Object.defineProperty(accessor, "secret", { enumerable: true, get() {
    getterRuns += 1;
    return "value";
  } });
  const deep = { a: { b: { c: { d: { e: { f: true } } } } } };
  const huge = { value: "x".repeat(17 * 1024) };
  for (const parameters of [accessor, deep, huge, { value: Infinity }, { value: () => true }]) {
    assert.equal(validateGovernmentServiceRulebook(v2Rulebook(parameters)).valid, false);
  }
  assert.equal(getterRuns, 0);
});
test("rulebook v2 requires parameters and rejects unknown contract keys", () => {
  const { parameters, ...missing } = v2Rulebook({});
  assert.equal(validateGovernmentServiceRulebook(missing).valid, false);
  assert.equal(validateGovernmentServiceRulebook({
    ...v2Rulebook({}), executable: "not-allowed"
  }).valid, false);
});
