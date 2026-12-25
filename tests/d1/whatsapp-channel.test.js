import {test,before,after} from "node:test";
import assert from "node:assert/strict";
import {execFileSync} from "node:child_process";
import {createRequire} from "node:module";
import {existsSync,mkdirSync,mkdtempSync,realpathSync,rmSync} from "node:fs";
import {delimiter,dirname,join,resolve} from "node:path";
import {pathToFileURL} from "node:url";
import {createD1MessageRepository} from "../../src/core/infrastructure/d1/message-repository.js";
import {createChannelAuditService} from "../../src/core/channel/channel-audit-service.js";
function findWrangler() {
 for(const directory of (process.env.PATH??"").split(delimiter)) {
  const executable=join(directory,process.platform==="win32"?"wrangler.cmd":"wrangler");
  if(!existsSync(executable)) continue;
  try { const real=realpathSync(executable),root=dirname(dirname(real)); return createRequire(join(root,"package.json")).resolve("wrangler"); } catch {}
 }
 throw new Error("Wrangler was not found. Run through npm run test:d1.");
}
const wrangler=await import(pathToFileURL(findWrangler()).href);
if(typeof wrangler.getPlatformProxy!=="function") throw new Error("Wrangler getPlatformProxy unavailable");
const root=resolve(new URL("../..",import.meta.url).pathname),localDir=join(root,".local");
mkdirSync(localDir,{recursive:true});
const persistPath=mkdtempSync(join(localDir,"d1-channel-")),configPath=join(root,"wrangler.jsonc");
let proxy,db,repository,now="2026-12-25T10:00:00.000Z";
before(async()=>{
 execFileSync("wrangler",["d1","migrations","apply","mrai-core-local-tests","--local","--config",configPath,"--persist-to",persistPath],
  {cwd:root,stdio:"inherit",env:{...process.env,CLOUDFLARE_SEND_METRICS:"false"}});
 proxy=await wrangler.getPlatformProxy({configPath,persist:{path:persistPath},remoteBindings:false});
 db=proxy.env.DB; repository=createD1MessageRepository(db);
 await db.prepare("INSERT INTO identities(user_id,lookup_hash,lookup_key_id,status,created_at,updated_at) VALUES(?,?,?,?,?,?)")
  .bind("user-channel","hash-channel","lookup-v1","active",now,now).run();
 await db.prepare("INSERT INTO channel_identities(channel_identity_id,user_id,channel,external_id,provider,assurance_level,verified_at,created_at) VALUES(?,?,?,?,?,1,?,?)")
  .bind("ci-channel","user-channel","whatsapp","+27821234567","green-api",now,now).run();
 await db.batch([
  db.prepare("INSERT INTO channel_conversations(conversation_id,user_id,channel,status,created_at,updated_at) VALUES(?,?,?,'open',?,?)")
   .bind("conversation-channel","user-channel","whatsapp",now,now),
  db.prepare("INSERT INTO channel_audit_heads(conversation_id,sequence_no,head_hash) VALUES(?,0,NULL)").bind("conversation-channel")
 ]);
});
after(async()=>{await proxy?.dispose?.();rmSync(persistPath,{recursive:true,force:true});});

