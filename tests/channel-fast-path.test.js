import test from "node:test";
import assert from "node:assert/strict";
import { createChannelSweeper } from "../src/infrastructure/channel/sweeper.js";

function harness({ outboundEnabled = "on", interpretationFails = false } = {}) {
  const calls = [];
  const sweeper = createChannelSweeper({
    outboxRepository: { async markExpiredSendingUnknown() { calls.push("outbox_expiry"); return 0; } },
    inboundRepository: { async reconcileUnmatchedStatuses() { calls.push("status_reconcile"); return 0; } },
    drain: async limit => { calls.push("drain:" + limit); return { processed: 1 }; },
    clock: { now: () => "2026-12-30T20:00:00.000Z" },
    idGenerator: { next: () => "id-1" },
    acknowledgementEnabled: false,
    interpretationSweeper: {
      async run() {
        calls.push("interpretation");
        if (interpretationFails) throw new Error("simulated interpretation failure");
        return { created: 1, recovered: 0, expired: 0, processed: 1 };
      }
    },
    intakeSweeper: { async run() { calls.push("intake"); return { handled: 1, expired: 0 }; } },
    usageGate: { async sweep() { calls.push("usage_sweep"); return {}; } },
    outboundEnabled
  });
  return { sweeper, calls };
}

test("inbound fast path runs interpretation, intake and drain in order and nothing else", async () => {
  const { sweeper, calls } = harness();
  const result = await sweeper.runInboundFastPath();
  assert.deepEqual(calls, ["interpretation", "intake", "drain:10"]);
  assert.equal(result.drained, 1);
  assert.equal(result.outboundDisabled, false);
});

test("inbound fast path never sends when outbound is off", async () => {
  const { sweeper, calls } = harness({ outboundEnabled: "off" });
  const result = await sweeper.runInboundFastPath();
  assert.deepEqual(calls, ["interpretation", "intake"]);
  assert.equal(result.outboundDisabled, true);
  assert.equal(result.drained, 0);
});

test("inbound fast path failure rejects and leaves later steps to the scheduled sweep", async () => {
  const { sweeper, calls } = harness({ interpretationFails: true });
  await assert.rejects(() => sweeper.runInboundFastPath(), /simulated interpretation failure/);
  assert.deepEqual(calls, ["interpretation"]);
});

test("the scheduled sweep keeps its full step list including usage settlement", async () => {
  const { sweeper, calls } = harness();
  await sweeper.run();
  assert.deepEqual(calls, [
    "outbox_expiry", "status_reconcile", "interpretation", "intake", "usage_sweep", "drain:10"
  ]);
});
