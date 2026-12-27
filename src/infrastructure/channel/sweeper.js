export function createChannelSweeper({
  outboxRepository, inboundRepository, acknowledgementService, drain, clock, idGenerator,
  acknowledgementEnabled, interpretationSweeper, intakeSweeper, usageGate,
  outboundEnabled = "off"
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
  if (acknowledgementEnabled && outboundEnabled === "on" && typeof acknowledgementService?.enqueuePending !== "function") {
    throw new TypeError("Acknowledgement recovery service is required when test acknowledgements are enabled");
  }
  if (interpretationSweeper && typeof interpretationSweeper.run !== "function") {
    throw new TypeError("Interpretation sweeper is incomplete");
  }
  if (intakeSweeper && typeof intakeSweeper.run !== "function") {
    throw new TypeError("Intake sweeper is incomplete");
  }

  return Object.freeze({
    async run() {
      const now = clock.now();
      const expired = await outboxRepository.markExpiredSendingUnknown(now, idGenerator);
      const reconciledStatuses = await inboundRepository.reconcileUnmatchedStatuses({
        limit: 10, matchedAt: now, idGenerator
      });
      const acknowledgements = acknowledgementEnabled && outboundEnabled === "on"
        ? await acknowledgementService.enqueuePending({ limit: 10 })
        : Object.freeze({ examined: 0, enqueued: 0 });
      const interpretations = interpretationSweeper
        ? await interpretationSweeper.run()
        : Object.freeze({ created: 0, recovered: 0, expired: 0, processed: 0, disabled: true });
      const intake = intakeSweeper
        ? await intakeSweeper.run()
        : Object.freeze({ handled: 0, expired: 0, disabled: true });
      const usage = typeof usageGate?.sweep === "function"
        ? await usageGate.sweep()
        : Object.freeze({ expired: 0, reconciled: 0, settled: 0, warnings: 0 });
      const drained = outboundEnabled === "on"
        ? await drain(10)
        : Object.freeze({ processed: 0, disabled: true });
      return Object.freeze({
        expired,
        reconciledStatuses,
        drained: drained.processed,
        outboundDisabled: outboundEnabled !== "on",
        acknowledgements: acknowledgements.enqueued,
        interpretations,
        intake,
        usage
      });
    }
  });
}
