export function createD1IdentityRepository(db){return {
 async insert(i){await db.prepare("INSERT INTO identities(user_id,lookup_hash,lookup_key_id,status,created_at,updated_at,version) VALUES(?,?,?,?,?,?,?)").bind(i.userId,i.lookupHash,i.lookupKeyId,i.status,i.createdAt,i.updatedAt,i.version).run();},
 async findByLookupHash(h){const r=await db.prepare("SELECT * FROM identities WHERE lookup_hash=?").bind(h).first();return r&&{userId:r.user_id,lookupHash:r.lookup_hash,lookupKeyId:r.lookup_key_id,status:r.status,createdAt:r.created_at,updatedAt:r.updated_at,version:r.version};}
};}