test("local D1 applies Batch B migration and preserves foreign keys",async()=>{
 const migrations=await db.prepare("SELECT name FROM d1_migrations ORDER BY id").all();
 assert.ok((migrations.results??[]).some(row=>String(row.name).includes("0003_whatsapp_channel")));
 const fk=await db.prepare("PRAGMA foreign_key_check").all();
 assert.equal((fk.results??[]).length,0);
});
test("inbound event, encrypted payload reference and audit append are atomic; duplicate survives restart",async()=>{
 const payload={payloadId:"payload-in-1",ownerUserId:"user-channel",purpose:"channel.inbound.text",keyId:"enc-v1",algorithm:"AES-256-GCM",nonceB64:"bm9uY2U=",ciphertextB64:"Y2lwaGVydGV4dA==",authTagB64:"dGFn"};
 const event={inboundEventId:"in-1",provider:"green-api",providerMessageId:"provider-1",channelIdentityId:"ci-channel",
  conversationId:"conversation-channel",messageType:"text",payloadRef:"payload-in-1",mediaRef:null,mediaMimeType:null,
  mediaSizeBytes:null,mediaFileName:null,mediaStatus:"not_applicable",receivedAt:"2026-12-25T10:00:01.000Z",
  normalizedAt:"2026-12-25T10:00:01.000Z",failureCode:null};
 await repository.insertInbound({event,payloadRecord:payload});
 const counts=await db.prepare("SELECT (SELECT COUNT(*) FROM channel_inbound_events) AS events,(SELECT COUNT(*) FROM protected_payloads) AS payloads,(SELECT COUNT(*) FROM channel_audit_events WHERE event_type='INBOUND_RECEIVED') AS audits").first();
 assert.equal(counts.events,1);assert.equal(counts.payloads,1);assert.equal(counts.audits,1);
 const audit=createChannelAuditService({repository});
 assert.equal((await audit.verifyConversation("conversation-channel")).valid,true);
 await proxy.dispose();
 proxy=await wrangler.getPlatformProxy({configPath,persist:{path:persistPath},remoteBindings:false});
 db=proxy.env.DB;repository=createD1MessageRepository(db);
 await assert.rejects(repository.insertInbound({event:{...event,inboundEventId:"in-2"},payloadRecord:{...payload,payloadId:"payload-in-2"}}),{code:"DUPLICATE_INBOUND"});
 const after=await db.prepare("SELECT (SELECT COUNT(*) FROM channel_inbound_events) AS events,(SELECT COUNT(*) FROM protected_payloads) AS payloads,(SELECT COUNT(*) FROM channel_audit_events WHERE event_type='INBOUND_RECEIVED') AS audits").first();
 assert.equal(after.events,1);assert.equal(after.payloads,1);assert.equal(after.audits,1);
});
test("media records provider metadata only and never stores a blob",async()=>{
 const event={inboundEventId:"media-1",provider:"green-api",providerMessageId:"provider-media-1",channelIdentityId:"ci-channel",
  conversationId:"conversation-channel",messageType:"photo",payloadRef:null,mediaRef:"provider-file-reference",mediaMimeType:"image/jpeg",
  mediaSizeBytes:2048,mediaFileName:"photo.jpg",mediaStatus:"refused_pending_scanner",receivedAt:"2026-12-25T10:01:00.000Z",
  normalizedAt:"2026-12-25T10:01:00.000Z",failureCode:null};
 await repository.insertInbound({event,payloadRecord:null});
 const media=await db.prepare("SELECT * FROM channel_media WHERE inbound_event_id=?").bind("media-1").first();
 assert.equal(media.media_status,"refused_pending_scanner");assert.equal(media.provider_media_ref,"provider-file-reference");
 assert.equal(media.size_bytes,2048);
 const payload=await db.prepare("SELECT payload_ref FROM channel_inbound_events WHERE inbound_event_id=?").bind("media-1").first();
 assert.equal(payload.payload_ref,null);
 const count=await db.prepare("SELECT COUNT(*) AS n FROM protected_payloads WHERE purpose LIKE 'channel.media%'").first();
 assert.equal(count.n,0);
});
test("outbound client message ID is unique and queued record is audited before send",async()=>{
 const payload={payloadId:"payload-out-1",ownerUserId:"user-channel",purpose:"channel.outbound.message",keyId:"enc-v1",algorithm:"AES-256-GCM",nonceB64:"bm9uY2U=",ciphertextB64:"Y2lwaGVydGV4dA==",authTagB64:"dGFn"};
 const message={outboundMessageId:"out-1",clientMessageId:"client-1",conversationId:"conversation-channel",taskId:null,
  messageType:"text",payloadRef:"payload-out-1",requestHash:"request-hash-1",createdAt:"2026-12-25T10:02:00.000Z",payloadRecord:payload};
 assert.equal((await repository.insertOutbound(message)).status,"queued");
 assert.equal((await repository.insertOutbound({...message,outboundMessageId:"out-2",payloadRef:"payload-out-2",
  payloadRecord:{...payload,payloadId:"payload-out-2"}})).status,"duplicate");
 const row=await repository.getOutbound("client-1");
 assert.equal(row.status,"queued");
 const audit=createChannelAuditService({repository});
 assert.equal((await audit.verifyConversation("conversation-channel")).valid,true);
 assert.equal(await repository.claimOutboundSend({clientMessageId:"client-1",startedAt:"2026-12-25T10:02:00.500Z"}),true);
 await repository.markOutboundSent({clientMessageId:"client-1",providerMessageId:"provider-out-1",sentAt:"2026-12-25T10:02:01.000Z"});
 assert.equal((await repository.getOutbound("client-1")).status,"sent");
 assert.equal((await audit.verifyConversation("conversation-channel")).valid,true);
 const fk=await db.prepare("PRAGMA foreign_key_check").all();
 assert.equal((fk.results??[]).length,0);
});
test("ambiguous provider outcome is reconciled without resending",async()=>{
 const payload={payloadId:"payload-out-2",ownerUserId:"user-channel",purpose:"channel.outbound.message",keyId:"enc-v1",algorithm:"AES-256-GCM",nonceB64:"bm9uY2U=",ciphertextB64:"Y2lwaGVydGV4dA==",authTagB64:"dGFn"};
 await repository.insertOutbound({outboundMessageId:"out-unknown",clientMessageId:"client-unknown",conversationId:"conversation-channel",
  messageType:"text",payloadRef:payload.payloadId,requestHash:"request-hash-2",createdAt:"2026-12-25T10:03:00.000Z",payloadRecord:payload});
 assert.equal(await repository.claimOutboundSend({clientMessageId:"client-unknown",startedAt:"2026-12-25T10:03:00.500Z"}),true);
 await repository.markOutboundOutcomeUnknown({clientMessageId:"client-unknown",errorCode:"TIMEOUT",occurredAt:"2026-12-25T10:03:01.000Z"});
 assert.equal((await repository.getOutbound("client-unknown")).status,"outcome_unknown");
 await repository.recordReconciliation({clientMessageId:"client-unknown",status:"sent",providerMessageId:"provider-unknown",reconciledAt:"2026-12-25T10:03:02.000Z"});
 assert.equal((await repository.getOutbound("client-unknown")).status,"sent");
 const audit=createChannelAuditService({repository});
 assert.equal((await audit.verifyConversation("conversation-channel")).valid,true);
});
