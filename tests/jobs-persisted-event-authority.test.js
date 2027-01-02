import test from "node:test";
import assert from "node:assert/strict";
import {
  createJobsPersistedEventResolver,
  isVerifiedPersistedJobsEventProof,
  getVerifiedPersistedJobsEventMessageText
} from "../src/core/jobs/persisted-event-authority.js";

const valid = Object.freeze({
  interpretationId:"interpretation-1", ownerUserId:"owner-1", inboundEventId:"event-1",
  channel:"whatsapp", providerEventType:"incomingMessageReceived",
  conversationId:"conversation-1", routeId:"route-1", receivedAt:"2027-01-01T10:00:00.000Z",
  sealed:{payloadId:"payload-1",ownerUserId:"owner-1",purpose:"whatsapp-inbound"}
});

test("persisted-event resolver issues an opaque proof and keeps message text outside the proof", async () => {
  const resolver=createJobsPersistedEventResolver({
    repository:{getForInterpretation:async()=>valid},
    payloadSealer:{open:async()=>JSON.stringify({type:"text",text:"I AGREE TO CV AND JOB SEARCH"})}
  });
  const proof=await resolver.resolve("interpretation-1");
  assert.equal(isVerifiedPersistedJobsEventProof(proof),true);
  assert.equal(Object.hasOwn(proof,"text"),false);
  assert.equal(getVerifiedPersistedJobsEventMessageText(proof),"I AGREE TO CV AND JOB SEARCH");
  assert.equal(isVerifiedPersistedJobsEventProof({...proof}),false);
});

test("persisted-event resolver fails closed for missing route, wrong event and unreadable payload", async t => {
  for (const [label,row,open] of [
    ["missing route",{...valid,routeId:null},async()=>JSON.stringify({type:"text",text:"hello"})],
    ["wrong provider event",{...valid,providerEventType:"outgoingMessageStatus"},async()=>JSON.stringify({type:"text",text:"hello"})],
    ["unreadable payload",valid,async()=>{throw new Error("decrypt failure");}],
    ["non-text payload",valid,async()=>JSON.stringify({type:"location",latitude:1,longitude:2})]
  ]) {
    await t.test(label,async()=>{
      const resolver=createJobsPersistedEventResolver({
        repository:{getForInterpretation:async()=>row},
        payloadSealer:{open}
      });
      assert.equal(await resolver.resolve("interpretation-1"),null);
    });
  }
  assert.throws(()=>getVerifiedPersistedJobsEventMessageText({ownerUserId:"owner-1"}),/Core-verified/u);
});
