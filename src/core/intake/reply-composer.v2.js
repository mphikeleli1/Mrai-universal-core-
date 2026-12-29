import { REPLY_TEMPLATES_V2 } from "./reply-templates.v2.js";

const MAX_WHATSAPP_LENGTH = 4096;
const STATUS_LABELS = Object.freeze({
  available:"available",
  intake_only:"intake only",
  coming_soon:"coming soon",
  unconfigured:"not configured"
});
function entriesOf(catalogue) {
  if (Array.isArray(catalogue)) return catalogue;
  return typeof catalogue?.list === "function" ? catalogue.list() : [];
}
function descriptionFor(entry, language) {
  const map = entry?.description;
  if (typeof map === "string") return map;
  if (!map || typeof map !== "object") return "";
  const base = typeof language === "string" ? language.split("-")[0] : "en";
  return map[language] || map[base] || map.en || "";
}
function fit(text) {
  const chars = Array.from(String(text || ""));
  return chars.length <= MAX_WHATSAPP_LENGTH ? chars.join("") : chars.slice(0,MAX_WHATSAPP_LENGTH).join("");
}
function overview(entries) {
  if (!entries.length) return REPLY_TEMPLATES_V2.informational_empty;
  const lines = entries.map(entry =>
    "• " + entry.label + " — " + (STATUS_LABELS[entry.status] || "status unavailable"));
  return fit(REPLY_TEMPLATES_V2.informational_intro + "\n" + lines.join("\n"));
}
export function composeIntakeReply({interpretation,catalogue=[],decision=null}={}) {
  if (!interpretation || !["propose","clarify","informational","unsupported","refuse"].includes(interpretation.kind)) {
    throw new TypeError("Validated interpretation required");
  }
  const entries = entriesOf(catalogue);
  const id = interpretation.capability_id;
  const entry = id === null || id === undefined ? null :
    entries.find(item => (item.id || item.capability_id) === id) || null;
  let reply;
  if (decision?.reply === "recorded" && decision.createTask === true && entry) {
    reply = "I've recorded your request for " + entry.label + "." +
      (entry.status === "intake_only" ? " Building it is coming soon." : "");
  } else if (decision?.reply === "coming_soon") {
    reply = REPLY_TEMPLATES_V2.coming_soon.replace("{{capability_label}}",entry?.label || "This capability");
  } else if (decision?.reply === "unconfigured") {
    reply = (entry?.label || "This capability") + " is not configured yet, so I cannot currently use or start it.";
  } else if (entry?.status === "unconfigured" && ["propose","clarify","informational"].includes(interpretation.kind)) {
    reply = entry.label + " is not configured yet, so I cannot currently use or start it.";
  } else if (interpretation.kind === "refuse") reply = REPLY_TEMPLATES_V2.refuse;
  else if (entry?.status === "coming_soon" && ["propose","clarify"].includes(interpretation.kind)) {
    reply = REPLY_TEMPLATES_V2.coming_soon.replace("{{capability_label}}",entry.label);
  } else if (interpretation.kind === "clarify") reply = interpretation.clarification || REPLY_TEMPLATES_V2.unsupported;
  else if (interpretation.kind === "informational") {
    reply = entry ? descriptionFor(entry,interpretation.language) : overview(entries);
  } else if (interpretation.kind === "unsupported") {
    reply = REPLY_TEMPLATES_V2.unsupported + (entries.length ? "\n\n" + overview(entries) : "");
  } else if (!entry) {
    reply = REPLY_TEMPLATES_V2.unsupported + (entries.length ? "\n\n" + overview(entries) : "");
  } else {
    reply = descriptionFor(entry,interpretation.language) || ("I've recorded your request for " + entry.label + ".");
  }
  return fit(reply);
}
