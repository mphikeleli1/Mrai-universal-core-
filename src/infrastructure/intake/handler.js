import { validateInterpretation } from "../../core/interpretation/output-schema.js";
import { decideIntakeReply } from "../../core/intake/reply-policy.js";
import { REPLY_TEMPLATES_V1 } from "../../core/intake/reply-templates.v1.js";
import { composeIntakeReply } from "../../core/intake/reply-composer.v2.js";
import { sha256Hex } from "../../core/security/canonical-json.js";
import { MESSAGES, COMPOSER_MESSAGES } from "../../core/messages/message-catalogue.js";
import { guardClarification } from "../../core/messages/message-guard.js";

const FALLBACK_CLARIFICATION = MESSAGES.clarification_fallback;
const EARLIER_REQUEST = COMPOSER_MESSAGES.earlier_request;
function uniqueConflict(error) { return /unique constraint|constraint failed/i.test(String(error?.message||error)); }
export function classifyIntakeFailure(error) {
  const code=String(error?.code||error?.cause?.code||"").toUpperCase();
  const name=String(error?.name||"");
  const message=String(error?.message||"");
  if (/SQLITE_CONSTRAINT|CONSTRAINT FAILED|FOREIGN KEY CONSTRAINT|CHECK CONSTRAINT/i.test(code+" "+message)) return "D1_CONSTRAINT";
  if (code==="JOBS_EVENT_UNVERIFIED" || message==="JOBS_EVENT_UNVERIFIED") return "JOBS_EVENT_UNVERIFIED";
  if (/^(SEAL_FAILED|PAYLOAD_SEAL_FAILED)$/.test(code) || /seal|encrypt|encryption/i.test(name+" "+message)) return "SEAL_FAILED";
  if (/SQLITE_(?!CONSTRAINT)|D1_ERROR|DATABASE IS LOCKED|DATABASE ERROR/i.test(code+" "+message) || /D1Error|SQLiteError/i.test(name)) return "D1_OTHER";
  return "UNKNOWN";
}
function unsafeClarification(text) {
  if (/(?:https?:\/\/|www\.)\S+|\b[a-z0-9-]+\.(?:com|org|net|co\.za|gov\.za|edu|io|app|info)\b/iu.test(text)) return "URL";
  if (/[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}/iu.test(text)) return "EMAIL";
  if (/(?:\+?\d[\d\s().-]{6,}\d)/u.test(text)) return "PHONE";
  if (/\d{4,}/u.test(text)) return "DIGIT_RUN";
  if (/\b(password|passcode|passphrase|pin|otp|one[- ]time code|verification code|security code|cvv|cvc|card number|contrase(?:ña|na)|mot de passe|senha|wachtwoord|parola|пароль|密码|密碼|رمز|كلمة المرور|पासवर्ड|पासकोड|mật khẩu|รหัสผ่าน|비밀번호|암호|パスワード|暗証番号|كلمة السر)\b/iu.test(text)) return "CREDENTIAL_TERM";
  return null;
}
function safeClarification(text) {
  const reason=unsafeClarification(text);
  if (reason) {
    console.warn("INTAKE_CLARIFICATION_REJECTED",reason);
    return FALLBACK_CLARIFICATION;
  }
  const guarded=guardClarification(text);
  if (guarded.replaced) {
    console.warn("INTAKE_CLARIFICATION_REPLACED reason="+guarded.reason);
    return guarded.text;
  }
  return text;
}
function template(name,label="") {
  return REPLY_TEMPLATES_V1[name].replace("{{capability_label}}",label);
}
function outboundPayload(db,sealed,createdAt) {
  return db.prepare(`INSERT INTO protected_payloads
    (payload_id,owner_user_id,purpose,key_id,algorithm,nonce_b64,ciphertext_b64,auth_tag_b64,created_at,expires_at)
    VALUES(?,?,'whatsapp-outbound',?,?,?,?,?,?,NULL)`).bind(
      sealed.payloadId,sealed.ownerUserId,sealed.keyId,sealed.algorithm,sealed.nonceB64,
      sealed.ciphertextB64,sealed.authTagB64,createdAt
    );
}
function outboundMessage(db,{messageId,conversationId,ownerUserId,payloadId,idempotencyKey,createdAt}) {
  return db.prepare(`INSERT INTO outbound_messages
    (outbound_message_id,conversation_id,owner_user_id,payload_id,delivery_class,status,idempotency_key,
     lease_expires_at,fencing_token,attempt_count,provider_message_id,created_at,updated_at,version)
    VALUES(?,?,?,?,?,'PENDING',?,NULL,NULL,0,NULL,?,?,1)`).bind(
      messageId,conversationId,ownerUserId,payloadId,"session",idempotencyKey,createdAt,createdAt
    );
}

