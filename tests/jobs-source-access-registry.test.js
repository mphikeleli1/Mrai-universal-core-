import test from "node:test";
import assert from "node:assert/strict";
import {
  evaluateVacancySourceAccess, getVacancySource, listVacancySources,
  VACANCY_SOURCE_ACCESS_POLICY
} from "../src/core/jobs/source-access-registry.js";

test("registers only reviewed South African government and job-board sources", () => {
  const sources = listVacancySources();
  assert.deepEqual(sources.map(source => source.id), [
    "za_gov_jobs_directory",
    "za_dpsa_public_service_vacancy_circular",
    "za_employment_labour_vacancies",
    "za_essa",
    "za_pnet",
    "za_careers24",
    "za_indeed",
    "za_linkedin_jobs",
    "za_jobmail"
  ]);
  assert.ok(Object.isFrozen(sources));
  assert.ok(sources.every(Object.isFrozen));
});

test("official government sources are discovery references, not automatic proof of open vacancies", () => {
  for (const id of [
    "za_gov_jobs_directory",
    "za_dpsa_public_service_vacancy_circular",
    "za_employment_labour_vacancies"
  ]) {
    const source = getVacancySource(id);
    assert.equal(source.sourceType, "OFFICIAL_GOVERNMENT");
    assert.equal(source.automationStatus, "NOT_AUTHORISED");
    assert.equal(evaluateVacancySourceAccess(id).automatedAccessAllowed, false);
  }
  assert.equal(getVacancySource("za_dpsa_public_service_vacancy_circular").verificationRule,
    "RECHECK_WITH_ADVERTISING_DEPARTMENT");
});

test("ESSA remains a guided handoff until a supported interface is established", () => {
  const source = getVacancySource("za_essa");
  assert.equal(source.discoveryMode, "GUIDED_HANDOFF");
  assert.equal(evaluateVacancySourceAccess(source.id).automatedAccessAllowed, false);
});

test("Pnet automated access is explicitly blocked pending written permission", () => {
  const source = getVacancySource("za_pnet");
  assert.equal(source.discoveryMode, "MANUAL_LINK_ONLY");
  assert.equal(source.automationStatus, "BLOCKED_PENDING_WRITTEN_PERMISSION");
  assert.deepEqual(evaluateVacancySourceAccess("za_pnet"), {
    sourceId: "za_pnet",
    status: "BLOCKED_PENDING_WRITTEN_PERMISSION",
    automatedAccessAllowed: false,
    reason: "WRITTEN_PERMISSION_REQUIRED"
  });
});

test("Careers24 is manual-only until an authorised feed or API is established", () => {
  const source = getVacancySource("za_careers24");
  assert.equal(source.discoveryMode, "MANUAL_LINK_ONLY");
  assert.equal(evaluateVacancySourceAccess(source.id).automatedAccessAllowed, false);
});


test("Indeed, LinkedIn and Job Mail are manual-link sources with automation blocked pending permission", () => {
  for (const id of ["za_indeed","za_linkedin_jobs","za_jobmail"]) {
    const source=getVacancySource(id);
    assert.equal(source.sourceType,"JOB_BOARD");
    assert.equal(source.discoveryMode,"MANUAL_LINK_ONLY");
    assert.equal(source.automationStatus,"BLOCKED_PENDING_WRITTEN_PERMISSION");
    assert.equal(evaluateVacancySourceAccess(id).automatedAccessAllowed,false);
    assert.equal(evaluateVacancySourceAccess(id).reason,"WRITTEN_PERMISSION_REQUIRED");
  }
});

test("CareerJunction is not registered as an active source after its announced closure", () => {
  assert.equal(getVacancySource("za_careerjunction"),null);
  assert.equal(evaluateVacancySourceAccess("za_careerjunction").status,"UNKNOWN_SOURCE");
});

test("unknown sources fail closed and cannot be promoted by a public URL", () => {
  assert.equal(getVacancySource("unreviewed_job_site"), null);
  assert.deepEqual(evaluateVacancySourceAccess("unreviewed_job_site"), {
    sourceId: "unreviewed_job_site",
    status: "UNKNOWN_SOURCE",
    automatedAccessAllowed: false,
    reason: "SOURCE_NOT_REGISTERED"
  });
  assert.equal(VACANCY_SOURCE_ACCESS_POLICY.publicPageDoesNotGrantAutomationPermission, true);
  assert.equal(VACANCY_SOURCE_ACCESS_POLICY.unknownSourcesAreDenied, true);
});

test("source descriptors cannot be changed by callers", () => {
  const source = getVacancySource("za_gov_jobs_directory");
  assert.ok(Object.isFrozen(source));
  assert.throws(() => { source.automationStatus = "APPROVED"; }, TypeError);
  assert.equal(getVacancySource(source.id).automationStatus, "NOT_AUTHORISED");
});
