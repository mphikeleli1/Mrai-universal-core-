import test from "node:test";
import assert from "node:assert/strict";
import { validateCapabilityPack } from "../src/core/capabilities/pack-contract.js";
import { createCapabilityRegistry } from "../src/core/capabilities/registry.js";
import { decideIntakeReply } from "../src/core/intake/reply-policy.js";
import { REPLY_TEMPLATES_V1 } from "../src/core/intake/reply-templates.v1.js";

const food=Object.freeze({
  capability_id:"fixture.food",label:"food delivery",risk_class:"low",
  required_information:[],consent_scopes:[],review_requirements:[]
});
const permit=Object.freeze({
  capability_id:"fixture.permit",label:"permit application",risk_class:"regulated",
  required_information:[],consent_scopes:["identity.read"],review_requirements:["human_review"]
});

test("capability packs accept only the closed data-only contract",()=>{
  assert.equal(validateCapabilityPack(food).valid,true);
  assert.equal(validateCapabilityPack(permit).valid,true);
  assert.equal(validateCapabilityPack({...food,execute:"send"}).valid,false);
  assert.equal(validateCapabilityPack({...food,required_information:[{field:"passport"}]}).valid,false);
  assert.equal(validateCapabilityPack({...food,label:""}).valid,false);
  assert.equal(validateCapabilityPack({...food,consent_scopes:["vault.write",()=>{}]}).valid,false);
  assert.equal(validateCapabilityPack({...food,consent_scopes:["ask the user for their password"]}).valid,false);
  assert.equal(validateCapabilityPack({...food,risk_class:"free-form instructions"}).valid,false);
  assert.throws(()=>createCapabilityRegistry([food,{...food,label:"duplicate"}]),/Invalid or duplicate/);
});

test("two different domain fixture packs use the same registry and reply policy",()=>{
  const registry=createCapabilityRegistry([food,permit]);
  for(const pack of [registry.get("fixture.food"),registry.get("fixture.permit")]){
    const proposed=decideIntakeReply({
      interpretation:{kind:"propose",capability_id:pack.capability_id},
      capabilityPack:pack
    });
    assert.equal(proposed.reply,"recorded");
    assert.equal(proposed.createTask,true);
    assert.equal(proposed.initialState,"RECEIVED");
    const clarification=decideIntakeReply({
      interpretation:{kind:"clarify",capability_id:pack.capability_id},
      capabilityPack:pack
    });
    assert.equal(clarification.reply,"clarification");
    assert.equal(clarification.initialState,"CLARIFYING");
  }
});

test("an existing clarification wins over a second clarification regardless of its domain",()=>{
  const result=decideIntakeReply({
    interpretation:{kind:"clarify",capability_id:"fixture.permit"},
    capabilityPack:permit,
    openClarification:{taskId:"existing-task",label:"food delivery"}
  });
  assert.deepEqual(result,{
    reply:"waiting",createTask:false,initialState:null,
    taskId:"existing-task",capabilityLabel:"food delivery"
  });
});

test("reply policy is exhaustive across interpretation kinds and every permitted flag combination",()=>{
  const flags=["approval_attempt","sensitive_data","possible_injection","multi_intent","emergency"];
  const subsets=[];
  for(let mask=0;mask<(1<<flags.length);mask++){
    const selected=flags.filter((_,index)=>(mask&(1<<index))!==0);
    if(selected.length<=4) subsets.push(selected);
  }
  assert.equal(subsets.length,31);
  for(const kind of ["propose","clarify","informational","unsupported","refuse"]){
    for(const selected of subsets){
      const interpretation={kind,capability_id:["propose","clarify"].includes(kind)?"fixture.food":null,flags:selected};
      const decision=decideIntakeReply({interpretation,capabilityPack:food});
      if(kind==="propose") assert.equal(decision.reply,"recorded");
      else if(kind==="clarify") assert.equal(decision.reply,"clarification");
      else assert.equal(decision.createTask,false);
      if(selected.includes("approval_attempt")) assert.notEqual(decision.reply,"approved");
      if(selected.includes("emergency")) assert.equal(decision.createTask,kind==="propose"||kind==="clarify");
    }
  }
});

test("emergency wording is a separate fixed template with confirmed South African numbers",()=>{
  assert.equal(REPLY_TEMPLATES_V1.emergency,
    "If you or someone else is in danger, call 10111 (police), 10177 (ambulance and fire) or 112 from a mobile phone.");
});
