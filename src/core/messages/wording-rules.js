export const MAX_SENTENCE_WORDS = 20;
export const MAX_CLARIFICATION_WORDS = 25;

export const HARD_WORDS = Object.freeze({
  requisite: "needed",
  documentation: "documents",
  initiate: "start",
  commence: "start",
  utilise: "use",
  utilize: "use",
  ascertain: "find out",
  subsequently: "then",
  capability: "service",
  capabilities: "services",
  configured: "set up",
  interpretation: "reading",
  allowance: "limit",
  intake: "details",
  verification: "check"
});

const HARD_PATTERNS = Object.freeze(Object.keys(HARD_WORDS).map(word => new RegExp("\\b" + word + "\\b", "i")));

function fail(reason) { return Object.freeze({ ok: false, reason }); }
function words(text) { return text.split(/\s+/).filter(Boolean); }
function sentences(text) { return text.split(/[.!?\n]+/).map(part => part.trim()).filter(Boolean); }

export function checkPlainText(text) {
  if (typeof text !== "string" || !text.trim()) return fail("EMPTY");
  if (HARD_PATTERNS.some(pattern => pattern.test(text))) return fail("HARD_WORD");
  if (sentences(text).some(sentence => words(sentence).length > MAX_SENTENCE_WORDS)) return fail("LONG_SENTENCE");
  return Object.freeze({ ok: true });
}

export function checkClarification(text) {
  const plain = checkPlainText(text);
  if (!plain.ok) return plain;
  if (words(text).length > MAX_CLARIFICATION_WORDS) return fail("TOO_LONG");
  if ((text.match(/\?/g) || []).length > 1) return fail("TWO_QUESTIONS");
  if (!/\?/.test(text) && !/^\s*(please|tell me|send|type|reply)\b/i.test(text)) return fail("NO_NEXT_STEP");
  return Object.freeze({ ok: true });
}
