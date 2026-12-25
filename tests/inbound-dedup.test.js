import test from "node:test";
import assert from "node:assert/strict";
import { createInboundDeduplicator } from "../src/core/channel/inbound-dedup.js";

test("deduplicator persists through repository and treats provider unique conflict as duplicate",async()=>{
 let rows=new Map();
 const repository={async insertInbound({event}) {
   const key=event.provider+":"+event.providerMessageId;
   if(rows.has(key)) throw Object.assign(new Error("UNIQUE constraint failed: channel_inbound_events.provider, channel_inbound_events.provider_message_id"),{code:"SQLITE_CONSTRAINT_UNIQUE"});
   rows.set(key,event.inboundEventId);
 }};
 const dedup=createInboundDeduplicator({repository});
 const event={provider:"green-api",providerMessageId:"provider-1",inboundEventId:"event-1"};
 assert.equal((await dedup.accept(event)).status,"new");
 assert.equal((await dedup.accept({...event,inboundEventId:"event-2"})).status,"duplicate");
 assert.equal(rows.size,1);
});
