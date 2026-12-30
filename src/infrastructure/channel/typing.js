const ALLOWED_HOST_SUFFIXES = ["green-api.com", "greenapi.com"];
const CHAT_ID_PATTERN = /^\d{8,15}@c\.us$/;

export const TYPING_ROUND_MS = 18000;
export const TYPING_DISPLAY_MS = 20000;
export const TYPING_MAX_ROUNDS = 2;

function typingUrl(config) {
  const { instanceId, apiToken, apiUrl } = config || {};
  if (![instanceId, apiToken, apiUrl].every(value => typeof value === "string" && value.length > 0)) return null;
  try {
    const base = new URL(apiUrl);
    const hostname = base.hostname.toLowerCase();
    const isIpLiteral = hostname.startsWith("[") || /^\d{1,3}(?:\.\d{1,3}){3}$/.test(hostname);
    const allowed = ALLOWED_HOST_SUFFIXES.some(suffix => hostname === suffix || hostname.endsWith("." + suffix));
    if (base.protocol !== "https:" || base.username || base.password || isIpLiteral ||
        hostname === "localhost" || hostname.endsWith(".localhost") || !allowed) return null;
    return new URL(`/waInstance${encodeURIComponent(instanceId)}/sendTyping/${encodeURIComponent(apiToken)}`, base);
  } catch {
    return null;
  }
}

// Cosmetic only: never throws, never blocks a reply, never logs message content.
export async function sendTypingIndicator({ config, chatId, fetchImpl = fetch, typingTimeMs = TYPING_DISPLAY_MS }) {
  if (typeof chatId !== "string" || !CHAT_ID_PATTERN.test(chatId)) return false;
  const url = typingUrl(config);
  if (!url) return false;
  try {
    const response = await fetchImpl(url.toString(), {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ chatId, typingTime: typingTimeMs }),
      signal: AbortSignal.timeout(5000)
    });
    return response.ok === true;
  } catch {
    return false;
  }
}

export async function keepTyping({
  config, chatId, fetchImpl = fetch,
  rounds = TYPING_MAX_ROUNDS, intervalMs = TYPING_ROUND_MS,
  sleep = ms => new Promise(resolve => setTimeout(resolve, ms))
}) {
  let sent = 0;
  for (let round = 0; round < rounds; round++) {
    if (round > 0) await sleep(intervalMs);
    if (await sendTypingIndicator({ config, chatId, fetchImpl })) sent++;
  }
  return sent;
}
