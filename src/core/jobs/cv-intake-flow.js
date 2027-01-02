const PROGRESS_RETENTION_MS=30*86400000;
const AFFIRM=/^(?:yes|yeah|yep|yup|ok|okay|sure|alright|yebo|ja|correct|absolutely|definitely|of course|please do|go ahead|let'?s (?:do it|start|go)|start|begin|i'?m ready|ready|happy to)\b/u;
const STOP=/^(?:done|finish(?:ed)?|stop|pause|that'?s all|that is all|end|enough|nothing else|no more)\b/u;
function short(text){return typeof text==="string"&&text.trim().length>0&&text.trim().split(/\s+/u).length<=6;}
export function isAffirmative(text){return short(text)&&AFFIRM.test(text.trim().toLowerCase());}
export function isStop(text){return short(text)&&STOP.test(text.trim().toLowerCase());}

export function createJobsCvIntakeFlow({repository,clock,idGenerator,retentionMs=PROGRESS_RETENTION_MS}){
  if(typeof repository?.createActive!=="function"||typeof repository?.getActiveByCandidate!=="function"||
    typeof repository?.touch!=="function"||typeof repository?.close!=="function"||
    typeof repository?.listExpired!=="function")throw new TypeError("CV intake repository is incomplete");
  if(typeof clock?.now!=="function"||typeof idGenerator?.next!=="function")throw new TypeError("CV intake clock and ID generator are required");
  if(!Number.isSafeInteger(retentionMs)||retentionMs<86400000||retentionMs>365*86400000)throw new TypeError("CV intake retention is invalid");

  return Object.freeze({
    async start({candidateId,ownerUserId,intakeId=null}){
      const startedAt=clock.now();
      const expiresAt=new Date(Date.parse(startedAt)+retentionMs).toISOString();
      const created=await repository.createActive({
        intakeId:intakeId??idGenerator.next(),candidateId,ownerUserId,startedAt,expiresAt
      });
      const active=await repository.getActiveByCandidate({candidateId,ownerUserId});
      return Object.freeze({...active,created:created.created});
    },
    async current({candidateId,ownerUserId}){
      return repository.getActiveByCandidate({candidateId,ownerUserId});
    },
    async recordAnswerActivity({intake}){
      if(!intake||typeof intake.intakeId!=="string"||typeof intake.ownerUserId!=="string")throw new TypeError("An active CV intake is required");
      const lastActivityAt=clock.now();
      const expiresAt=new Date(Date.parse(lastActivityAt)+retentionMs).toISOString();
      const touched=await repository.touch({intakeId:intake.intakeId,ownerUserId:intake.ownerUserId,lastActivityAt,expiresAt});
      if(!touched)throw new Error("CV intake activity could not be recorded");
      return expiresAt;
    },
    async finish({intake,status="COMPLETED"}){
      if(!intake||typeof intake.intakeId!=="string"||typeof intake.ownerUserId!=="string")throw new TypeError("An active CV intake is required");
      return repository.close({intakeId:intake.intakeId,ownerUserId:intake.ownerUserId,status,endedAt:clock.now()});
    },
    async expireDue({limit=50}={}){
      const now=clock.now();
      const due=await repository.listExpired({now,limit});
      let expired=0;
      for(const intake of due){
        if(await repository.close({intakeId:intake.intakeId,ownerUserId:intake.ownerUserId,status:"EXPIRED",endedAt:now}))expired++;
      }
      return Object.freeze({expired});
    }
  });
}
