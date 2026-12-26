export function measureInput(text) {
  if (typeof text !== "string") throw new TypeError("Input text must be a string");
  const normalized = text.normalize("NFC").trim();
  const codePoints = Array.from(normalized).length;
  const utf8Bytes = new TextEncoder().encode(normalized).byteLength;
  if (codePoints > 4000 || utf8Bytes > 16000) {
    return Object.freeze({ ok: false, reason: "INPUT_TOO_LONG", codePoints, utf8Bytes });
  }
  return Object.freeze({ ok: true, text: normalized, codePoints, utf8Bytes });
}
