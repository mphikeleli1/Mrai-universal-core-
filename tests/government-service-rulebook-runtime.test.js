import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import {
  GOVERNMENT_SERVICE_EVALUATORS,
  createGovernmentRuleRuntime,
  evaluateGovernmentRule
} from "../src/core/capabilities/government-service-rulebook-runtime.js";
import { validateGovernmentServiceRulebook } from "../src/core/capabilities/government-service-contract.js";

const fixtureEvaluators = Object.freeze({
  g2_test_fixture_echo: (parameters, inputs) => ({
    parameters,
    inputs,
    parameters_frozen: Object.isFrozen(parameters),
    inputs_frozen: Object.isFrozen(inputs)
  }),
  g2_test_fixture_throws: () => { throw new Error("private evaluator detail"); },
  g2_test_fixture_function_output: () => ({ unsafe: () => true }),
  g2_test_fixture_accessor_output: () => {
    const output = {};
    Object.defineProperty(output, "unsafe", { enumerable: true, get: () => "value" });
    return output;
  },
  g2_test_fixture_oversized_output: () => ({ payload: "x".repeat(16 * 1024 + 1) })
});
const fixtureRuntime = createGovernmentRuleRuntime({ evaluators: fixtureEvaluators });


const descriptor = (overrides = {}) => ({
  schema_version: "v2",
  service_id: "sample_service",
  authority_id: "sample_authority",
  jurisdiction: "ZA",
  risk_class: "medium",
  workflow_kind: "prepare_and_self_submit",
  required_details: [
    { key: "category", type: "choice", required: true, rule_input: true,
      options: [{ id: "appeal", label: "Appeal" }, { id: "query", label: "Query" }] },
    { key: "submitted_on", type: "date", required: true, rule_input: true,
      min: "2026-01-01", max: "2026-12-31" },
    { key: "days_waited", type: "integer", required: true, rule_input: true, min: 0, max: 365 },
    { key: "notes", type: "free_text", required: false, rule_input: false, max_length: 200 }
  ],
  consent_scopes: [],
  verification_methods: [],
  rulebook_refs: [{ id: "sample_rules", version: "1.0" }],
  outcomes: [{ type: "PREPARATION_COMPLETED", verification_method_ids: [] }],
  ...overrides
});
const rulebook = (overrides = {}) => ({
  schema_version: "v2",
  rulebook_id: "sample_rules",
  service_id: "sample_service",
  authority_id: "sample_authority",
  jurisdiction: "ZA",
  version: "1.0",
  source_url: "https://authority.example/rules",
  source_authority: "Sample Authority",
  effective_from: "2026-01-01",
  reviewed_at: "2026-01-02",
  review_expires: "2026-12-31",
  evaluator_ids: ["g2_test_fixture_echo"],
  parameters: { window_days: 30, grounds: ["appeal", "query"] },
  ...overrides
});
const validInputs = () => ({
  category: "appeal",
  submitted_on: "2026-03-10",
  days_waited: 15
});
const evaluate = (overrides = {}) => fixtureRuntime.evaluateGovernmentRule({
  descriptor: descriptor(),
  rulebooks: [rulebook()],
  rulebookId: "sample_rules",
  evaluatorId: "g2_test_fixture_echo",
  inputs: validInputs(),
  checkedAt: "2026-04-01",
  ...overrides
});

test("CURRENT rulebook evaluates and returns complete provenance", () => {
  const result = evaluate();
  assert.equal(result.status, "OK");
  assert.deepEqual(result.provenance, {
    rulebook_id: "sample_rules",
    version: "1.0",
    source_url: "https://authority.example/rules",
    source_authority: "Sample Authority",
    reviewed_at: "2026-01-02",
    review_expires: "2026-12-31"
  });
  assert.deepEqual(result.result.parameters, { window_days: 30, grounds: ["appeal", "query"] });
  assert.equal(result.result.parameters_frozen, true);
  assert.equal(result.result.inputs_frozen, true);
});

test("future rulebooks are unavailable and do not evaluate", () => {
  const future = rulebook({ effective_from: "2026-05-01", reviewed_at: "2026-05-01", review_expires: "2026-12-31" });
  assert.equal(fixtureRuntime.resolveRulebook("sample_rules", [future], "2026-04-30").status, "NOT_YET_EFFECTIVE");
  assert.equal(evaluate({ rulebooks: [future], checkedAt: "2026-04-30" }).reason, "NOT_YET_EFFECTIVE");
});

