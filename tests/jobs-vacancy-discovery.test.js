import test from "node:test";
import assert from "node:assert/strict";
import {
  buildVacancyDiscoveryReport, evaluateVacancyEvidence,
  getVacancyDuplicateKey, groupPossibleDuplicateVacancies,
  VACANCY_EVIDENCE_POLICY
} from "../src/core/jobs/vacancy-discovery.js";

const NOW = "2027-01-01T12:00:00Z";
function vacancy(overrides = {}) {
  return {
    id: "vac-001",
    title: "Customer Service Assistant",
    employer: "Example Retail (Pty) Ltd",
    location: "Johannesburg, Gauteng",
    sourceType: "OFFICIAL_EMPLOYER",
    sourceUrl: "https://careers.example.org/jobs/123",
    employerCareersUrl: "https://careers.example.org/",
    applicationUrl: "https://careers.example.org/apply/123",
    authorityEvidenceUrl: "https://www.example.org/about/careers",
    authorityConfirmed: true,
    listingStatus: "OPEN",
    publishedAt: "2026-12-20T09:00:00Z",
    closingAt: "2027-01-20T23:59:00Z",
    checkedAt: "2027-01-01T11:30:00Z",
    feeRequired: false,
    sensitiveCredentialsRequested: false,
    description: "Synthetic vacancy used only for tests.",
    ...overrides
  };
}

test("confirms an open vacancy only on fresh, confirmed official-source evidence", () => {
  const result = evaluateVacancyEvidence(vacancy(), NOW);
  assert.equal(result.status, "VERIFIED_OPEN");
  assert.equal(result.canRecommendAsOpen, true);
  assert.equal(result.canPrepareApplication, false);
  assert.equal(result.requiresCandidateSpecificApproval, true);
  assert.ok(Object.isFrozen(result));
  assert.ok(Object.isFrozen(result.vacancy));
});
test("job boards and social posts remain unverified even when recently checked", () => {
  for (const sourceType of ["JOB_BOARD", "RECRUITER", "SOCIAL", "UNKNOWN"]) {
    const result = evaluateVacancyEvidence(vacancy({ sourceType }), NOW);
    assert.equal(result.status, "UNVERIFIED_LEAD");
    assert.equal(result.canRecommendAsOpen, false);
  }
  assert.equal(VACANCY_EVIDENCE_POLICY.jobBoardCanBeVerifiedAlone, false);
  assert.equal(VACANCY_EVIDENCE_POLICY.maxCheckAgeHours, 24);
  assert.equal(VACANCY_EVIDENCE_POLICY.maxRecheckWindowHours, 72);
});
test("requires independent confirmation of official-source authority", () => {
  const result = evaluateVacancyEvidence(vacancy({
    authorityConfirmed: false, authorityEvidenceUrl: null
  }), NOW);
  assert.equal(result.status, "UNVERIFIED_LEAD");
  assert.equal(result.reason, "OFFICIAL_SOURCE_AUTHORITY_NOT_CONFIRMED");
});
test("requires a fresh source check within 24 hours", () => {
  const result = evaluateVacancyEvidence(vacancy({ checkedAt: "2026-12-31T11:59:59Z" }), NOW);
  assert.equal(result.status, "RECHECK_REQUIRED");
  assert.equal(result.canRecommendAsOpen, false);
});
test("treats an exactly 24-hour-old check as requiring recheck", () => {
  const result = evaluateVacancyEvidence(vacancy({ checkedAt: "2026-12-31T12:00:00Z" }), NOW);
  assert.equal(result.status, "RECHECK_REQUIRED");
});

test("keeps checks up to and including 72 hours in the recheck-required window", () => {
  const at72Hours = evaluateVacancyEvidence(vacancy({ checkedAt: "2026-12-29T12:00:00Z" }), NOW);
  const justUnder72Hours = evaluateVacancyEvidence(vacancy({ checkedAt: "2026-12-29T12:00:01Z" }), NOW);
  assert.equal(at72Hours.status, "RECHECK_REQUIRED");
  assert.equal(at72Hours.reason, "SOURCE_CHECK_24_TO_72_HOURS_OLD");
  assert.equal(justUnder72Hours.status, "RECHECK_REQUIRED");
});

