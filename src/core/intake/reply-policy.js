const KINDS = new Set(["propose","clarify","informational","unsupported","refuse"]);
function matches(capability, id) {
  return Boolean(capability && (capability.id || capability.capability_id) === id);
}
function statusOf(capability) { return capability?.status || "available"; }
export function decideIntakeReply({interpretation,capabilityPack=null,openClarification=null}={}) {
  if (!interpretation || !KINDS.has(interpretation.kind)) throw new TypeError("Validated interpretation required");
  const packMatches = matches(capabilityPack,interpretation.capability_id);
  if (interpretation.kind === "propose") {
    if (!packMatches) return Object.freeze({reply:"unsupported_capability",createTask:false,initialState:null,taskId:null});
    if (statusOf(capabilityPack) === "coming_soon") return Object.freeze({reply:"coming_soon",createTask:false,initialState:null,taskId:null});
    if (statusOf(capabilityPack) === "unconfigured") return Object.freeze({reply:"unconfigured",createTask:false,initialState:null,taskId:null});
    if (!["available","intake_only"].includes(statusOf(capabilityPack))) return Object.freeze({reply:"unsupported_capability",createTask:false,initialState:null,taskId:null});
    return Object.freeze({reply:"recorded",createTask:true,initialState:"RECEIVED",taskId:null});
  }
  if (interpretation.kind === "clarify") {
    if (packMatches && statusOf(capabilityPack) === "unconfigured") {
      return Object.freeze({reply:"unconfigured",createTask:false,initialState:null,taskId:null});
    }
    if (packMatches && statusOf(capabilityPack) === "coming_soon") {
      return Object.freeze({reply:"coming_soon",createTask:false,initialState:null,taskId:null});
    }
    if (openClarification) {
      return Object.freeze({reply:"waiting",createTask:false,initialState:null,
        taskId:openClarification.taskId,capabilityLabel:openClarification.label});
    }
    if (!packMatches) return Object.freeze({reply:"model_clarification",createTask:false,initialState:null,taskId:null});
    if (!["available","intake_only"].includes(statusOf(capabilityPack))) return Object.freeze({reply:"model_clarification",createTask:false,initialState:null,taskId:null});
    return Object.freeze({reply:"clarification",createTask:true,initialState:"CLARIFYING",taskId:null});
  }
  if (interpretation.kind === "informational") return Object.freeze({reply:"informational",createTask:false,initialState:null,taskId:null});
  if (interpretation.kind === "unsupported") return Object.freeze({reply:"unsupported",createTask:false,initialState:null,taskId:null});
  return Object.freeze({reply:"refuse",createTask:false,initialState:null,taskId:null});
}
