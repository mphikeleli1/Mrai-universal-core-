import { sha256Hex } from "../../security/canonical-json.js";
function duplicateError() { return Object.assign(new Error("Inbound provider message already exists"), { code:"DUPLICATE_INBOUND" }); }
async function auditStatements(db,{conversationId,eventType,occurredAt,subjectId,payloadHash,guardSql,guardValues=[]}) {
  const head=await db.prepare("SELECT sequence_no,head_hash FROM channel_audit_heads WHERE conversation_id=?").bind(conversationId).first();
  if(!head) throw Object.assign(new Error("Conversation audit head missing"),{code:"AUDIT_HEAD_MISSING"});
  const sequence=head.sequence_no+1, previousHash=head.head_hash??null;
  const integrityHash=await sha256Hex({conversationId,sequence,eventType,occurredAt,subjectId,payloadHash:payloadHash??null,previousHash});
  let updateSql="UPDATE channel_audit_heads SET sequence_no=?,head_hash=? WHERE conversation_id=? AND sequence_no=? AND head_hash IS ?";
  if(guardSql) updateSql += " AND ("+guardSql+")";
  const update=db.prepare(updateSql).bind(sequence,integrityHash,conversationId,head.sequence_no,previousHash,...guardValues);
  let insertSql="INSERT INTO channel_audit_events(audit_event_id,conversation_id,sequence_no,event_type,occurred_at,subject_id,payload_hash,previous_hash,integrity_hash) SELECT ?,?,?,?,?,?,?,?,? WHERE EXISTS (SELECT 1 FROM channel_audit_heads WHERE conversation_id=? AND sequence_no=? AND head_hash=?)";
  if(guardSql) insertSql += " AND ("+guardSql+")";
  const insert=db.prepare(insertSql).bind("audit:"+subjectId+":"+eventType,conversationId,sequence,eventType,occurredAt,subjectId,payloadHash??null,previousHash,integrityHash,conversationId,sequence,integrityHash,...guardValues);
  const guard=guardSql?db.prepare(guardSql).bind(...guardValues):null;
  return {statements:[update,insert],guard,sequence,integrityHash};
}
export function createD1MessageRepository(db) {
  async function first(sql,values=[]) { return db.prepare(sql).bind(...values).first(); }
  return {
    async findOrCreateChannelIdentity({provider,externalId,now,idGenerator,identityService,lookupKeyId}) {
      let row=await first("SELECT * FROM channel_identities WHERE channel='whatsapp' AND external_id=? AND revoked_at IS NULL",[externalId]);
      if(row) return {channelIdentityId:row.channel_identity_id,userId:row.user_id,externalId:row.external_id,provider:row.provider};
      const identity=await identityService.create({externalSubject:"whatsapp:"+externalId,keyId:lookupKeyId}), id=idGenerator.next();
      try {
        await db.prepare("INSERT INTO channel_identities(channel_identity_id,user_id,channel,external_id,provider,assurance_level,verified_at,created_at) VALUES(?,?,?,?,?,1,?,?)").bind(id,identity.userId,"whatsapp",externalId,provider,now,now).run();
      } catch(error) {
        row=await first("SELECT * FROM channel_identities WHERE channel='whatsapp' AND external_id=? AND revoked_at IS NULL",[externalId]);
        if(!row) throw error;
        return {channelIdentityId:row.channel_identity_id,userId:row.user_id,externalId:row.external_id,provider:row.provider};
      }
      return {channelIdentityId:id,userId:identity.userId,externalId,provider};
    },
    async findOrCreateConversation({userId,channel="whatsapp",now,idGenerator}) {
      let row=await first("SELECT * FROM channel_conversations WHERE user_id=? AND channel=? AND status='open'",[userId,channel]);
      if(row) {
        await db.prepare("INSERT OR IGNORE INTO channel_audit_heads(conversation_id,sequence_no,head_hash) VALUES(?,0,NULL)").bind(row.conversation_id).run();
        return {conversationId:row.conversation_id,userId:row.user_id,status:row.status,currentTaskId:row.current_task_id};
      }
      const id=idGenerator.next();
      try {
        await db.batch([
          db.prepare("INSERT INTO channel_conversations(conversation_id,user_id,channel,status,created_at,updated_at) VALUES(?,?,?,'open',?,?)").bind(id,userId,channel,now,now),
          db.prepare("INSERT INTO channel_audit_heads(conversation_id,sequence_no,head_hash) VALUES(?,0,NULL)").bind(id)
        ]);
      } catch(error) {
        row=await first("SELECT * FROM channel_conversations WHERE user_id=? AND channel=? AND status='open'",[userId,channel]);
        if(!row) throw error;
        await db.prepare("INSERT OR IGNORE INTO channel_audit_heads(conversation_id,sequence_no,head_hash) VALUES(?,0,NULL)").bind(row.conversation_id).run();
        return {conversationId:row.conversation_id,userId:row.user_id,status:row.status,currentTaskId:row.current_task_id};
      }
      return {conversationId:id,userId,status:"open",currentTaskId:null};
    },
    async getConversationIdentity(channelIdentityId) {
      return first("SELECT external_id,provider,channel_identity_id FROM channel_identities WHERE channel_identity_id=? AND revoked_at IS NULL",[channelIdentityId]);
    },
    async getConversationRecipient(conversationId) {
      return first("SELECT i.external_id FROM channel_identities i JOIN channel_conversations c ON c.user_id=i.user_id WHERE c.conversation_id=? AND i.revoked_at IS NULL ORDER BY i.created_at DESC LIMIT 1",[conversationId]);
    },
    async insertInbound({event,payloadRecord}) {
      const payloadHash=payloadRecord?await sha256Hex(payloadRecord.ciphertextB64):null;
      const audit=await auditStatements(db,{conversationId:event.conversationId,eventType:"INBOUND_RECEIVED",occurredAt:event.receivedAt,subjectId:event.inboundEventId,payloadHash});
      const statements=[...audit.statements];
      if(payloadRecord) statements.push(db.prepare("INSERT INTO protected_payloads(payload_id,owner_user_id,purpose,key_id,algorithm,nonce_b64,ciphertext_b64,auth_tag_b64,created_at,expires_at) SELECT ?,?,?,?,?,?,?,?,?,? WHERE EXISTS (SELECT 1 FROM channel_audit_events WHERE audit_event_id=?)")
        .bind(payloadRecord.payloadId,payloadRecord.ownerUserId,payloadRecord.purpose,payloadRecord.keyId,payloadRecord.algorithm,payloadRecord.nonceB64,payloadRecord.ciphertextB64,payloadRecord.authTagB64,event.receivedAt,null,"audit:"+event.inboundEventId+":INBOUND_RECEIVED"));
      statements.push(db.prepare("INSERT INTO channel_inbound_events(inbound_event_id,provider,provider_message_id,channel_identity_id,conversation_id,message_type,payload_ref,media_ref,media_mime_type,media_size_bytes,media_file_name,media_status,status,dedup_status,received_at,normalized_at,failure_code) SELECT ?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,? WHERE EXISTS (SELECT 1 FROM channel_audit_events WHERE audit_event_id=?)")
        .bind(event.inboundEventId,event.provider,event.providerMessageId,event.channelIdentityId,event.conversationId,event.messageType,event.payloadRef,event.mediaRef,event.mediaMimeType,event.mediaSizeBytes,event.mediaFileName,event.mediaStatus,"received","new",event.receivedAt,event.normalizedAt,event.failureCode,"audit:"+event.inboundEventId+":INBOUND_RECEIVED"));
      if(["voice","photo","document"].includes(event.messageType)) statements.push(db.prepare("INSERT INTO channel_media(media_id,inbound_event_id,provider_media_ref,mime_type,size_bytes,file_name,media_status,created_at) SELECT ?,?,?,?,?,?,'refused_pending_scanner',? WHERE EXISTS (SELECT 1 FROM channel_inbound_events WHERE inbound_event_id=?)")
        .bind(event.inboundEventId,event.inboundEventId,event.mediaRef,event.mediaMimeType,event.mediaSizeBytes,event.mediaFileName,event.receivedAt,event.inboundEventId));
      try {
        const results=await db.batch(statements);
        if(results[0]?.meta?.changes!==1 || results[1]?.meta?.changes!==1) throw Object.assign(new Error("Audit head changed during inbound write"),{code:"AUDIT_CONCURRENCY_CONFLICT"});
        const eventResult=results[payloadRecord?3:2];
        if(eventResult?.meta?.changes!==1) throw Object.assign(new Error("Inbound event was not durably inserted"),{code:"INBOUND_WRITE_FAILED"});
      } catch(error) {
        const existing=await first("SELECT inbound_event_id FROM channel_inbound_events WHERE provider=? AND provider_message_id=?",[event.provider,event.providerMessageId]);
        if(existing) throw duplicateError();
        throw error;
      }
      return {status:"new",inboundEventId:event.inboundEventId};
    },
    async getInbound(id) { return first("SELECT e.*,c.user_id FROM channel_inbound_events e JOIN channel_conversations c ON c.conversation_id=e.conversation_id WHERE e.inbound_event_id=?",[id]); },
    async getInboundByProvider(provider,id) { return first("SELECT * FROM channel_inbound_events WHERE provider=? AND provider_message_id=?",[provider,id]); },
    async markProcessing(id,now,leaseSeconds=60) {
      const staleBefore=new Date(Date.parse(now)-leaseSeconds*1000).toISOString();
      const r=await db.prepare("UPDATE channel_inbound_events SET status='processing',processing_started_at=?,processing_attempts=processing_attempts+1 WHERE inbound_event_id=? AND (status='received' OR (status='processing' AND processing_started_at<?))")
        .bind(now,id,staleBefore).run();
      if(r.meta?.changes!==1) throw Object.assign(new Error("Inbound event is already being processed"),{code:"INBOUND_STATE_CONFLICT"});
    },
    async markProcessed(id,failureCode=null) {
      const r=await db.prepare("UPDATE channel_inbound_events SET status=?,failure_code=COALESCE(?,failure_code) WHERE inbound_event_id=? AND status='processing'").bind(failureCode?"unsupported":"processed",failureCode,id).run();
      if(r.meta?.changes!==1) throw Object.assign(new Error("Inbound event processing state changed"),{code:"INBOUND_STATE_CONFLICT"});
    },
    async insertOutbound(message) {
      const payloadHash=message.payloadRecord?await sha256Hex(message.payloadRecord.ciphertextB64):null;
      const audit=await auditStatements(db,{conversationId:message.conversationId,eventType:"OUTBOUND_QUEUED",occurredAt:message.createdAt,subjectId:message.outboundMessageId,payloadHash});
      const statements=[...audit.statements];
      if(message.payloadRecord) statements.push(db.prepare("INSERT INTO protected_payloads(payload_id,owner_user_id,purpose,key_id,algorithm,nonce_b64,ciphertext_b64,auth_tag_b64,created_at,expires_at) SELECT ?,?,?,?,?,?,?,?,?,? WHERE EXISTS (SELECT 1 FROM channel_audit_events WHERE audit_event_id=?)")
        .bind(message.payloadRecord.payloadId,message.payloadRecord.ownerUserId,message.payloadRecord.purpose,message.payloadRecord.keyId,message.payloadRecord.algorithm,message.payloadRecord.nonceB64,message.payloadRecord.ciphertextB64,message.payloadRecord.authTagB64,message.createdAt,null,"audit:"+message.outboundMessageId+":OUTBOUND_QUEUED"));
      statements.push(db.prepare("INSERT INTO channel_outbound_messages(outbound_message_id,client_message_id,conversation_id,task_id,message_type,payload_ref,request_hash,provider_attempt_started_at,status,reconciliation_attempts,created_at) SELECT ?,?,?,?,?,?,?,NULL,'queued',0,? WHERE EXISTS (SELECT 1 FROM channel_audit_events WHERE audit_event_id=?)")
        .bind(message.outboundMessageId,message.clientMessageId,message.conversationId,message.taskId??null,message.messageType,message.payloadRef,message.requestHash,message.createdAt,"audit:"+message.outboundMessageId+":OUTBOUND_QUEUED"));
      try {
        const results=await db.batch(statements);
        if(results[0]?.meta?.changes!==1 || results[1]?.meta?.changes!==1) throw Object.assign(new Error("Audit head changed during outbound write"),{code:"AUDIT_CONCURRENCY_CONFLICT"});
        if(results[results.length-1]?.meta?.changes!==1) throw Object.assign(new Error("Queued outbound record was not persisted"),{code:"OUTBOUND_WRITE_FAILED"});
        return {status:"queued"};
      } catch(error) {
        const row=await first("SELECT * FROM channel_outbound_messages WHERE client_message_id=?",[message.clientMessageId]);
        if(row) {
          if(row.request_hash!==message.requestHash) throw Object.assign(new Error("Client message ID was reused with different content"),{code:"IDEMPOTENCY_KEY_REUSE"});
          return {status:"duplicate",row};
        }
        throw error;
      }
    },
    async _updateOutboundWithAudit({clientMessageId,eventType,occurredAt,sql,values}) {
      const row=await first("SELECT conversation_id,outbound_message_id FROM channel_outbound_messages WHERE client_message_id=?",[clientMessageId]);
      if(!row) throw new Error("Outbound message not found");
      const auditId="audit:"+row.outbound_message_id+":"+eventType;
      const audit=await auditStatements(db,{conversationId:row.conversation_id,eventType,occurredAt,
        subjectId:row.outbound_message_id+":"+eventType,payloadHash:null,
        guardSql:"EXISTS (SELECT 1 FROM channel_outbound_messages WHERE client_message_id=? AND status='queued' AND provider_attempt_started_at IS NOT NULL)",
        guardValues:[clientMessageId]});
      const update=db.prepare(sql).bind(...values,auditId);
      const results=await db.batch([...audit.statements,update]);
      if(results[0]?.meta?.changes!==1 || results[1]?.meta?.changes!==1 || results[2]?.meta?.changes!==1)
        throw Object.assign(new Error("Outbound state or audit chain conflict"),{code:"OUTBOUND_STATE_CONFLICT"});
    },
    async markOutboundSent({clientMessageId,providerMessageId,sentAt}) {
      return this._updateOutboundWithAudit({clientMessageId,eventType:"OUTBOUND_SENT",occurredAt:sentAt,
        sql:"UPDATE channel_outbound_messages SET status='sent',provider_message_id=?,sent_at=? WHERE client_message_id=? AND status='queued' AND provider_attempt_started_at IS NOT NULL AND EXISTS (SELECT 1 FROM channel_audit_events WHERE audit_event_id=?)",
        values:[providerMessageId,sentAt,clientMessageId]});
    },
    async markOutboundOutcomeUnknown({clientMessageId,errorCode,occurredAt}) {
      const row=await first("SELECT conversation_id,outbound_message_id FROM channel_outbound_messages WHERE client_message_id=?",[clientMessageId]);
      if(!row) throw new Error("Outbound message not found");
      const audit=await auditStatements(db,{conversationId:row.conversation_id,eventType:"OUTBOUND_OUTCOME_UNKNOWN",occurredAt,subjectId:row.outbound_message_id+":OUTBOUND_OUTCOME_UNKNOWN",guardSql:"EXISTS (SELECT 1 FROM channel_outbound_messages WHERE client_message_id=? AND status='queued' AND provider_attempt_started_at IS NOT NULL)",guardValues:[clientMessageId]});
      const aid="audit:"+row.outbound_message_id+":OUTBOUND_OUTCOME_UNKNOWN";
      const results=await db.batch([...audit.statements,db.prepare("UPDATE channel_outbound_messages SET status='outcome_unknown',last_error_code=? WHERE client_message_id=? AND status='queued' AND provider_attempt_started_at IS NOT NULL AND EXISTS (SELECT 1 FROM channel_audit_events WHERE audit_event_id=?)").bind(errorCode??"PROVIDER_OUTCOME_UNKNOWN",clientMessageId,aid)]);
      if(results.some(x=>x?.meta?.changes!==1)) throw Object.assign(new Error("Outbound state/audit conflict"),{code:"OUTBOUND_STATE_CONFLICT"});
    },
    async markOutboundFailed({clientMessageId,errorCode,occurredAt}) {
      const row=await first("SELECT conversation_id,outbound_message_id FROM channel_outbound_messages WHERE client_message_id=?",[clientMessageId]);
      if(!row) throw new Error("Outbound message not found");
      const audit=await auditStatements(db,{conversationId:row.conversation_id,eventType:"OUTBOUND_FAILED",occurredAt,subjectId:row.outbound_message_id+":OUTBOUND_FAILED",guardSql:"EXISTS (SELECT 1 FROM channel_outbound_messages WHERE client_message_id=? AND status='queued' AND provider_attempt_started_at IS NOT NULL)",guardValues:[clientMessageId]});
      const aid="audit:"+row.outbound_message_id+":OUTBOUND_FAILED";
      const results=await db.batch([...audit.statements,db.prepare("UPDATE channel_outbound_messages SET status='failed',last_error_code=? WHERE client_message_id=? AND status='queued' AND provider_attempt_started_at IS NOT NULL AND EXISTS (SELECT 1 FROM channel_audit_events WHERE audit_event_id=?)").bind(errorCode??"PROVIDER_SEND_FAILED",clientMessageId,aid)]);
      if(results.some(x=>x?.meta?.changes!==1)) throw Object.assign(new Error("Outbound state/audit conflict"),{code:"OUTBOUND_STATE_CONFLICT"});
    },
    async getOutbound(id) { return first("SELECT * FROM channel_outbound_messages WHERE client_message_id=?",[id]); },
    async claimOutboundSend({clientMessageId,startedAt}) {
      const r=await db.prepare("UPDATE channel_outbound_messages SET provider_attempt_started_at=? WHERE client_message_id=? AND status='queued' AND provider_attempt_started_at IS NULL")
        .bind(startedAt,clientMessageId).run();
      return r.meta?.changes===1;
    },
    async recordReconciliation({clientMessageId,status,providerMessageId,reconciledAt}) {
      const row=await first("SELECT conversation_id,outbound_message_id FROM channel_outbound_messages WHERE client_message_id=?",[clientMessageId]);
      if(!row) throw new Error("Outbound message not found");
      const eventType="OUTBOUND_RECONCILED";
      const audit=await auditStatements(db,{conversationId:row.conversation_id,eventType,occurredAt:reconciledAt,subjectId:row.outbound_message_id+":"+eventType+":"+reconciledAt,guardSql:"EXISTS (SELECT 1 FROM channel_outbound_messages WHERE client_message_id=? AND status='outcome_unknown')",guardValues:[clientMessageId]});
      const aid="audit:"+row.outbound_message_id+":"+eventType+":"+reconciledAt;
      const results=await db.batch([...audit.statements,db.prepare("UPDATE channel_outbound_messages SET status=?,provider_message_id=COALESCE(?,provider_message_id),reconciliation_attempts=reconciliation_attempts+1,reconciled_at=? WHERE client_message_id=? AND status='outcome_unknown' AND EXISTS (SELECT 1 FROM channel_audit_events WHERE audit_event_id=?)").bind(status,providerMessageId??null,reconciledAt,clientMessageId,aid)]);
      if(results.some(x=>x?.meta?.changes!==1)) throw Object.assign(new Error("Outbound reconciliation conflict"),{code:"RECONCILIATION_CONFLICT"});
    },
    async listChannelAuditEvents(conversationId) {
      const result=await db.prepare("SELECT * FROM channel_audit_events WHERE conversation_id=? ORDER BY sequence_no ASC").bind(conversationId).all();
      return (result.results??[]).map(row=>({auditEventId:row.audit_event_id,conversationId:row.conversation_id,sequenceNo:row.sequence_no,
        eventType:row.event_type,occurredAt:row.occurred_at,subjectId:row.subject_id,payloadHash:row.payload_hash,
        previousHash:row.previous_hash,integrityHash:row.integrity_hash}));
    },
    async getChannelAuditHead(conversationId) {
      const row=await first("SELECT sequence_no,head_hash FROM channel_audit_heads WHERE conversation_id=?",[conversationId]);
      return row?{sequenceNo:row.sequence_no,headHash:row.head_hash}:null;
    },
    async updateDelivery({providerMessageId,status}) {
      if(!["delivered","read","failed"].includes(status)) throw new TypeError("Invalid delivery status");
      const r=await db.prepare("UPDATE channel_outbound_messages SET status=? WHERE provider_message_id=? AND status IN ('sent','delivered','read')").bind(status,providerMessageId).run();
      return r.meta?.changes===1;
    }
  };
}
