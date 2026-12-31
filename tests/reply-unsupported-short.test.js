import test from "node:test";
import assert from "node:assert/strict";
import { CAPABILITY_CATALOGUE } from "../src/core/capabilities/catalogue.v1.js";
import { composeIntakeReply } from "../src/core/intake/reply-composer.v2.js";

const value=(kind,extra={})=>({kind,language:"en",summary:"x",capability_id:null,clarification:null,...extra});

test("unsupported reply is short, names what works now, and has no full menu",()=>{
  const reply=composeIntakeReply({interpretation:value("unsupported"),catalogue:CAPABILITY_CATALOGUE});
  assert.match(reply,/I can't help with that request yet\./);
  assert.match(reply,/Right now I can help with: .*CV and job applications/);
  assert.match(reply,/Send Hi/);
  assert.doesNotMatch(reply,/Coming soon:|Not configured:|other government services/);
  assert.ok(reply.length<250);
});

test("coming-soon informational reply does not repeat itself when the description says it",()=>{
  const catalogue=[{id:"soon",label:"Soon service",status:"coming_soon",description:{en:"Soon service support is coming soon."}}];
  const reply=composeIntakeReply({interpretation:value("informational",{capability_id:"soon"}),catalogue});
  assert.equal(reply,"Soon service support is coming soon.");
});
