const MAX_NAME_LENGTH = 40;
const MAX_NAME_WORDS = 3;

const SKIP_WORDS = new Set([
  "skip", "no", "nope", "nah", "later", "no thanks", "no thank you",
  "rather not", "not now", "pass"
]);
const NOT_A_NAME = new Set([
  "hi", "hello", "hey", "hiya", "yo", "menu", "help", "yes", "yeah", "yebo",
  "ok", "okay", "thanks", "thank you", "thx", "cancel", "stop", "start",
  "later", "tomorrow", "tonight", "today", "now", "soon", "back"
]);
const REQUEST_WORDS = /\b(please|plz|need|want|help|how|what|when|where|why|can|could|would|order|book|find|get|send|check|apply|pay|fine|plumber|kfc|cv|job)\b/iu;
const ANSWER_PREFIX = /^(?:my name is|i am called|i'm called|call me|it's|its|i am|i'm|im|this is)\s+/iu;
const CALL_ME = /^\s*(?:please\s+)?(?:call me|my name is|my preferred name is|rather call me)\s+(.+?)\s*$/iu;
const FORGET_NAME = /\b(?:forget|remove|delete|clear|erase)\s+(?:my|the)\s+name\b|\bstop calling me\b/iu;
const BARE_GREETING = /^\s*(?:hi|hello|hey|hiya|howzit|heita|sawubona|molo|dumela|good (?:morning|afternoon|evening))(?:\s+(?:mrai|there))?\s*[!.?]*\s*$/iu;

// Names only ever contain letters, marks, apostrophes, spaces and hyphens, so wrapping
// one in asterisks (WhatsApp bold) is safe. The saved name itself is never changed.
export const NAME_MESSAGES = Object.freeze({
  welcome_ask: "Welcome! I'm *mrAI*, your personal AI assistant. What would you like me to call you? You can skip this if you prefer.",
  ask: "By the way, what would you like me to call you? You can skip this if you prefer.",
  greeting: name => "Welcome back, *" + name + "*. How may I help you?",
  nice_to_meet_you: (name, withMenu = false) => "Thanks, *" + name + "*. Nice to meet you! " +
    (withMenu ? "I can help with the following, or anything else you need:" : "How may I help you?"),
  updated: name => "Got it. I'll call you *" + name + "* from now on.",
  forgotten: "Done. I've forgotten your name.",
  skipped: "No problem. How may I help you?"
});

function normalise(text) {
  return String(text ?? "").normalize("NFC").replace(/\s+/gu, " ").trim().toLowerCase().replace(/[.!,]+$/u, "");
}

export function cleanName(raw) {
  if (typeof raw !== "string") return null;
  const text = raw.normalize("NFC").replace(/\s+/gu, " ").trim().replace(/[.!,]+$/u, "");
  if (!text || text.length > MAX_NAME_LENGTH) return null;
  if (!/^\p{L}[\p{L}\p{M}'\u2019 -]*$/u.test(text)) return null;
  if (text.split(" ").length > MAX_NAME_WORDS) return null;
  return text;
}

// Used only right after the name question was asked.
export function parseNameAnswer(text) {
  if (typeof text !== "string") return Object.freeze({ kind: "none" });
  if (SKIP_WORDS.has(normalise(text))) return Object.freeze({ kind: "skip" });
  const name = cleanName(text.trim().replace(ANSWER_PREFIX, ""));
  if (!name) return Object.freeze({ kind: "none" });
  if (NOT_A_NAME.has(name.toLowerCase()) || REQUEST_WORDS.test(name)) return Object.freeze({ kind: "none" });
  return Object.freeze({ kind: "name", name });
}

// "call me X" at any time. Returns the name or null.
export function parseCallMe(text) {
  if (typeof text !== "string") return null;
  const match = CALL_ME.exec(text);
  if (!match) return null;
  const name = cleanName(match[1]);
  if (!name || NOT_A_NAME.has(name.toLowerCase())) return null;
  return name;
}

export function isForgetNameRequest(text) {
  return typeof text === "string" && FORGET_NAME.test(text);
}

export function isBareGreeting(text) {
  return typeof text === "string" && BARE_GREETING.test(text);
}
