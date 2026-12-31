export const SIGNATURE = "\u{1F30D} *mrAI\u2122*";
const MAX_WHATSAPP_LENGTH = 4096;

// Adds the mrAI signature to the end of an outgoing message. A message that
// already ends with it is left alone, and an over-long message is shortened so
// the signature always fits.
export function withSignature(text) {
  if (typeof text !== "string") throw new TypeError("Message text must be a string");
  const body = text.replace(/\s+$/u, "");
  if (body.endsWith(SIGNATURE)) return body;
  const room = MAX_WHATSAPP_LENGTH - Array.from(SIGNATURE).length - 2;
  const chars = Array.from(body);
  const fitted = chars.length <= room ? body : chars.slice(0, room).join("");
  return fitted + "\n\n" + SIGNATURE;
}