test("review expiry is inclusive through the entire expiry day", () => {
  const expiring = rulebook({ review_expires: "2026-04-01" });
  assert.equal(fixtureRuntime.resolveRulebook("sample_rules", [expiring], "2026-04-01").status, "CURRENT");
  assert.equal(fixtureRuntime.resolveRulebook("sample_rules", [expiring], "2026-04-02").status, "REVIEW_EXPIRED");
  assert.equal(evaluate({ rulebooks: [expiring], checkedAt: "2026-04-02" }).reason, "REVIEW_EXPIRED");
});

test("invalid or missing checkedAt fails closed", () => {
  for (const checkedAt of [undefined, null, "2026-02-30", "2026-04-01T12:00:00Z", "not-a-date"]) {
    assert.equal(fixtureRuntime.resolveRulebook("sample_rules", [rulebook()], checkedAt).status, "UNKNOWN");
  }
  assert.equal(evaluate({ checkedAt: undefined }).reason, "CHECKED_AT_INVALID");
});

test("latest effective version is selected and no older-version fallback occurs", () => {
  const older = rulebook({ version: "1.0", effective_from: "2026-01-01", review_expires: "2026-12-31" });
  const newer = rulebook({ version: "2.0", effective_from: "2026-06-01", reviewed_at: "2026-06-01", review_expires: "2026-06-30" });
  const result = fixtureRuntime.resolveRulebook("sample_rules", [older, newer], "2026-07-01");
  assert.equal(result.status, "REVIEW_EXPIRED");
  assert.equal(result.rulebook.version, "2.0");
});

test("same-effective-date competing versions are ambiguous and fail closed", () => {
  const first = rulebook({ version: "1.0" });
  const second = rulebook({ version: "2.0" });
  assert.equal(fixtureRuntime.resolveRulebook("sample_rules", [first, second], "2026-04-01").status, "UNKNOWN");
});

test("evaluation refuses a valid but descriptor-unreferenced rulebook", () => {
  const other = rulebook({ rulebook_id: "other_rules" });
  assert.equal(evaluate({ rulebooks: [other], rulebookId: "other_rules" }).reason, "RULEBOOK_NOT_REFERENCED");
});

test("undeclared and unregistered evaluator ids are refused", () => {
  assert.equal(evaluate({ evaluatorId: "g2_test_fixture_throws" }).reason, "EVALUATOR_NOT_DECLARED");
  const unregistered = rulebook({ evaluator_ids: ["not_registered"] });
  assert.equal(evaluate({ rulebooks: [unregistered], evaluatorId: "not_registered" }).reason, "EVALUATOR_NOT_REGISTERED");
  const inheritedName = rulebook({ evaluator_ids: ["constructor"] });
  assert.equal(evaluate({ rulebooks: [inheritedName], evaluatorId: "constructor" }).reason, "EVALUATOR_NOT_REGISTERED");
});

test("unknown, free-text, invalid choice, invalid date and out-of-range integer inputs are refused", () => {
  const cases = [
    { ...validInputs(), unexpected: "value" },
    { ...validInputs(), notes: "free text cannot enter rules" },
    { ...validInputs(), category: "not-an-option" },
    { ...validInputs(), submitted_on: "2026-02-30" },
    { ...validInputs(), days_waited: 366 }
  ];
  for (const inputs of cases) {
    assert.equal(evaluate({ inputs }).reason, "RULE_INPUTS_INVALID");
  }
});

test("required rule inputs cannot be omitted", () => {
  assert.equal(evaluate({ inputs: { category: "appeal", submitted_on: "2026-03-10" } }).reason, "RULE_INPUTS_INVALID");
});

test("thrown evaluator errors are redacted", () => {
  const throwing = rulebook({ evaluator_ids: ["g2_test_fixture_throws"] });
  const result = evaluate({ rulebooks: [throwing], evaluatorId: "g2_test_fixture_throws" });
  assert.deepEqual(result, { status: "UNAVAILABLE", reason: "EVALUATOR_FAILED" });
  assert.equal(JSON.stringify(result).includes("private evaluator detail"), false);
});

test("function, accessor and oversized evaluator outputs are rejected", () => {
  for (const evaluatorId of [
    "g2_test_fixture_function_output",
    "g2_test_fixture_accessor_output",
    "g2_test_fixture_oversized_output"
  ]) {
    const configured = rulebook({ evaluator_ids: [evaluatorId] });
    assert.equal(evaluate({ rulebooks: [configured], evaluatorId }).reason, "EVALUATOR_OUTPUT_INVALID");
  }
});

