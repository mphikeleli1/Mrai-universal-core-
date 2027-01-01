import { REPLY_TEMPLATES_V2 } from "./reply-templates.v2.js";
import { MESSAGES } from "../messages/message-catalogue.js";
import { checkPlainText } from "../messages/wording-rules.js";

const MAX_WHATSAPP_LENGTH = 4096;
const STATUS_LABELS = Object.freeze({
  available:"available",
  intake_only:"I can start this",
  coming_soon:"coming soon",
  unconfigured:"not set up yet"
});
const STATUS_HEADINGS = Object.freeze({
  available:"Available:",
  intake_only:"What I can do now:",
  coming_soon:"Coming soon:",
  unconfigured:"Not set up yet:"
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
// Every composed reply must follow the plain-language rules. If one does not, the
// safe fixed reply is used instead, so the user is never sent hard-to-read wording.
// The emergency message is not composed here and is never passed through this check.
function guarded(text) {
  return checkPlainText(text).ok ? text : MESSAGES.reply_fallback;
}
function overviewLines(entries) {
  const lines = [];
  for (const status of ["available","intake_only","coming_soon","unconfigured"]) {
    const group = entries.filter(entry => entry.status === status);
    if (!group.length) continue;
    lines.push(STATUS_HEADINGS[status] || (STATUS_LABELS[status] + ":"));
    const operatingSystems = group.filter(entry => entry.kind === "os");
    const capabilities = group.filter(entry => entry.kind === "capability");
    const topLevel = group.filter(entry => entry.kind !== "os" && entry.kind !== "capability");
    for (const os of operatingSystems) {
      lines.push("• " + os.label);
      for (const capability of capabilities.filter(item => item.serves?.includes(os.id))) {
        lines.push("  ◦ " + capability.label + " — " + (STATUS_LABELS[capability.status] || "status unavailable"));
      }
    }
    // A capability belongs under its serving OSs, never as a separate product.
    // If its OS is in another status group, retain visibility with its OS context.
    for (const capability of capabilities) {
      const parents = entries.filter(item => item.kind === "os" && capability.serves?.includes(item.id));
      if (!parents.some(parent => parent.status === status)) {
        const parentLabels = parents.map(parent => parent.label).join(" and ");
        lines.push("• " + capability.label + (parentLabels ? " (for " + parentLabels + ")" : ""));
      }
    }
    for (const entry of topLevel) {
      lines.push("• " + entry.label + " — " + (STATUS_LABELS[entry.status] || "status unavailable"));
    }
  }
  return lines;
}
function overview(entries) {
  if (!entries.length) return REPLY_TEMPLATES_V2.informational_empty;
  return fit("Hi! I'm mrAI.\n" + overviewLines(entries).join("\n") + "\n…and other government services.");
}
const HEADING_LINES = new Set(Object.values(STATUS_HEADINGS));
// The same list as the "Hi" overview, without the greeting line and with the group
// headings in WhatsApp bold. Used right after a new user shares their name.
export function composeMenuList(catalogue) {
  const entries = entriesOf(catalogue);
  if (!entries.length) return "";
  const lines = overviewLines(entries).map(line => HEADING_LINES.has(line) ? "*" + line + "*" : line);
  return fit(lines.join("\n") + "\n…and other government services.");
}
function nextStep(entries) {
  const working = entries.filter(entry => entry.status === "available" || entry.status === "intake_only")
    .map(entry => entry.label).filter(Boolean);
  const now = working.length ? " Right now I can help with: " + working.join(", ") + "." : "";
  return now + REPLY_TEMPLATES_V2.unsupported_hint;
}
function unsupportedReply(entries) {
  return REPLY_TEMPLATES_V2.unsupported + nextStep(entries);
}
function comingSoonReply(label, entries) {
  return REPLY_TEMPLATES_V2.coming_soon.replace("{{capability_label}}",label) + nextStep(entries);
}
function notSetUpReply(label) {
  return label + " is not set up yet, so I can't use or start it.";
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
    reply = comingSoonReply(entry?.label || "This service",entries);
  } else if (decision?.reply === "unconfigured") {
    reply = notSetUpReply(entry?.label || "This service");
  } else if (entry?.status === "unconfigured" && ["propose","clarify","informational"].includes(interpretation.kind)) {
    reply = notSetUpReply(entry.label);
  } else if (interpretation.kind === "refuse") reply = REPLY_TEMPLATES_V2.refuse;
  else if (entry?.status === "coming_soon" && ["propose","clarify"].includes(interpretation.kind)) {
    reply = comingSoonReply(entry.label,entries);
  } else if (interpretation.kind === "clarify") reply = interpretation.clarification || REPLY_TEMPLATES_V2.unsupported;
  else if (interpretation.kind === "informational") {
    if (!entry) reply = overview(entries);
    else {
      const description = descriptionFor(entry,interpretation.language);
      if (entry.status === "coming_soon") {
        reply = /coming soon/i.test(description) ? description : description + " It is coming soon and isn't available yet.";
      }
      else if (entry.status === "intake_only") reply = "Right now: " + description;
      else reply = description;
    }
  } else if (interpretation.kind === "unsupported") {
    reply = unsupportedReply(entries);
  } else if (!entry) {
    reply = unsupportedReply(entries);
  } else {
    reply = descriptionFor(entry,interpretation.language) || ("I've recorded your request for " + entry.label + ".");
  }
  return guarded(fit(reply));
}
