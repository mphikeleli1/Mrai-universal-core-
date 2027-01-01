import {
  PRIVACY_MESSAGES, CODE_LENGTH, CODE_MINUTES, CODE_TTL_MS, MAX_WRONG_CODES,
  codeBinding, formatDaySast, isDeleteDataRequest, isSeeDataRequest, parseDeleteCode
} from "../../core/privacy/privacy-rules.js";

// Handles "what do you keep about me" and "delete my data" (privacy phase P4).
// It returns a reply and the database statements to save with it, or null when the message is
// not a privacy command. It never logs the message, the code or the name, and it never sends
// anything itself: the reply goes out through the one normal outbox.
export function createPrivacyCommands({
  db, payloadSealer, privacyRepository, hasher, hmacKeyId, clock, idGenerator,
  cryptoImpl = globalThis.crypto, loadText = null
}) {
  if (!db?.prepare || typeof payloadSealer?.open !== "function" ||
      typeof privacyRepository?.getLive !== "function" || typeof hasher?.digest !== "function" ||
      typeof hmacKeyId !== "string" || !hmacKeyId || typeof clock?.now !== "function" ||
      typeof idGenerator?.next !== "function" || typeof cryptoImpl?.getRandomValues !== "function") {
    throw new TypeError("Privacy commands dependencies are incomplete");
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

  function newCode() {
    const limit = 10 ** CODE_LENGTH;
    const bound = Math.floor(0x100000000 / limit) * limit;
    const buffer = new Uint32Array(1);
    do { cryptoImpl.getRandomValues(buffer); } while (buffer[0] >= bound);
    return String(buffer[0] % limit).padStart(CODE_LENGTH, "0");
  }

  const same = (a, b) => {
    if (typeof a !== "string" || typeof b !== "string" || a.length !== b.length) return false;
    let diff = 0;
    for (let i = 0; i < a.length; i += 1) diff |= a.charCodeAt(i) ^ b.charCodeAt(i);
    return diff === 0;
  };

  const reply = (text, statements = [], afterOutbound = []) =>
    Object.freeze({ reply: text, statements: Object.freeze(statements), afterOutbound: Object.freeze(afterOutbound) });

  async function startDelete({ userId, now, live }) {
    if (live?.status === "confirmed") return reply(PRIVACY_MESSAGES.delete_running);
    const confirmationId = idGenerator.next();
    const code = newCode();
    const expiresAt = new Date(Date.parse(now) + CODE_TTL_MS).toISOString();
    const codeHash = await hasher.digest(hmacKeyId, codeBinding({
      confirmationId, subjectUserId: userId, expiresAt, code
    }));
    return reply(PRIVACY_MESSAGES.delete_ask({ code, minutes: CODE_MINUTES }), [
      privacyRepository.prepareCancelPending(userId),
      privacyRepository.prepareCreate({
        confirmationId, subjectUserId: userId, codeHash, codeKeyId: hmacKeyId, createdAt: now, expiresAt
      })
    ]);
  }

  async function answerCode({ userId, now, code, live, replyOutboundId }) {
    if (!live) return reply(PRIVACY_MESSAGES.delete_no_request);
    if (live.status === "confirmed") return reply(PRIVACY_MESSAGES.delete_running);
    if (Date.parse(now) >= Date.parse(live.expiresAt)) {
      return reply(PRIVACY_MESSAGES.delete_expired, [privacyRepository.prepareExpire(live.confirmationId)]);
    }
    const expected = await hasher.digest(live.codeKeyId, codeBinding({
      confirmationId: live.confirmationId, subjectUserId: userId, expiresAt: live.expiresAt, code
    }));
    if (!same(expected, live.codeHash)) {
      const left = MAX_WRONG_CODES - (live.failedAttempts + 1);
      return reply(left > 0 ? PRIVACY_MESSAGES.delete_wrong({ left }) : PRIVACY_MESSAGES.delete_cancelled,
        [privacyRepository.prepareWrongCode(live.confirmationId)]);
    }
    return reply(PRIVACY_MESSAGES.delete_farewell, [], [
      privacyRepository.prepareConfirm({
        confirmationId: live.confirmationId, confirmedAt: now, farewellOutboundId: replyOutboundId
      }),
      privacyRepository.prepareAbortUnlessConfirmed({
        confirmationId: live.confirmationId, farewellOutboundId: replyOutboundId
      })
    ]);
  }

  return Object.freeze({
    async tryHandle({ record, replyOutboundId }) {
      const text = await (loadText ?? loadInboundText)(record);
      if (typeof text !== "string") return null;
      const code = parseDeleteCode(text);
      const wantsDelete = code === null && isDeleteDataRequest(text);
      const wantsSee = code === null && !wantsDelete && isSeeDataRequest(text);
      if (code === null && !wantsDelete && !wantsSee) return null;
      const userId = record.owner_user_id;
      const now = clock.now();
      if (wantsSee) {
        const summary = await privacyRepository.getSummary(userId);
        return reply(PRIVACY_MESSAGES.see({
          name: summary.name, messages: summary.messages, replies: summary.replies,
          since: summary.since ? formatDaySast(summary.since) : null
        }));
      }
      const live = await privacyRepository.getLive(userId);
      if (wantsDelete) return startDelete({ userId, now, live });
      return answerCode({ userId, now, code, live, replyOutboundId });
    }
  });
}
