import test from "node:test";
import assert from "node:assert/strict";
import { channelIdentityContract } from "../src/core/contracts/channel-identity.js";

test("WhatsApp identity is E.164 and assurance level 1, not legal identity",()=>{
 const value=channelIdentityContract({channelIdentityId:"ci1",userId:"u1",channel:"whatsapp",externalId:"+27821234567",provider:"green-api",createdAt:"2026-12-25T10:00:00.000Z"});
 assert.equal(value.assuranceLevel,1);
 assert.throws(()=>channelIdentityContract({channelIdentityId:"ci1",userId:"u1",channel:"whatsapp",externalId:"27821234567@c.us",provider:"green-api",createdAt:"2026-12-25T10:00:00.000Z"}),/E.164/);
 assert.throws(()=>channelIdentityContract({channelIdentityId:"ci1",userId:"u1",channel:"whatsapp",externalId:"+27821234567",provider:"green-api",assuranceLevel:2,createdAt:"2026-12-25T10:00:00.000Z"}),/assurance level 1/);
});
