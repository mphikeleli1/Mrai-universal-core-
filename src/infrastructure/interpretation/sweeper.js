export function createInterpretationSweeper({ jobRepository, runner, usageGate, failureReplyService=null, enabled }) {
  if (!jobRepository || typeof jobRepository.createRecentJobs!=="function" ||
      typeof jobRepository.expireOldPending!=="function" ||
      typeof jobRepository.recoverExpiredRunning!=="function" ||
      typeof runner?.runOne!=="function") throw new TypeError("Interpretation sweeper dependencies are incomplete");
  return Object.freeze({
    async run({deadlineMs=null}={}) {
      if (enabled!=="on") return Object.freeze({created:0,recovered:0,expired:0,processed:0,disabled:true});
      const recovered=await jobRepository.recoverExpiredRunning({gate:usageGate});
      const expired=await jobRepository.expireOldPending();
      const created=await jobRepository.createRecentJobs({limit:10});
      let processed=0;
      let skipped=0;
      const excluded=[];
      const hasDeadline=Number.isFinite(deadlineMs);
      for(let index=0;index<10 && processed<5 && skipped<=5;index++){
        // With a deadline (the webhook fast path), do not start another job that cannot finish in time.
        if(index>0 && hasDeadline && Date.now()+20000>deadlineMs) break;
        const result=await runner.runOne(hasDeadline ? {excluded,deadlineMs} : {excluded});
        if(result.status==="empty" || result.status==="disabled") break;
        if(result.status==="done" || result.status==="failed") {
          processed++;
          continue;
        }
        // Known transient outcomes and any future non-terminal runner status
        // consume only the separate skip budget, never the five-run budget.
        skipped++;
      }
      try {
        await failureReplyService?.enqueuePendingFinalFailures?.({limit:10});
      } catch {
        console.warn("INTERPRETATION_FAILURE_REPLY_SWEEP_UNAVAILABLE");
      }
      return Object.freeze({created,recovered,expired,processed,disabled:false});
    }
  });
}