test("downgrades checks older than 72 hours to unverified leads", () => {
  const result = evaluateVacancyEvidence(vacancy({ checkedAt: "2026-12-29T11:59:59Z" }), NOW);
  assert.equal(result.status, "UNVERIFIED_LEAD");
  assert.equal(result.reason, "SOURCE_CHECK_OLDER_THAN_72_HOURS");
  assert.equal(result.canRecommendAsOpen, false);
});
test("fails closed when the check timestamp is in the future", () => {
  const result = evaluateVacancyEvidence(vacancy({ checkedAt: "2027-01-01T12:00:01Z" }), NOW);
  assert.equal(result.status, "UNVERIFIED_LEAD");
  assert.equal(result.reason, "CHECK_TIME_IS_IN_FUTURE");
});
test("filters closed and expired vacancies with expiry taking precedence", () => {
  assert.equal(evaluateVacancyEvidence(vacancy({ listingStatus: "CLOSED" }), NOW).status, "CLOSED");
  assert.equal(evaluateVacancyEvidence(vacancy({ closingAt: "2027-01-01T11:59:59Z" }), NOW).status, "EXPIRED");
  const expiredAndClosed = evaluateVacancyEvidence(vacancy({
    listingStatus: "CLOSED", closingAt: "2027-01-01T11:59:59Z"
  }), NOW);
  assert.equal(expiredAndClosed.status, "EXPIRED");
  assert.equal(expiredAndClosed.reason, "CLOSING_DATE_PASSED");
});
test("expiry takes precedence over a jobseeker fee warning without losing the warning", () => {
  const result = evaluateVacancyEvidence(vacancy({
    closingAt: "2027-01-01T11:59:59Z", feeRequired: true
  }), NOW);
  assert.equal(result.status, "EXPIRED");
  assert.deepEqual(result.warnings, ["JOBSEEKER_FEE_REQUESTED"]);
});
test("expiry takes precedence over a credential warning without losing the warning", () => {
  const result = evaluateVacancyEvidence(vacancy({
    closingAt: "2027-01-01T11:59:59Z", sensitiveCredentialsRequested: true
  }), NOW);
  assert.equal(result.status, "EXPIRED");
  assert.deepEqual(result.warnings, ["SENSITIVE_CREDENTIALS_REQUESTED"]);
});
test("flags jobseeker fees and sensitive credential requests as suspicious", () => {
  assert.equal(evaluateVacancyEvidence(vacancy({ feeRequired: true }), NOW).status, "SUSPICIOUS");
  assert.equal(evaluateVacancyEvidence(vacancy({ sensitiveCredentialsRequested: true }), NOW).status, "SUSPICIOUS");
});
test("rejects unsafe URLs, malformed dates, invalid flags and unexpected fields", () => {
  assert.throws(() => evaluateVacancyEvidence(vacancy({ sourceUrl: "http://careers.example.org/job" }), NOW), /HTTPS/);
  assert.throws(() => evaluateVacancyEvidence(vacancy({ sourceUrl: "https://user:pass@example.org/job" }), NOW), /HTTPS/);
  assert.throws(() => evaluateVacancyEvidence(vacancy({ checkedAt: "yesterday" }), NOW), /ISO timestamp/);
  assert.throws(() => evaluateVacancyEvidence(vacancy({ feeRequired: "no" }), NOW), /flags/);
  assert.throws(() => evaluateVacancyEvidence(vacancy({ trusted: true }), NOW), /invalid/);
});
test("duplicate grouping normalises employer, title and location but preserves every source", () => {
  const first = vacancy();
  const second = vacancy({
    id: "vac-002", title: "CUSTOMER service assistant",
    employer: " Example Retail Pty Ltd ", sourceType: "JOB_BOARD",
    sourceUrl: "https://jobs.example.net/123", employerCareersUrl: null,
    authorityEvidenceUrl: null, authorityConfirmed: false
  });
  assert.equal(getVacancyDuplicateKey(first), getVacancyDuplicateKey(second));
  const groups = groupPossibleDuplicateVacancies([first, second, vacancy({ id: "vac-003", title: "Warehouse Worker" })]);
  assert.equal(groups.length, 1);
  assert.deepEqual(groups[0].vacancyIds, ["vac-001", "vac-002"]);
  assert.equal(groups[0].sourceUrls.length, 2);
});
test("report exposes evidence counts, possible duplicates and incomplete coverage", () => {
  const report = buildVacancyDiscoveryReport([
    vacancy(), vacancy({ id: "vac-002", sourceType: "JOB_BOARD", sourceUrl: "https://jobs.example.net/123",
      employerCareersUrl: null, authorityEvidenceUrl: null, authorityConfirmed: false })
  ], NOW);
  assert.equal(report.total, 2);
  assert.equal(report.counts.VERIFIED_OPEN, 1);
  assert.equal(report.counts.UNVERIFIED_LEAD, 1);
  assert.equal(report.possibleDuplicates.length, 1);
  assert.equal(report.coverage, "NOT_PROVEN_COMPLETE");
  assert.equal(report.applicationPreparation, "NOT_AUTHORISED_BY_THIS_DISCOVERY_EVALUATION");
});
test("validates report time even when there are no vacancy records", () => {
  assert.throws(() => buildVacancyDiscoveryReport([], "yesterday"), /Evaluation time/);
});
test("requires HTTPS application and employer careers URLs when supplied", () => {
  assert.throws(() => evaluateVacancyEvidence(vacancy({ applicationUrl: "javascript:alert(1)" }), NOW), /HTTPS/);
  assert.throws(() => evaluateVacancyEvidence(vacancy({ employerCareersUrl: "http://example.org" }), NOW), /HTTPS/);
});
