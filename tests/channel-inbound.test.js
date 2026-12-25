import test from "node:test";
import assert from "node:assert/strict";
import { createMessageNormalizer } from "../src/core/channel/message-normalizer.js";
import { inboundEventContract } from "../src/core/contracts/inbound-event.js";

test("normalizes text without losing meaning and rejects empty or oversized text",()=>{
 const n=createMessageNormalizer({maxTextLength:30});
 assert.deepEqual(n.normalize({type:"text",text:"  hello   world\r\nagain  "}),{supported:true,messageType:"text",text:"hello world\nagain"});
 assert.equal(n.normalize({type:"text",text:"  "}).failureCode,"empty_text");
 assert.equal(n.normalize({type:"text",text:"x".repeat(31)}).failureCode,"text_too_long");
});
test("normalizes links without fetching them",()=>{
 const result=createMessageNormalizer().normalize({type:"link",url:"https://example.com/path"});
 assert.equal(result.supported,true); assert.equal(result.url,"https://example.com/path");
 assert.equal(createMessageNormalizer().normalize({type:"link",url:"javascript:alert(1)"}).supported,false);
});
test("media is refused pending scanner and no file content is accepted",()=>{
 const result=createMessageNormalizer().normalize({type:"photo",mediaRef:"provider-ref",mimeType:"image/jpeg",sizeBytes:1024,fileName:"photo.jpg"});
 assert.equal(result.mediaStatus,"refused_pending_scanner");
 assert.equal(result.mediaRef,"provider-ref");
 assert.equal("bytes" in result,false);
 assert.equal("download" in result,false);
});
test("inbound text requires protected payload reference and media forbids payload storage",()=>{
 const base={inboundEventId:"i1",provider:"green-api",providerMessageId:"p1",channelIdentityId:"ci1",conversationId:"c1",receivedAt:"2026-12-25T10:00:00.000Z",normalizedAt:"2026-12-25T10:00:00.000Z"};
 assert.throws(()=>inboundEventContract({...base,messageType:"text",payloadRef:null}),/protected payload/);
 assert.throws(()=>inboundEventContract({...base,messageType:"photo",mediaRef:"m1",mediaStatus:"refused_pending_scanner",payloadRef:"p1"}),/never stored/);
 assert.equal(inboundEventContract({...base,messageType:"photo",mediaRef:"m1",mediaStatus:"refused_pending_scanner"}).messageType,"photo");
});
