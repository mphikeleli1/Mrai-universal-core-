export function createIdentityService({repository,hmac,clock,idGenerator}){
 if(!repository?.insert||!repository?.findByLookupHash||!hmac?.digest||!clock?.now||!idGenerator?.next)throw new TypeError("Identity ports missing");
 return {
  async create({externalSubject,keyId}){if(typeof externalSubject!=="string"||!externalSubject.trim()||!keyId)throw new TypeError("Subject and key id required");const lookupHash=await hmac.digest(keyId,externalSubject);const old=await repository.findByLookupHash(lookupHash);if(old)return old;const now=clock.now();const identity={userId:idGenerator.next(),lookupHash,lookupKeyId:keyId,status:"active",createdAt:now,updatedAt:now,version:1};await repository.insert(identity);return identity;},
  async resolve({externalSubject,keyId}){const hash=await hmac.digest(keyId,externalSubject);const i=await repository.findByLookupHash(hash);return i?.status==="active"?i:null;}
 };
}