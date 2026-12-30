import test from "node:test";
import assert from "node:assert/strict";
import {
  GOVERNMENT_SERVICE_CONTRACT_VERSION,
  GOVERNMENT_SERVICE_WORKFLOW_KINDS,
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
  assert.equal(GOVERNMENT_SERVICE_CONTRACT_VERSION, "2.1");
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
    required_details: [{ key: "appeal_reason", type: "free_text", required: true }]
  }).valid, true);
  assert.equal(validateGovernmentServiceDescriptor({
    ...base,
    required_details: [{ key: "appeal_reason", type: "model_extracted", required: true }]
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
