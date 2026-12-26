import { validateInterpretation } from "../../core/interpretation/output-schema.js";
import { CAPABILITY_REGISTRY } from "../../core/capabilities/registry.js";

function clip(value, maximum) {
  if (typeof value !== "string") return "";
  return Array.from(value.trim()).slice(0,maximum).join("");
}

export function createD1IntakeContextProvider({db,payloadSealer,capabilityRegistry=CAPABILITY_REGISTRY}) {
  if (!db?.prepare || typeof payloadSealer?.open!=="function") throw new TypeError("D1 and payload sealer are required");
  return Object.freeze({
    async getContext({ownerUserId}) {
      if (typeof ownerUserId!=="string" || !ownerUserId) return null;
      const tasks=await db.prepare(`SELECT task_id FROM core_tasks
        WHERE owner_user_id=? AND lifecycle_status='CLARIFYING'
        ORDER BY updated_at DESC,task_id LIMIT 2`).bind(ownerUserId).all();
      if ((tasks.results||[]).length!==1) return null;
      const event=await db.prepare(`SELECT payload_json FROM core_task_events
        WHERE task_id=? AND event_type='TASK_CLARIFYING'
        ORDER BY sequence_no DESC LIMIT 1`).bind(tasks.results[0].task_id).first();
      if (!event) return null;
      let eventPayload;
      try { eventPayload=JSON.parse(event.payload_json); } catch { return null; }
      if (typeof eventPayload?.interpretationId!=="string") return null;
      const row=await db.prepare(`SELECT i.owner_user_id,p.payload_id,p.purpose,p.key_id,p.algorithm,
        p.nonce_b64,p.ciphertext_b64,p.auth_tag_b64
        FROM interpretations i JOIN protected_payloads p
          ON p.payload_id=i.result_payload_id AND p.owner_user_id=i.owner_user_id
        WHERE i.interpretation_id=? AND i.owner_user_id=? AND p.purpose='interpretation-result'`)
        .bind(eventPayload.interpretationId,ownerUserId).first();
      if (!row) return null;
      let result;
      try {
        result=JSON.parse(await payloadSealer.open({
          payloadId:row.payload_id,ownerUserId:row.owner_user_id,purpose:row.purpose,
          keyId:row.key_id,algorithm:row.algorithm,nonceB64:row.nonce_b64,
          ciphertextB64:row.ciphertext_b64,authTagB64:row.auth_tag_b64
        }));
      } catch { return null; }
      const checked=validateInterpretation(result,{registry:capabilityRegistry});
      if (!checked.valid || checked.value.kind!=="clarify") return null;
      const openQuestion=clip(checked.value.clarification,500);
      const originalRequestSummary=clip(checked.value.summary,500);
      if (!openQuestion || !originalRequestSummary) return null;
      return Object.freeze({openQuestion,originalRequestSummary});
    }
  });
}
