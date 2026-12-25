export function createD1TaskRepository(db){
 if(!db?.prepare)throw new TypeError("D1 binding required");
 const map=r=>r&&({taskId:r.task_id,ownerUserId:r.owner_user_id,status:r.status.toUpperCase(),createdAt:r.created_at,updatedAt:r.updated_at,version:r.version,planHash:r.plan_hash});
 return {
  async create(t){await db.prepare("INSERT INTO core_tasks(task_id,status,created_at,updated_at,version,owner_user_id,plan_hash) VALUES(?,?,?,?,?,?,?)").bind(t.taskId,t.status.toLowerCase(),t.createdAt,t.updatedAt,t.version,t.ownerUserId,t.planHash).run();},
  async get(id,owner){return map(await db.prepare("SELECT * FROM core_tasks WHERE task_id=? AND owner_user_id=?").bind(id,owner).first());},
  async latestHash(id){const r=await db.prepare("SELECT integrity_hash FROM core_task_events WHERE task_id=? ORDER BY sequence_no DESC LIMIT 1").bind(id).first();return r?.integrity_hash??null;},
  async transition({current,expectedVersion,event}){const r=await db.prepare("UPDATE core_tasks SET status=?,updated_at=?,version=?,plan_hash=?,transition_event_id=?,transition_type=?,transition_actor=?,transition_payload_json=?,transition_integrity_hash=? WHERE task_id=? AND owner_user_id=? AND version=?").bind(current.status.toLowerCase(),current.updatedAt,current.version,current.planHash,event.eventId,event.eventType,event.actor,JSON.stringify(event.payload),event.integrityHash,current.taskId,current.ownerUserId,expectedVersion).run();if(r.meta?.changes!==1)throw Object.assign(new Error("Task changed or version mismatch"),{code:"CONFLICT"});},
  async listEvents(id){const r=await db.prepare("SELECT * FROM core_task_events WHERE task_id=? ORDER BY sequence_no").bind(id).all();return (r.results??[]).map(e=>({eventId:e.event_id,taskId:e.task_id,eventType:e.event_type,occurredAt:e.occurred_at,actor:e.actor,payload:JSON.parse(e.payload_json),integrityHash:e.integrity_hash,previousHash:e.previous_hash,sequenceNo:e.sequence_no}));}
 };
}