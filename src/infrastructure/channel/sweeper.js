export function createChannelSweeper({
  outboxRepository, inboundRepository, acknowledgementService, drain, clock, idGenerator,
  acknowledgementEnabled, interpretationSweeper, intakeSweeper, usageGate,
  outboundEnabled = "off", telemetry = null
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
  // Observation only: timing is recorded around each existing step; the step itself is unchanged.
  const timed = (name, work) => telemetry && typeof telemetry.phase === "function"
    ? telemetry.phase(name, work)
    : work();

  return Object.freeze({
    async run() {
      const now = clock.now();
      const expired = await timed("outbox_expiry", () => outboxRepository.markExpiredSendingUnknown(now, idGenerator));
      const reconciledStatuses = await timed("status_reconcile", () => inboundRepository.reconcileUnmatchedStatuses({
        limit: 10, matchedAt: now, idGenerator
      }));
      const acknowledgements = acknowledgementEnabled && outboundEnabled === "on"
        ? await timed("acknowledgements", () => acknowledgementService.enqueuePending({ limit: 10 }))
        : Object.freeze({ examined: 0, enqueued: 0 });
      const interpretations = interpretationSweeper
        ? await timed("interpretation", () => interpretationSweeper.run())
        : Object.freeze({ created: 0, recovered: 0, expired: 0, processed: 0, disabled: true });
      const intake = intakeSweeper
        ? await timed("intake", () => intakeSweeper.run())
        : Object.freeze({ handled: 0, expired: 0, disabled: true });
      const usage = typeof usageGate?.sweep === "function"
        ? await timed("usage", () => usageGate.sweep())
        : Object.freeze({ expired: 0, reconciled: 0, settled: 0, warnings: 0 });
      const drained = outboundEnabled === "on"
        ? await timed("drain", () => drain(10))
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
    },

    // Runs only the existing steps a freshly stored message needs, using the same
    // interpretation sweeper, intake sweeper and outbox drain as the scheduled sweep.
    // It adds no second interpreter and no new execution path. Usage settlement,
    // outbox expiry and status reconciliation stay exclusively in the scheduled sweep.
    // An optional deadline lets the interpretation step hand a job back for a quick
    // retry instead of being cut off by the platform's background-work limit.
    async runInboundFastPath({ deadlineMs = null } = {}) {
      const interpretations = interpretationSweeper
        ? await interpretationSweeper.run(Number.isFinite(deadlineMs) ? { deadlineMs } : undefined)
        : Object.freeze({ created: 0, recovered: 0, expired: 0, processed: 0, disabled: true });
      const intake = intakeSweeper
        ? await intakeSweeper.run()
        : Object.freeze({ handled: 0, expired: 0, disabled: true });
      const drained = outboundEnabled === "on"
        ? await drain(10)
        : Object.freeze({ processed: 0, disabled: true });
      return Object.freeze({
        interpretations,
        intake,
        drained: drained.processed,
        outboundDisabled: outboundEnabled !== "on"
      });
    }
  });
}
