import test from "node:test";
import assert from "node:assert/strict";
import { createJobsCvIntakeFlow, isAffirmative, isStop } from "../src/core/jobs/cv-intake-flow.js";

const DAY=86400000;
function fakeRepository(){
  const rows=new Map();
  return {
    rows,
    async createActive({intakeId,candidateId,ownerUserId,startedAt,expiresAt}){
      if([...rows.values()].some(r=>r.candidateId===candidateId&&r.status==="ACTIVE"))return{created:false,intakeId};
      rows.set(intakeId,Object.freeze({intakeId,candidateId,ownerUserId,status:"ACTIVE",startedAt,lastActivityAt:startedAt,expiresAt,endedAt:null,version:1}));
      return{created:true,intakeId};
    },
    async getActiveByCandidate({candidateId,ownerUserId}){
      return [...rows.values()].find(r=>r.candidateId===candidateId&&r.ownerUserId===ownerUserId&&r.status==="ACTIVE")??null;
    },
    async touch({intakeId,lastActivityAt,expiresAt}){
      const row=rows.get(intakeId);
      if(!row||row.status!=="ACTIVE")return false;
      rows.set(intakeId,Object.freeze({...row,lastActivityAt,expiresAt,version:row.version+1}));
      return true;
    },
    async close({intakeId,status,endedAt}){
      const row=rows.get(intakeId);
      if(!row||row.status!=="ACTIVE")return false;
      rows.set(intakeId,Object.freeze({...row,status,endedAt,version:row.version+1}));
      return true;
    },
    async listExpired({now,limit}){
      return [...rows.values()].filter(r=>r.status==="ACTIVE"&&r.expiresAt<=now).slice(0,limit);
    }
  };
}
function flow(now="2027-01-02T10:00:00.000Z"){
  let sequence=0;
  let current=now;
  const repository=fakeRepository();
  return {
    repository,
    clock:{now:()=>current},
    advance(ms){current=new Date(Date.parse(current)+ms).toISOString();},
    api:createJobsCvIntakeFlow({repository,clock:{now:()=>current},idGenerator:{next:()=>"intake-"+(++sequence)}})
  };
}

test("affirmative and stop detection stay conversational without exact phrases",()=>{
  for(const text of ["yes","Yeah","ok","Sure","let's do it","start","I'm ready","Yebo"])assert.equal(isAffirmative(text),true,text);
  for(const text of ["no","not now","what jobs do you have?","yes please send me the full list of every job today"])assert.equal(isAffirmative(text),false,text);
  for(const text of ["done","That's all","stop","finish"])assert.equal(isStop(text),true,text);
  assert.equal(isStop("I finished my degree in 2019"),false);
});

test("intake starts active with the approved 30-day retention window",async()=>{
  const f=flow();
  const intake=await f.api.start({candidateId:"candidate-1",ownerUserId:"owner-1"});
  assert.equal(intake.status,"ACTIVE");
  assert.equal(intake.created,true);
  assert.equal(Date.parse(intake.expiresAt)-Date.parse(intake.startedAt),30*DAY);
});

test("an active answer extends expiry and uses the newer activity time",async()=>{
  const f=flow();
  const intake=await f.api.start({candidateId:"candidate-1",ownerUserId:"owner-1"});
  f.advance(2*DAY);
  const expiry=await f.api.recordAnswerActivity({intake,ownerUserId:"owner-1"});
  assert.equal(Date.parse(expiry)-Date.parse(f.clock.now()),30*DAY);
  const active=await f.api.current({candidateId:"candidate-1",ownerUserId:"owner-1"});
  assert.equal(active.expiresAt,expiry);
  assert.equal(active.version,2);
});

test("finishing closes the intake so later messages are not answers",async()=>{
  const f=flow();
  const intake=await f.api.start({candidateId:"candidate-1",ownerUserId:"owner-1"});
  assert.equal(await f.api.finish({intake,ownerUserId:"owner-1",status:"COMPLETED"}),true);
  assert.equal(await f.api.current({candidateId:"candidate-1",ownerUserId:"owner-1"}),null);
  assert.equal(await f.api.recordAnswerActivity({intake,ownerUserId:"owner-1"}).then(()=>"ok",()=>"rejected"),"rejected");
});

test("expiry sweep is idempotent and only closes due intakes",async()=>{
  const f=flow();
  await f.api.start({candidateId:"candidate-1",ownerUserId:"owner-1"});
  f.advance(31*DAY);
  assert.equal((await f.api.expireDue()).expired,1);
  assert.equal((await f.api.expireDue()).expired,0);
  assert.equal(f.repository.rows.get("intake-1").status,"EXPIRED");
});
