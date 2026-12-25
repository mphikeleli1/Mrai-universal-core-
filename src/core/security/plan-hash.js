import {sha256Hex} from "./canonical-json.js";
export async function createPlanHash(p,cryptoImpl=globalThis.crypto){
 if(!p?.taskId||!p?.ownerUserId||!p?.rulebookId||!p?.rulebookVersion||!Array.isArray(p.capabilities)||!p.parameters||typeof p.parameters!=="object")throw new TypeError("Incomplete execution plan");
 const capabilities=p.capabilities.map(c=>({capabilityId:c.capabilityId,version:c.version})).sort((a,b)=>a.capabilityId.localeCompare(b.capabilityId));
 return sha256Hex({taskId:p.taskId,ownerUserId:p.ownerUserId,rulebookId:p.rulebookId,rulebookVersion:p.rulebookVersion,capabilities,parameters:p.parameters},cryptoImpl);
}