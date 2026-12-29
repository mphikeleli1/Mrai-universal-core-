import test from "node:test";
import assert from "node:assert/strict";
import { validateCapabilityCatalogueEntry } from "../src/core/capabilities/pack-contract.js";
import { createCapabilityCatalogue } from "../src/core/capabilities/registry.js";
import { CAPABILITY_CATALOGUE } from "../src/core/capabilities/catalogue.v1.js";
import { validateInterpretation } from "../src/core/interpretation/output-schema.js";

const cv={id:"cv_and_applications",label:"CV and job applications",status:"intake_only",
  description:{en:"I can start a CV request and ask you for the details. Building the CV is coming soon."}};

test("approved capability catalogue entry passes the data-only contract",()=>{
  assert.equal(validateCapabilityCatalogueEntry(cv).valid,true);
  assert.equal(CAPABILITY_CATALOGUE.get("cv_and_applications").status,"intake_only");
  assert.equal(CAPABILITY_CATALOGUE.list().length,1);
});
test("catalogue rejects duplicate ids and invalid statuses",()=>{
  assert.throws(()=>createCapabilityCatalogue([cv,{...cv,label:"Duplicate"}]),/duplicate/);
  assert.equal(validateCapabilityCatalogueEntry({...cv,status:"execute_now"}).valid,false);
  const unconfigured={...cv,status:"unconfigured"};
  assert.equal(validateCapabilityCatalogueEntry(unconfigured).valid,true);
  assert.equal(createCapabilityCatalogue([unconfigured]).get(cv.id).status,"unconfigured");
  assert.equal(validateCapabilityCatalogueEntry({...cv,execute:"send"}).valid,false);
});
test("model-returned capability id must exist in the catalogue",()=>{
  const base={v:1,kind:"propose",language:"en",summary:"request",capability_id:"not_listed",
    clarification:null,confidence:"high",flags:[]};
  assert.equal(validateInterpretation(base,{registry:CAPABILITY_CATALOGUE}).reason,"UNKNOWN_CAPABILITY");
  assert.equal(validateInterpretation({...base,capability_id:"cv_and_applications"},{registry:CAPABILITY_CATALOGUE}).valid,true);
});
test("informational interpretation may reference a known catalogue entry only",()=>{
  const base={v:1,kind:"informational",language:"en",summary:"service question",capability_id:"cv_and_applications",
    clarification:null,confidence:"high",flags:[]};
  assert.equal(validateInterpretation(base,{registry:CAPABILITY_CATALOGUE}).valid,true);
  assert.equal(validateInterpretation({...base,capability_id:"unknown"},{registry:CAPABILITY_CATALOGUE}).valid,false);
});