export function createD1IntakeHandler({
  db,taskRepository,payloadSealer,activeSealKeyId,clock,idGenerator,capabilityRegistry,enabled,
  profilePersonaliser=null,privacyCommands=null,jobsIntake=null
}) {
  if (!db?.prepare || !db?.batch || typeof taskRepository?.prepareCreate!=="function" ||
      typeof taskRepository?.prepareTransition!=="function" || typeof payloadSealer?.open!=="function" ||
      typeof payloadSealer?.seal!=="function" || typeof clock?.now!=="function" ||
      typeof idGenerator?.next!=="function" || typeof capabilityRegistry?.get!=="function") {
    throw new TypeError("Intake handler dependencies are incomplete");
  }
  if (profilePersonaliser && typeof profilePersonaliser.personalise!=="function") {
    throw new TypeError("Profile personaliser is incomplete");
  }
  if (privacyCommands && typeof privacyCommands.tryHandle!=="function") {
    throw new TypeError("Privacy commands are incomplete");
  }
  if (jobsIntake && (typeof jobsIntake.shouldHandle!=="function" || typeof jobsIntake.handle!=="function")) {
    throw new TypeError("Jobs intake integration is incomplete");
  }

  async function loadOpenClarification(ownerUserId) {
    const rows=await db.prepare(`SELECT task_id FROM core_tasks
      WHERE owner_user_id=? AND lifecycle_status='CLARIFYING'
      ORDER BY updated_at DESC,task_id LIMIT 2`).bind(ownerUserId).all();
    if ((rows.results||[]).length!==1) return null;
    const taskId=rows.results[0].task_id;
    const event=await db.prepare(`SELECT payload_json FROM core_task_events
      WHERE task_id=? AND event_type='TASK_CLARIFYING'
      ORDER BY sequence_no DESC LIMIT 1`).bind(taskId).first();
    let label=EARLIER_REQUEST;
    try {
      const payload=JSON.parse(event?.payload_json||"{}");
      if (typeof payload.interpretationId==="string") {
        const prior=await db.prepare(`SELECT i.owner_user_id,p.payload_id,p.purpose,p.key_id,p.algorithm,
          p.nonce_b64,p.ciphertext_b64,p.auth_tag_b64
          FROM interpretations i JOIN protected_payloads p
            ON p.payload_id=i.result_payload_id AND p.owner_user_id=i.owner_user_id
          WHERE i.interpretation_id=? AND i.owner_user_id=? AND p.purpose='interpretation-result'`)
          .bind(payload.interpretationId,ownerUserId).first();
        if (prior) {
          const value=JSON.parse(await payloadSealer.open({
            payloadId:prior.payload_id,ownerUserId:prior.owner_user_id,purpose:prior.purpose,
            keyId:prior.key_id,algorithm:prior.algorithm,nonceB64:prior.nonce_b64,
            ciphertextB64:prior.ciphertext_b64,authTagB64:prior.auth_tag_b64
          }));
          const checked=validateInterpretation(value,{registry:capabilityRegistry});
          if (checked.valid) label=capabilityRegistry.get(checked.value.capability_id)?.label||label;
        }
      }
    } catch { /* Keep a neutral label; no private payload is exposed. */ }
    return Object.freeze({taskId,label});
  }

  async function loadRecord(interpretationId) {
    const row=await db.prepare(`SELECT i.interpretation_id,i.owner_user_id,i.result_payload_id,
      c.conversation_id,p.payload_id,p.purpose,p.key_id,p.algorithm,p.nonce_b64,
      p.ciphertext_b64,p.auth_tag_b64
      FROM interpretations i
      JOIN interpretation_jobs j ON j.job_id=i.job_id AND j.owner_user_id=i.owner_user_id AND j.status='DONE'
      JOIN inbound_events ie ON ie.event_id=j.inbound_event_id AND ie.owner_user_id=i.owner_user_id
      JOIN conversations c ON c.conversation_id=ie.conversation_id AND c.owner_user_id=i.owner_user_id AND c.status='active'
      JOIN protected_payloads p ON p.payload_id=i.result_payload_id AND p.owner_user_id=i.owner_user_id
      WHERE i.interpretation_id=? AND p.purpose='interpretation-result'`)
      .bind(interpretationId).first();
    return row||null;
  }

  async function execute(record,interpretation,openClarification,allowRetry) {
    const capabilityPack=capabilityRegistry.get(interpretation.capability_id);
    const decision=decideIntakeReply({interpretation,capabilityPack,openClarification});
    let reply;
    if (decision.reply==="model_clarification") reply=safeClarification(interpretation.clarification);
    else if (decision.reply==="clarification") reply=safeClarification(interpretation.clarification);
    else if (decision.reply==="waiting") reply=template("waiting",decision.capabilityLabel||EARLIER_REQUEST);
    else {
      reply=composeIntakeReply({interpretation,decision,catalogue:capabilityRegistry.list()});
      // Fixed line only: never the reply text or anything the user wrote.
      if (reply===MESSAGES.reply_fallback) console.warn("INTAKE_REPLY_REPLACED");
    }

    const now=clock.now();
    // Optional preferred-name step: may adjust the reply text and add profile statements that are
    // saved in the same batch as the reply. It never changes the task decision.
    let profileStatements=[];
    if (profilePersonaliser) {
      const personal=await profilePersonaliser.personalise({
        record,decision,openClarification,reply,
        emergency:interpretation.flags.includes("emergency"),now
      });
      reply=personal.reply;
      profileStatements=personal.statements;
    }
    const taskId=decision.createTask?idGenerator.next():(decision.taskId||null);
    let preparedCreate=null,preparedTransition=null,task=null,transitionId=null;
    if (decision.createTask) {
      task={taskId,ownerUserId:record.owner_user_id,status:"RECEIVED",createdAt:now,
        updatedAt:now,version:1,planHash:null,headHash:null};
      preparedCreate=taskRepository.prepareCreate(task);
      if (decision.initialState==="CLARIFYING") {
        transitionId=idGenerator.next();
        const payload={interpretationId:record.interpretation_id};
        const event={eventId:transitionId,taskId,eventType:"TASK_CLARIFYING",
          occurredAt:now,actor:"system",payload,previousHash:null};
        const nextHeadHash=await sha256Hex(event);
        preparedTransition=taskRepository.prepareTransition({
          taskId,ownerUserId:record.owner_user_id,expectedVersion:1,expectedHeadHash:null,
          from:"RECEIVED",to:"CLARIFYING",transitionId,occurredAt:now,actor:"system",
          payload,nextHeadHash,planHash:null
        });
      }
    }

    const normalPayloadId=idGenerator.next();
    const normalSealed=await payloadSealer.seal({
      ownerUserId:record.owner_user_id,payloadId:normalPayloadId,purpose:"whatsapp-outbound",
      plaintext:JSON.stringify({v:1,text:reply}),keyId:activeSealKeyId
    });
    const outbound=[{
      messageId:idGenerator.next(),payloadId:normalPayloadId,sealed:normalSealed,
      idempotencyKey:"intake:"+record.interpretation_id+":reply"
    }];
    if (interpretation.flags.includes("emergency")) {
      const emergencyPayloadId=idGenerator.next();
      const emergencySealed=await payloadSealer.seal({
        ownerUserId:record.owner_user_id,payloadId:emergencyPayloadId,purpose:"whatsapp-outbound",
        plaintext:JSON.stringify({v:1,text:template("emergency")}),keyId:activeSealKeyId
      });
      outbound.push({
        messageId:idGenerator.next(),payloadId:emergencyPayloadId,sealed:emergencySealed,
        idempotencyKey:"intake:"+record.interpretation_id+":emergency"
      });
    }

    const statements=[db.prepare(`INSERT INTO interpretation_handling
      (interpretation_id,owner_user_id,task_id,reply_kind,handled_at) VALUES(?,?,?,?,?)`)
      .bind(record.interpretation_id,record.owner_user_id,taskId,decision.reply,now)];
    let createOffset=null,transitionOffset=null;
    if (preparedCreate) {
      createOffset=statements.length;
      statements.push(...preparedCreate.statements);
    }
    if (preparedTransition) {
      transitionOffset=statements.length;
      statements.push(...preparedTransition.statements);
    }
    if (task) {
      const expectedVersion=preparedTransition?2:1;
      const expectedState=preparedTransition?"CLARIFYING":"RECEIVED";
      // The transition hash is deterministic and is bound by the repository's final event statement.
      const guardHash=preparedTransition
        ? (await sha256Hex({eventId:transitionId,taskId,eventType:"TASK_CLARIFYING",occurredAt:now,
            actor:"system",payload:{interpretationId:record.interpretation_id},previousHash:null}))
        : null;
      statements.push(db.prepare(`INSERT INTO intake_abort
        SELECT 1 WHERE NOT EXISTS(SELECT 1 FROM core_tasks
          WHERE task_id=? AND owner_user_id=? AND version=? AND lifecycle_status=?
            AND COALESCE(head_hash,'')=COALESCE(?,'') AND last_transition_id IS ?)`)
        .bind(taskId,record.owner_user_id,expectedVersion,expectedState,guardHash,
          preparedTransition?transitionId:null));
    } else if (openClarification) {
      statements.push(db.prepare(`INSERT INTO intake_abort
        SELECT 1 WHERE NOT EXISTS(SELECT 1 FROM core_tasks
          WHERE task_id=? AND owner_user_id=? AND lifecycle_status='CLARIFYING')`)
        .bind(openClarification.taskId,record.owner_user_id));
    }
    statements.push(...profileStatements);
    for (const item of outbound) statements.push(outboundPayload(db,item.sealed,now));
    for (const item of outbound) statements.push(outboundMessage(db,{
      messageId:item.messageId,conversationId:record.conversation_id,ownerUserId:record.owner_user_id,
      payloadId:item.payloadId,idempotencyKey:item.idempotencyKey,createdAt:now
    }));

    try {
      const results=await db.batch(statements);
      if (preparedCreate) preparedCreate.interpret(results.slice(createOffset,createOffset+preparedCreate.count));
      if (preparedTransition) await preparedTransition.interpret(results.slice(transitionOffset,transitionOffset+preparedTransition.count));
      return Object.freeze({status:"handled",interpretationId:record.interpretation_id,taskId,replyKind:decision.reply});
    } catch(error) {
      if (allowRetry && decision.createTask && decision.initialState==="CLARIFYING" && uniqueConflict(error)) {
        const existing=await loadOpenClarification(record.owner_user_id);
        if (existing) return execute(record,interpretation,existing,false);
      }
      if (uniqueConflict(error)) {
        const existing=await db.prepare("SELECT interpretation_id FROM interpretation_handling WHERE interpretation_id=?")
          .bind(record.interpretation_id).first();
        if (existing) return Object.freeze({status:"already_handled",interpretationId:record.interpretation_id});
      }
      throw error;
    }
  }

  // A privacy command ("what do you keep about me", "delete my data", or its code) is answered here
  // instead of by the normal reply. It creates no task and uses the same outbox as every other reply.
  async function executePrivacy(record,privacy,replyOutboundId) {
    const now=clock.now();
    const payloadId=idGenerator.next();
    const sealed=await payloadSealer.seal({
      ownerUserId:record.owner_user_id,payloadId,purpose:"whatsapp-outbound",
      plaintext:JSON.stringify({v:1,text:privacy.reply}),keyId:activeSealKeyId
    });
    const statements=[db.prepare(`INSERT INTO interpretation_handling
      (interpretation_id,owner_user_id,task_id,reply_kind,handled_at) VALUES(?,?,NULL,'informational',?)`)
      .bind(record.interpretation_id,record.owner_user_id,now),
      ...privacy.statements,
      outboundPayload(db,sealed,now),
      outboundMessage(db,{
        messageId:replyOutboundId,conversationId:record.conversation_id,ownerUserId:record.owner_user_id,
        payloadId,idempotencyKey:"intake:"+record.interpretation_id+":reply",createdAt:now
      }),
      ...privacy.afterOutbound];
    try {
      await db.batch(statements);
      return Object.freeze({status:"handled",interpretationId:record.interpretation_id,taskId:null,replyKind:"informational"});
    } catch(error) {
      if (uniqueConflict(error)) {
        const existing=await db.prepare("SELECT interpretation_id FROM interpretation_handling WHERE interpretation_id=?")
          .bind(record.interpretation_id).first();
        if (existing) return Object.freeze({status:"already_handled",interpretationId:record.interpretation_id});
      }
      throw error;
    }
  }

  return Object.freeze({
    async handleOne(interpretationId) {
      if (enabled!=="on") return Object.freeze({status:"disabled"});
      if (typeof interpretationId!=="string" || !interpretationId) throw new TypeError("Interpretation ID required");
      const record=await loadRecord(interpretationId);
      if (!record) return Object.freeze({status:"not_found"});
      const handled=await db.prepare("SELECT interpretation_id FROM interpretation_handling WHERE interpretation_id=? AND owner_user_id=?")
        .bind(record.interpretation_id,record.owner_user_id).first();
      if (handled) return Object.freeze({status:"already_handled",interpretationId});
      let raw;
      try {
        raw=JSON.parse(await payloadSealer.open({
          payloadId:record.payload_id,ownerUserId:record.owner_user_id,purpose:record.purpose,
          keyId:record.key_id,algorithm:record.algorithm,nonceB64:record.nonce_b64,
          ciphertextB64:record.ciphertext_b64,authTagB64:record.auth_tag_b64
        }));
      } catch { throw new Error("INTAKE_RESULT_UNAVAILABLE"); }
      const checked=validateInterpretation(raw,{registry:capabilityRegistry});
      if (!checked.valid) throw new Error("INTAKE_RESULT_INVALID");
      if (privacyCommands && !checked.value.flags.includes("emergency")) {
        const replyOutboundId=idGenerator.next();
        let privacy=null;
        try { privacy=await privacyCommands.tryHandle({record,replyOutboundId}); }
        catch { console.warn("PRIVACY_COMMAND_FAILED"); }
        if (privacy) return executePrivacy(record,privacy,replyOutboundId);
      }
      const jobsGateDecision=decideIntakeReply({
        interpretation:checked.value,capabilityPack:capabilityRegistry.get(checked.value.capability_id)
      });
      if (jobsIntake && await jobsIntake.shouldHandle({
        interpretationId, ownerUserId:record.owner_user_id,
        capabilityId:checked.value.capability_id, kind:checked.value.kind,
        proposalAllowed:jobsGateDecision.reply==="recorded"
      })) {
        const jobsResult=await jobsIntake.handle(interpretationId,{sensitiveData:checked.value.flags.includes("sensitive_data")});
        if (jobsResult?.status!=="handled") throw new Error("JOBS_EVENT_UNVERIFIED");
        try {
          await db.prepare(`INSERT INTO interpretation_handling
            (interpretation_id,owner_user_id,task_id,reply_kind,handled_at)
            VALUES(?,?,NULL,'informational',?)`)
            .bind(record.interpretation_id,record.owner_user_id,clock.now()).run();
        } catch(error) {
          if (uniqueConflict(error)) {
            const existing=await db.prepare("SELECT interpretation_id FROM interpretation_handling WHERE interpretation_id=? AND owner_user_id=?")
              .bind(record.interpretation_id,record.owner_user_id).first();
            if (existing) return Object.freeze({status:"already_handled",interpretationId});
          }
          throw error;
        }
        return Object.freeze({status:"handled",interpretationId,taskId:null,replyKind:"informational",jobs:true});
      }
      const openClarification=checked.value.kind==="clarify"
        ? await loadOpenClarification(record.owner_user_id) : null;
      return execute(record,checked.value,openClarification,true);
    },
    async handlePending({limit=10}={}) {
      if (enabled!=="on") return Object.freeze({examined:0,handled:0,disabled:true});
      if (!Number.isSafeInteger(limit)||limit<1||limit>10) throw new TypeError("Invalid intake handling limit");
      const cutoff=new Date(Date.parse(clock.now())-86400000).toISOString();
      const rows=await db.prepare(`SELECT i.interpretation_id FROM interpretations i
        JOIN interpretation_jobs j ON j.job_id=i.job_id AND j.owner_user_id=i.owner_user_id AND j.status='DONE'
        LEFT JOIN interpretation_handling h ON h.interpretation_id=i.interpretation_id
        WHERE i.created_at>=? AND i.created_at<=? AND h.interpretation_id IS NULL
        ORDER BY i.created_at,i.interpretation_id LIMIT ?`).bind(cutoff,clock.now(),limit).all();
      let handled=0;
      for(const row of rows.results||[]) {
        try {
          const result=await this.handleOne(row.interpretation_id);
          if (result.status==="handled"||result.status==="already_handled") handled++;
        } catch(error) { console.warn("INTAKE_HANDLE_FAILED reason="+classifyIntakeFailure(error)); }
      }
      return Object.freeze({examined:(rows.results||[]).length,handled,disabled:false});
    }
  });
}
