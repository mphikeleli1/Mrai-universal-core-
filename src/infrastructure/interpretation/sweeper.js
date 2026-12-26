export function createInterpretationSweeper({ jobRepository, runner, usageGate, enabled }) {
  if (!jobRepository || typeof jobRepository.createRecentJobs!=="function" ||
      typeof jobRepository.expireOldPending!=="function" ||
      typeof jobRepository.recoverExpiredRunning!=="function" ||
      typeof runner?.runOne!=="function") throw new TypeError("Interpretation sweeper dependencies are incomplete");
  return Object.freeze({
    async run() {
      if (enabled!=="on") return Object.freeze({created:0,recovered:0,expired:0,processed:0,disabled:true});
      const recovered=await jobRepository.recoverExpiredRunning({gate:usageGate});
      const expired=await jobRepository.expireOldPending();
      const created=await jobRepository.createRecentJobs({limit:10});
      let processed=0;
      for(let index=0;index<5;index++){
        const result=await runner.runOne();
        if(result.status==="empty" || result.status==="disabled" || result.status==="denied" || result.status==="claim_lost") break;
        processed+=result.status==="done" || result.status==="failed" ? 1 : 0;
      }
      return Object.freeze({created,recovered,expired,processed,disabled:false});
    }
  });
}
