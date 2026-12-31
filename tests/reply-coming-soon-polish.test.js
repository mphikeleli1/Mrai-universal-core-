import test from "node:test";
import assert from "node:assert/strict";
import { CAPABILITY_CATALOGUE } from "../src/core/capabilities/catalogue.v1.js";
import { createCapabilityCatalogue } from "../src/core/capabilities/registry.js";
import { decideIntakeReply } from "../src/core/intake/reply-policy.js";
import { composeIntakeReply } from "../src/core/intake/reply-composer.v2.js";

const value=(kind,extra={})=>({kind,language:"en",summary:"x",capability_id:null,clarification:null,...extra});
const NOW=" Right now I can help with: CV and job applications. Send Hi to see what I can help with.";

test("coming-soon reply says what works now and how to see the menu",()=>{
  const entry=CAPABILITY_CATALOGUE.get("municipal_services");
  const proposal=value("propose",{capability_id:entry?.id || "municipal_services"});
  const decision=decideIntakeReply({interpretation:proposal,capabilityPack:entry});
  const reply=composeIntakeReply({interpretation:proposal,decision,catalogue:CAPABILITY_CATALOGUE});
  assert.equal(reply,entry.label+" is coming soon, so I can't help with that yet."+NOW);
  assert.doesNotMatch(reply,/Coming soon:|Not configured:/);
});

test("coming-soon reply with nothing working yet keeps only the menu hint",()=>{
  const catalogue=createCapabilityCatalogue([
    {id:"fixture_os",kind:"os",label:"Fixture OS",status:"coming_soon",jurisdictions:["ZA"],hint:"Fixture.",description:{en:"Fixture."}},
    {id:"future_service",kind:"destination",serves:["fixture_os"],label:"Future service",status:"coming_soon",jurisdictions:["ZA"],hint:"Future.",description:{en:"Future."}}
  ]);
  const reply=composeIntakeReply({interpretation:value("propose",{capability_id:"future_service"}),catalogue});
  assert.equal(reply,"Future service is coming soon, so I can't help with that yet. Send Hi to see what I can help with.");
});
