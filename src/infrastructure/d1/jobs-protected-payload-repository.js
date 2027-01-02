function id(value,label){if(typeof value!=="string"||!value.trim()||value.length>200||/[\x00-\x1f\x7f-\x9f]/u.test(value))throw new TypeError(label+" is invalid");return value;}
function utc(value,label){if(typeof value!=="string"||!/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/u.test(value)||!Number.isFinite(Date.parse(value))||new Date(value).toISOString()!==value)throw new TypeError(label+" must be canonical UTC");return value;}
const changes=result=>Number(result?.meta?.changes??result?.changes??0);
const FIELDS=Object.freeze(["payloadId","ownerUserId","purpose","keyId","algorithm","nonceB64","ciphertextB64","authTagB64","wrappedDekNonceB64","wrappedDekCiphertextB64","wrappedDekAuthTagB64","createdAt","expiresAt","erasedAt"]);
function recordFromRow(r){return Object.freeze({payloadId:r.payload_id,candidateId:r.candidate_id,ownerUserId:r.owner_user_id,purpose:r.purpose,keyId:r.key_id,algorithm:r.algorithm,nonceB64:r.nonce_b64,ciphertextB64:r.ciphertext_b64,authTagB64:r.auth_tag_b64,wrappedDekNonceB64:r.wrapped_dek_nonce_b64,wrappedDekCiphertextB64:r.wrapped_dek_ciphertext_b64,wrappedDekAuthTagB64:r.wrapped_dek_auth_tag_b64,payloadSchemaVersion:Number(r.payload_schema_version),createdAt:r.created_at,expiresAt:r.expires_at,intakeId:r.intake_id??null,erasedAt:r.erased_at??null});}

/** Candidate- and owner-scoped adapter for the Jobs envelope payload table. */
export function createD1JobsProtectedPayloadRepository(db){
  if(!db?.prepare)throw new TypeError("D1 binding with prepare support required");
  return Object.freeze({
    async insert(input){
      if(!input||typeof input!=="object"||FIELDS.some(k=>!Object.hasOwn(input,k))||
        Object.keys(input).some(k=>!FIELDS.includes(k)&&k!=="candidateId"&&k!=="intakeId"))throw new TypeError("Jobs payload record is invalid");
      id(input.payloadId,"Payload ID");id(input.candidateId,"Candidate ID");id(input.ownerUserId,"Owner ID");
      utc(input.createdAt,"Payload creation time");utc(input.expiresAt,"Payload expiry time");
      if(input.erasedAt!==null||input.algorithm!=="AES-256-GCM-ENVELOPE-V1")throw new TypeError("Jobs payload must be a live envelope-encrypted record");
      const result = await db.prepare(`INSERT OR IGNORE INTO jobs_protected_payloads(
        payload_id,candidate_id,owner_user_id,purpose,key_id,algorithm,
        nonce_b64,ciphertext_b64,auth_tag_b64,wrapped_dek_nonce_b64,
        wrapped_dek_ciphertext_b64,wrapped_dek_auth_tag_b64,payload_schema_version,
        created_at,expires_at,erased_at,intake_id
      ) VALUES(?,?,?,?,?,?,?,?,?,?,?,?,1,?,?,NULL,?)`).bind(
        input.payloadId,input.candidateId,input.ownerUserId,input.purpose,input.keyId,input.algorithm,
        input.nonceB64,input.ciphertextB64,input.authTagB64,input.wrappedDekNonceB64,
        input.wrappedDekCiphertextB64,input.wrappedDekAuthTagB64,input.createdAt,input.expiresAt,input.intakeId??null
      ).run();
      return changes(result) === 1;
    },
    async getOwned({payloadId,ownerUserId,candidateId,purpose}){
      if(typeof candidateId!=="string"||!candidateId.trim())return null;
      const row=await db.prepare(`SELECT * FROM jobs_protected_payloads
        WHERE payload_id=? AND owner_user_id=? AND candidate_id=? AND purpose=? LIMIT 1`)
        .bind(id(payloadId,"Payload ID"),id(ownerUserId,"Owner ID"),id(candidateId,"Candidate ID"),purpose).first();
      return row?recordFromRow(row):null;
    },
    async replaceOwned({payloadId,ownerUserId,candidateId,purpose,record}){
      id(payloadId,"Payload ID");id(ownerUserId,"Owner ID");id(candidateId,"Candidate ID");
      if(!record||record.payloadId!==payloadId||record.ownerUserId!==ownerUserId||record.purpose!==purpose||
        record.algorithm!=="AES-256-GCM-ENVELOPE-V1")throw new TypeError("Replacement Jobs payload identity is invalid");
      const erasedAt=record.erasedAt===null?null:utc(record.erasedAt,"Payload erasure time");
      // Erasure is exclusively performed by the shared Core privacy erasure batch,
      // which records an owner-matched grant before blanking all protected stores.
      if(erasedAt!==null)return false;
      const result=await db.prepare(`UPDATE jobs_protected_payloads SET
        key_id=?,algorithm=?,nonce_b64=?,ciphertext_b64=?,auth_tag_b64=?,
        wrapped_dek_nonce_b64=?,wrapped_dek_ciphertext_b64=?,wrapped_dek_auth_tag_b64=?,
        erased_at=?
        WHERE payload_id=? AND owner_user_id=? AND candidate_id=? AND purpose=? AND erased_at IS NULL`)
        .bind(record.keyId,record.algorithm,record.nonceB64,record.ciphertextB64,record.authTagB64,
          record.wrappedDekNonceB64,record.wrappedDekCiphertextB64,record.wrappedDekAuthTagB64,
          erasedAt,payloadId,ownerUserId,candidateId,purpose).run();
      return changes(result)===1;
    }
  });
}
