const KINDS = new Set(["propose","clarify","informational","unsupported","refuse"]);
export function decideIntakeReply({interpretation,capabilityPack=null,hasOpenClarification=false}={}) {
  if (!interpretation || !KINDS.has(interpretation.kind)) throw new TypeError("Validated interpretation required");
  const packMatches = capabilityPack && capabilityPack.capability_id === interpretation.capability_id;
  if (interpretation.kind === "propose") {
    return packMatches
      ? Object.freeze({reply:"recorded",createTask:true,initialState:"RECEIVED",taskId:null})
      : Object.freeze({reply:"unsupported_capability",createTask:false,initialState:null,taskId:null});
  }
  if (interpretation.kind === "clarify") {
    if (hasOpenClarification && packMatches) {
      return Object.freeze({reply:"waiting",createTask:false,initialState:null,taskId:null});
    }
    return packMatches
      ? Object.freeze({reply:"clarification",createTask:true,initialState:"CLARIFYING",taskId:null})
      : Object.freeze({reply:"model_clarification",createTask:false,initialState:null,taskId:null});
  }
  if (interpretation.kind === "informational") return Object.freeze({reply:"informational",createTask:false,initialState:null,taskId:null});
  if (interpretation.kind === "unsupported") return Object.freeze({reply:"unsupported",createTask:false,initialState:null,taskId:null});
  return Object.freeze({reply:"refuse",createTask:false,initialState:null,taskId:null});
}
