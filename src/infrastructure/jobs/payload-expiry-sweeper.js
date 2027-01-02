export function createJobsPayloadExpirySweeper({db,clock,idGenerator,batchSize=25}){
  if(!db?.prepare||!db?.batch||typeof clock?.now!=="function"||typeof idGenerator?.next!=="function")throw new TypeError("Jobs expiry sweeper dependencies are incomplete");
  if(!Number.isSafeInteger(batchSize)||batchSize<1||batchSize>100)throw new TypeError("Jobs expiry batch size is invalid");

  return Object.freeze({
    async run(){
      const now=clock.now();
      const rows=await db.prepare(`SELECT payload_id,candidate_id,owner_user_id,purpose,expires_at
        FROM jobs_protected_payloads
        WHERE erased_at IS NULL AND expires_at<=?
        ORDER BY expires_at,payload_id LIMIT ?`).bind(now,batchSize).all();
      const due=rows.results||[];
      if(due.length===0)return Object.freeze({expired:0,scanned:0});
      const statements=[];
      for(const row of due){
        statements.push(db.prepare(`UPDATE jobs_protected_payloads SET
          ciphertext_b64='',nonce_b64='',auth_tag_b64='',
          wrapped_dek_nonce_b64='',wrapped_dek_ciphertext_b64='',wrapped_dek_auth_tag_b64='',
          erased_at=?
          WHERE payload_id=? AND erased_at IS NULL AND expires_at<=?`)
          .bind(now,row.payload_id,now));
        statements.push(db.prepare(`INSERT OR IGNORE INTO jobs_payload_expiry_events(
          event_id,payload_id,candidate_id,owner_user_id,purpose,event_type,expired_at,recorded_at
        ) VALUES(?,?,?,?,?,'EXPIRED',?,?)`)
          .bind(idGenerator.next(),row.payload_id,row.candidate_id,row.owner_user_id,row.purpose,row.expires_at,now));
      }
      const results=await db.batch(statements);
      let expired=0;
      for(let index=0;index<results.length;index+=2)expired+=Number(results[index]?.meta?.changes??0);
      return Object.freeze({expired,scanned:due.length});
    }
  });
}