test("evaluation is deterministic and evaluator receives frozen data", () => {
  const first = evaluate();
  const second = evaluate();
  assert.deepEqual(first, second);
  assert.equal(first.result.parameters_frozen, true);
  assert.equal(first.result.inputs_frozen, true);
});

test("rulebook v1 remains valid and normalises parameters to an empty object", () => {
  const legacy = {
    schema_version: "v1",
    rulebook_id: "legacy_rules",
    service_id: "sample_service",
    authority_id: "sample_authority",
    jurisdiction: "ZA",
    version: "1.0",
    source_url: "https://authority.example/rules",
    source_authority: "Sample Authority",
    effective_from: "2026-01-01",
    reviewed_at: "2026-01-02",
    review_expires: "2026-12-31",
    evaluator_ids: []
  };
  const checked = validateGovernmentServiceRulebook(legacy);
  assert.equal(checked.valid, true);
  assert.deepEqual(checked.value.parameters, {});
});

test("v2 parameters reject accessors, excess depth and oversized JSON", () => {
  let getterRuns = 0;
  const accessor = {};
  Object.defineProperty(accessor, "secret", { enumerable: true, get() { getterRuns += 1; return "x"; } });
  const tooDeep = { a: { b: { c: { d: { e: { f: "deep" } } } } } };
  const tooLarge = { payload: "x".repeat(17 * 1024) };
  for (const parameters of [accessor, tooDeep, tooLarge]) {
    assert.equal(validateGovernmentServiceRulebook(rulebook({ parameters })).valid, false);
  }
  assert.equal(getterRuns, 0);
});

test("verifyGovernmentServiceSet validates references, service, authority, jurisdiction and every evaluator", () => {
  const d = descriptor();
  const r = rulebook();
  assert.deepEqual(fixtureRuntime.verifyGovernmentServiceSet([d], [r]), { valid: true });
  assert.equal(fixtureRuntime.verifyGovernmentServiceSet([d], []).reason, "RULEBOOK_REFERENCE_UNRESOLVED");
  assert.equal(fixtureRuntime.verifyGovernmentServiceSet([d], [rulebook({ service_id: "other_service" })]).reason, "RULEBOOK_SERVICE_MISMATCH");
  assert.equal(fixtureRuntime.verifyGovernmentServiceSet([d], [rulebook({ authority_id: "other_authority" })]).reason, "RULEBOOK_AUTHORITY_MISMATCH");
  assert.equal(fixtureRuntime.verifyGovernmentServiceSet([d], [rulebook({ jurisdiction: "US" })]).reason, "RULEBOOK_JURISDICTION_MISMATCH");
  assert.equal(fixtureRuntime.verifyGovernmentServiceSet([], [rulebook({ evaluator_ids: ["not_registered"] })]).reason, "RULEBOOK_EVALUATOR_UNREGISTERED");
  assert.equal(fixtureRuntime.verifyGovernmentServiceSet([], [rulebook({ evaluator_ids: ["constructor"] })]).reason, "RULEBOOK_EVALUATOR_UNREGISTERED");
});

test("production evaluator registry is frozen and empty; default runtime rejects test fixtures", () => {
  assert.equal(Object.isFrozen(GOVERNMENT_SERVICE_EVALUATORS), true);
  assert.deepEqual(Object.keys(GOVERNMENT_SERVICE_EVALUATORS), []);
  const result = evaluateGovernmentRule({
    descriptor: descriptor(),
    rulebooks: [rulebook()],
    rulebookId: "sample_rules",
    evaluatorId: "g2_test_fixture_echo",
    inputs: validInputs(),
    checkedAt: "2026-04-01"
  });
  assert.deepEqual(result, { status: "UNAVAILABLE", reason: "EVALUATOR_NOT_REGISTERED" });
});

test("runtime source contains no ambient side effects, dynamic execution or infrastructure imports", () => {
  const source = readFileSync(new URL("../src/core/capabilities/government-service-rulebook-runtime.js", import.meta.url), "utf8");
  for (const forbidden of [
    "Date.now", "new Date()", "Math.random", "fetch(", "AI.run", "eval(", "new Function",
    "new RegExp", "process.", "infrastructure/"
  ]) assert.equal(source.includes(forbidden), false, forbidden);
  assert.equal(Object.isFrozen(GOVERNMENT_SERVICE_EVALUATORS), true);
});
