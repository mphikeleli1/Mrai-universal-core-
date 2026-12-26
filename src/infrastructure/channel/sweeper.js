export function createChannelSweeper({
  outboxRepository, inboundRepository, acknowledgementService, drain, clock, idGenerator, acknowledgementEnabled
}) {
  for (const [name, target, methods] of [
    ["outboxRepository", outboxRepository, ["markExpiredSendingUnknown"]],
    ["inboundRepository", inboundRepository, ["reconcileUnmatchedStatuses"]],
    ["drain", { drain }, ["drain"]],
    ["clock", clock, ["now"]],
    ["idGenerator", idGenerator, ["next"]]
  ]) {
    if (!target || methods.some(method => typeof target[method] !== "function")) {
      throw new TypeError("Incomplete " + name);
    }
  }
  if (acknowledgementEnabled && typeof acknowledgementService?.enqueuePending !== "function") {
    throw new TypeError("Acknowledgement recovery service is required when test acknowledgements are enabled");
  }

  return Object.freeze({
    async run() {
      const now = clock.now();
      const expired = await outboxRepository.markExpiredSendingUnknown(now, idGenerator);
      const reconciledStatuses = await inboundRepository.reconcileUnmatchedStatuses({
        limit: 10, matchedAt: now, idGenerator
      });
      const drained = await drain(10);
      const acknowledgements = acknowledgementEnabled
        ? await acknowledgementService.enqueuePending({ limit: 10 })
        : Object.freeze({ examined: 0, enqueued: 0 });
      return Object.freeze({
        expired,
        reconciledStatuses,
        drained: drained.processed,
        acknowledgements: acknowledgements.enqueued
      });
    }
  });
}
