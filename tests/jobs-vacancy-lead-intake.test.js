import test from "node:test";
import assert from "node:assert/strict";
import { captureVacancyLead } from "../src/core/jobs/vacancy-lead-intake.js";

const BASE={
  leadId:"lead-synthetic-001",
  sourceId:"za_gov_jobs_directory",
  title:"Administrative Officer",
  employer:"Example Department",
  location:"Pretoria, Gauteng",
  sourceUrl:"https://www.gov.za/example-vacancy",
  description:"Synthetic manual lead fixture.",
  publishedAt:"2026-12-31T08:00:00Z",
  closingAt:"2027-01-31T23:59:00Z",
  capturedAt:"2027-01-01T12:00:00Z",
  feeRequested:false,
  sensitiveCredentialsRequested:false
};

test("official-source manual capture remains an unverified lead and cannot be recommended",()=>{
  const result=captureVacancyLead(BASE);
  assert.equal(result.lead.sourceType,"OFFICIAL_GOVERNMENT");
  assert.equal(result.sourceAccess.automatedAccessAllowed,false);
  assert.equal(result.evidence.status,"UNVERIFIED_LEAD");
  assert.equal(result.evidence.canRecommendAsOpen,false);
  assert.equal(result.evidence.canPrepareApplication,false);
  assert.equal(result.automationAllowed,false);
  assert.equal(result.networkAccessPerformed,false);
  assert.equal(result.lead.feeAndCredentialScreening,"ASSESSED");
  assert.ok(Object.isFrozen(result));
  assert.ok(Object.isFrozen(result.lead));
});

test("unregistered source is retained only as an unknown unverified lead",()=>{
  const result=captureVacancyLead({...BASE,sourceId:"unregistered-source"});
  assert.equal(result.lead.sourceType,"UNKNOWN");
  assert.equal(result.lead.sourceLabel,"Unregistered source");
  assert.equal(result.sourceAccess.status,"UNKNOWN_SOURCE");
  assert.equal(result.sourceAccess.automatedAccessAllowed,false);
  assert.equal(result.evidence.status,"UNVERIFIED_LEAD");
});

test("job-board source retains its written-permission block",()=>{
  const result=captureVacancyLead({...BASE,sourceId:"za_pnet"});
  assert.equal(result.lead.sourceType,"JOB_BOARD");
  assert.equal(result.sourceAccess.status,"BLOCKED_PENDING_WRITTEN_PERMISSION");
  assert.equal(result.sourceAccess.automatedAccessAllowed,false);
  assert.equal(result.evidence.status,"UNVERIFIED_LEAD");
});

test("Indeed, LinkedIn and Job Mail leads retain manual-only source restrictions",()=>{
  for(const sourceId of ["za_indeed","za_linkedin_jobs","za_jobmail"]) {
    const result=captureVacancyLead({...BASE,sourceId});
    assert.equal(result.sourceAccess.status,"BLOCKED_PENDING_WRITTEN_PERMISSION");
    assert.equal(result.sourceAccess.automatedAccessAllowed,false);
    assert.equal(result.automationAllowed,false);
    assert.equal(result.evidence.status,"UNVERIFIED_LEAD");
  }
});

test("fee and credential warnings are carried through and marked suspicious",()=>{
  const fee=captureVacancyLead({...BASE,feeRequested:true});
  assert.equal(fee.evidence.status,"SUSPICIOUS");
  assert.deepEqual(fee.evidence.warnings,["JOBSEEKER_FEE_REQUESTED"]);
  const credentials=captureVacancyLead({...BASE,sensitiveCredentialsRequested:true});
  assert.equal(credentials.evidence.status,"SUSPICIOUS");
  assert.deepEqual(credentials.evidence.warnings,["SENSITIVE_CREDENTIALS_REQUESTED"]);
});

test("past closing date is expired even when manually captured",()=>{
  const result=captureVacancyLead({...BASE,closingAt:"2027-01-01T11:59:59Z"});
  assert.equal(result.evidence.status,"EXPIRED");
  assert.equal(result.evidence.canRecommendAsOpen,false);
});

test("capture timestamp is not treated as authority or an open-status confirmation",()=>{
  const result=captureVacancyLead({...BASE,sourceId:"za_employment_labour_vacancies"});
  assert.equal(result.evidence.status,"UNVERIFIED_LEAD");
  assert.equal(result.evidence.reason,"SOURCE_DID_NOT_CONFIRM_OPEN_STATUS");
});

test("rejects unexpected fields, malformed times and unsafe source URLs",()=>{
  assert.throws(()=>captureVacancyLead({...BASE,authorityConfirmed:true}),/unexpected field/);
  assert.throws(()=>captureVacancyLead({...BASE,capturedAt:"yesterday"}),/ISO timestamp/);
  assert.throws(()=>captureVacancyLead({...BASE,sourceUrl:"http://example.org/job"}),/HTTPS/);
  assert.throws(()=>captureVacancyLead({...BASE,sourceUrl:"https://user:pass@example.org/job"}),/HTTPS/);
  assert.throws(()=>captureVacancyLead({...BASE,feeRequested:"no"}),/boolean/);
});
