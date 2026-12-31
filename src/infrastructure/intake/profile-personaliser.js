import {
  NAME_MESSAGES, parseNameAnswer, parseCallMe, isForgetNameRequest, isBareGreeting
} from "../../core/profile/name-rules.js";
import { composeMenuList } from "../../core/intake/reply-composer.v2.js";
import { CAPABILITY_CATALOGUE } from "../../core/capabilities/catalogue.v1.js";

// Reply kinds where it is natural to add the one-time name question.
const ASKABLE = new Set([
  "recorded", "informational", "unsupported", "unsupported_capability", "coming_soon", "unconfigured"
]);

// Adjusts the already-chosen reply for the preferred-name feature. It never changes what task
// is created. If anything goes wrong it returns the normal reply untouched, and it never logs
// the user's message or name.
export function createProfilePersonaliser({
  db, payloadSealer, profileRepository, capabilityRegistry = CAPABILITY_CATALOGUE
}) {
  if (!db?.prepare || typeof payloadSealer?.open !== "function" ||
      typeof profileRepository?.get !== "function") {
    throw new TypeError("Profile personaliser dependencies are incomplete");
  }

  async function loadInboundText(record) {
    const row = await db.prepare(`SELECT p.payload_id,p.owner_user_id,p.purpose,p.key_id,p.algorithm,
        p.nonce_b64,p.ciphertext_b64,p.auth_tag_b64
      FROM interpretations i
      JOIN interpretation_jobs j ON j.job_id=i.job_id AND j.owner_user_id=i.owner_user_id
      JOIN inbound_events ie ON ie.event_id=j.inbound_event_id AND ie.owner_user_id=j.owner_user_id
      JOIN protected_payloads p ON p.payload_id=ie.payload_id AND p.owner_user_id=i.owner_user_id
      WHERE i.interpretation_id=? AND i.owner_user_id=? AND p.purpose='whatsapp-inbound'`)
      .bind(record.interpretation_id, record.owner_user_id).first();
    if (!row) return null;
    const body = JSON.parse(await payloadSealer.open({
      payloadId: row.payload_id, ownerUserId: row.owner_user_id, purpose: row.purpose,
      keyId: row.key_id, algorithm: row.algorithm, nonceB64: row.nonce_b64,
      ciphertextB64: row.ciphertext_b64, authTagB64: row.auth_tag_b64
    }));
    return body?.type === "text" && typeof body.text === "string" ? body.text : null;
  }

  function menuText() {
    try { return composeMenuList(capabilityRegistry); } catch { return ""; }
  }

  return Object.freeze({
    async personalise({ record, decision, openClarification = null, reply, emergency = false, now }) {
      const unchanged = Object.freeze({ reply, statements: Object.freeze([]) });
      if (emergency) return unchanged;
      const result = (text, statements) => Object.freeze({ reply: text, statements: Object.freeze(statements) });
      try {
        const text = await loadInboundText(record);
        if (text === null) return unchanged;
        const userId = record.owner_user_id;
        const profile = await profileRepository.get(userId);
        const plain = !decision.createTask && !openClarification && decision.reply !== "waiting";

        if (plain && isForgetNameRequest(text)) {
          return result(NAME_MESSAGES.forgotten, [profileRepository.prepareForgetName(userId, now)]);
        }
        const callMe = parseCallMe(text);
        if (plain && callMe) {
          return result(NAME_MESSAGES.updated(callMe), [profileRepository.prepareSetName(userId, callMe, now)]);
        }
        if (profile?.awaitingName) {
          if (plain) {
            const answer = parseNameAnswer(text);
            if (answer.kind === "name") {
              const menu = menuText();
              const message = NAME_MESSAGES.nice_to_meet_you(answer.name, menu !== "") + (menu ? "\n\n" + menu : "");
              return result(message, [profileRepository.prepareSetName(userId, answer.name, now)]);
            }
            if (answer.kind === "skip") {
              return result(NAME_MESSAGES.skipped, [profileRepository.prepareClearAwaiting(userId, now)]);
            }
          }
          return result(reply, [profileRepository.prepareClearAwaiting(userId, now)]);
        }
        if (profile?.preferredName && decision.reply === "informational" && isBareGreeting(text)) {
          // Greet by name, then show what mrAI can do, so "Send Hi" always leads to the list.
          const menu = menuText();
          return result(NAME_MESSAGES.greeting(profile.preferredName) + (menu ? "\n\n" + menu : ""), []);
        }
        if (!profile && ASKABLE.has(decision.reply)) {
          // A brand-new user who just says hello gets a proper welcome and the question.
          if (decision.reply === "informational" && isBareGreeting(text)) {
            return result(NAME_MESSAGES.welcome_ask, [profileRepository.prepareMarkAsked(userId, now)]);
          }
          // Anyone else is helped first; the question is added at the end.
          return result(reply + "\n\n" + NAME_MESSAGES.ask, [profileRepository.prepareMarkAsked(userId, now)]);
        }
        return unchanged;
      } catch {
        console.warn("PROFILE_STEP_SKIPPED");
        return unchanged;
      }
    }
  });
}
