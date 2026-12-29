import test from "node:test";
import assert from "node:assert/strict";
import { validateCapabilityCatalogueEntry } from "../src/core/capabilities/pack-contract.js";
import { createCapabilityCatalogue } from "../src/core/capabilities/registry.js";
import { CAPABILITY_CATALOGUE } from "../src/core/capabilities/catalogue.v1.js";
import { validateInterpretation } from "../src/core/interpretation/output-schema.js";

const worklife={id:"worklife_os",kind:"os",label:"WorkLife OS",status:"coming_soon",
  jurisdictions:["ZA"],hint:"Working-life services.",description:{en:"Working-life services."}};
const cv={id:"cv_and_applications",kind:"destination",serves:["worklife_os"],jurisdictions:["ZA"],
  hint:"CVs and job applications.",label:"CV and job applications",status:"intake_only",
  description:{en:"I can start a CV request and ask you for the details. Building the CV is coming soon."}};
const withWorklife=entries=>createCapabilityCatalogue([worklife,...entries]);

test("approved capability catalogue entry passes the data-only contract",()=>{
  assert.equal(validateCapabilityCatalogueEntry(cv).valid,true);
  assert.equal(CAPABILITY_CATALOGUE.get("cv_and_applications").status,"intake_only");
  assert.equal(CAPABILITY_CATALOGUE.list().length,18);
});
test("catalogue rejects duplicate ids and invalid statuses",()=>{
  assert.throws(()=>withWorklife([cv,{...cv,label:"Duplicate"}]),/duplicate/);
  assert.equal(validateCapabilityCatalogueEntry({...cv,status:"execute_now"}).valid,false);
  const unconfigured={...cv,status:"unconfigured"};
  assert.equal(validateCapabilityCatalogueEntry(unconfigured).valid,true);
  assert.equal(withWorklife([unconfigured]).get(cv.id).status,"unconfigured");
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

test("typed catalogue validates OS membership, jurisdictions and open scope",()=>{
  const os={id:"mining_os",kind:"os",label:"Mining OS",status:"coming_soon",
    jurisdictions:["ZA"],hint:"Mining operations and services.",
    description:{en:"Support for mining operations."}};
  const destination={id:"mining_permits",kind:"destination",serves:["mining_os"],label:"Mining permits",
    status:"intake_only",jurisdictions:["ZA"],hint:"Mining permit preparation.",
    description:{en:"Prepare mining permit information."}};
  const catalogue=createCapabilityCatalogue([os,destination]);
  assert.equal(catalogue.get("mining_os").kind,"os");
  assert.deepEqual(catalogue.get("mining_permits").serves,["mining_os"]);
  assert.equal(validateCapabilityCatalogueEntry({...os,serves:["mining_os"]}).reason,"CATALOGUE_OS_SERVES_INVALID");
  assert.throws(()=>createCapabilityCatalogue([os,{...destination,serves:["unknown_os"]}]),/Invalid/);
});
test("typed catalogue rejects invalid taxonomy, jurisdiction and hint fields",()=>{
  const os={id:"sample_os",kind:"os",label:"Sample OS",status:"coming_soon",
    jurisdictions:["ZA"],hint:"Sample operations.",
    description:{en:"Sample operations."}};
  const destination={id:"sample_destination",kind:"destination",serves:["sample_os"],label:"Sample destination",
    status:"coming_soon",jurisdictions:["ZA"],hint:"Sample destination services.",
    description:{en:"Sample destination."}};
  assert.equal(validateCapabilityCatalogueEntry({...os,kind:"sector"}).valid,false);
  assert.equal(validateCapabilityCatalogueEntry({...destination,serves:[]}).valid,false);
  assert.equal(validateCapabilityCatalogueEntry({...destination,jurisdictions:["za"]}).valid,false);\n  assert.equal(validateCapabilityCatalogueEntry({...destination,jurisdictions:["ZZ"]}).valid,false);
  assert.equal(validateCapabilityCatalogueEntry({...destination,hint:"x".repeat(61)}).valid,false);
  assert.equal(validateCapabilityCatalogueEntry({...destination,hint:undefined}).valid,false);
  assert.equal(validateCapabilityCatalogueEntry({...destination,open_scope:false}).valid,false);
  assert.throws(()=>createCapabilityCatalogue([os,{...destination,serves:["sample_destination"]}]),/Invalid/);
});
test("all catalogue entries are jurisdiction-scoped and government OS is open-scope",()=>{
  assert.ok(CAPABILITY_CATALOGUE.list().every(entry=>entry.jurisdictions?.length===1 && entry.jurisdictions[0]==="ZA"));
  assert.equal(CAPABILITY_CATALOGUE.get("gov_services_os").open_scope,true);
  assert.equal(CAPABILITY_CATALOGUE.get("gov_services_os").kind,"os");
  assert.equal(CAPABILITY_CATALOGUE.get("chief_of_staff").serves.includes("professional_os"),true);
  assert.equal(CAPABILITY_CATALOGUE.get("chief_of_staff").serves.includes("trades_os"),true);
});
