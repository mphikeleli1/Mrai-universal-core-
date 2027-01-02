import { sha256Hex } from "../../core/security/canonical-json.js";

export function createIntakeSweeper({db,handler,taskRepository,clock,idGenerator,enabled,privacyEraser=null,jobsRetention=null}) {
  if (!db?.prepare || typeof handler?.handlePending!=="function" ||
      typeof taskRepository?.transition!=="function" || typeof clock?.now!=="function" ||
      typeof idGenerator?.next!=="function") throw new TypeError("Intake sweeper dependencies are incomplete");
  if (privacyEraser && typeof privacyEraser.run!=="function") throw new TypeError("Privacy eraser is incomplete");
  if (jobsRetention && typeof jobsRetention.run!=="function") throw new TypeError("Jobs retention sweeper is incomplete");
  return Object.freeze({
    async run() {
      if (enabled!=="on") return Object.freeze({handled:0,expired:0,disabled:true});
      const now=clock.now();
      const cutoff=new Date(Date.parse(now)-86400000).toISOString();
      const rows=await db.prepare(`SELECT task_id,owner_user_id,version,head_hash,plan_hash
        FROM core_tasks WHERE lifecycle_status='CLARIFYING' AND updated_at<=?
        ORDER BY updated_at,task_id LIMIT 10`).bind(cutoff).all();
      let expired=0;
      for(const row of rows.results||[]) {
        const transitionId=idGenerator.next();
        const payload={reason:"CLARIFICATION_EXPIRED"};
        const event={eventId:transitionId,taskId:row.task_id,eventType:"TASK_EXPIRED",
          occurredAt:now,actor:"system",payload,previousHash:row.head_hash??null};
        const nextHeadHash=await sha256Hex(event);
        try {
          const result=await taskRepository.transition({
            taskId:row.task_id,ownerUserId:row.owner_user_id,expectedVersion:row.version,
            expectedHeadHash:row.head_hash??null,from:"CLARIFYING",to:"EXPIRED",
            transitionId,occurredAt:now,actor:"system",payload,nextHeadHash,planHash:row.plan_hash??null
          });
          if(result.status==="applied"||result.status==="already_applied") expired++;
        } catch(error) {
          if(error?.code!=="STALE_OR_ILLEGAL_TRANSITION") throw error;
        }
      }
      const handled=await handler.handlePending({limit:10});
      // Finishes confirmed deletion requests. Only present when the privacy commands are switched on.
      let erased=0;
      if (privacyEraser) {
        try { erased=(await privacyEraser.run()).erased; }
        catch { console.warn("PRIVACY_ERASE_STEP_FAILED"); }
      }
      let jobsExpired=0;
      if(jobsRetention){try{jobsExpired=(await jobsRetention.run()).expired;}catch{console.warn("JOBS_RETENTION_STEP_FAILED");}}
      return Object.freeze({handled:handled.handled,expired,jobsExpired,disabled:false,...(privacyEraser?{erased}:{})});
    }
  });
}
