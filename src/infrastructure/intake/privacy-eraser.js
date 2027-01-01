import { FAREWELL_WAIT_MS } from "../../core/privacy/privacy-rules.js";

// Finishes confirmed deletion requests (privacy phase P4). It runs inside the scheduled sweep,
// once the goodbye message has left the queue (sent, rejected or unknown), or after a fixed
// wait. It never resends anything and calls the one erasure function built in phase P2.
export function createPrivacyEraser({ privacyRepository, erasureRepository, clock, idGenerator }) {
  if (typeof privacyRepository?.listDue !== "function" ||
      typeof erasureRepository?.eraseSubject !== "function" ||
      typeof clock?.now !== "function" || typeof idGenerator?.next !== "function") {
    throw new TypeError("Privacy eraser dependencies are incomplete");
  }
  return Object.freeze({
    async run({ limit = 5 } = {}) {
      const now = clock.now();
      await privacyRepository.expireOldPending(now);
      const waitedSince = new Date(Date.parse(now) - FAREWELL_WAIT_MS).toISOString();
      const due = await privacyRepository.listDue({ waitedSince, limit });
      let erased = 0;
      for (const item of due) {
        try {
          await erasureRepository.eraseSubject({
            requestId: idGenerator.next(), subjectUserId: item.subjectUserId, now: clock.now(),
            confirmationId: item.confirmationId
          });
          erased += 1;
        } catch {
          console.warn("PRIVACY_ERASE_FAILED");
        }
      }
      return Object.freeze({ due: due.length, erased });
    }
  });
}
