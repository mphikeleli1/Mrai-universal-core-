import test from "node:test";
import assert from "node:assert/strict";
import { createChannelOutboxDrainer } from "../src/infrastructure/channel/outbox-drainer.js";
import { createChannelSweeper } from "../src/infrastructure/channel/sweeper.js";

test("outbound drainer is deny-by-default and preserves pending rows without claiming them", async () => {
  let claims = 0;
  let sends = 0;
  const drain = createChannelOutboxDrainer({
    outboxRepository: {
      async claimPending() { claims++; return null; },
      async getClaimedPayload() { throw new Error("must not read"); },
      async settle() { throw new Error("must not settle"); }
    },
    routeRepository: { async getActiveAddressForOwner() { throw new Error("must not read"); } },
    payloadSealer: { async open() { throw new Error("must not open"); } },
    channelPort: { async send() { sends++; } },
    clock: { now: () => "2026-12-27T00:00:00.000Z" },
    idGenerator: { next: () => "id" }
  });
  assert.deepEqual(await drain(5), { processed: 0, disabled: true });
  assert.equal(claims, 0);
  assert.equal(sends, 0);
});

test("scheduled sweep does not enqueue acknowledgements or drain while outbound is off", async () => {
  let acknowledgements = 0;
  let drains = 0;
  const sweeper = createChannelSweeper({
    outboxRepository: { async markExpiredSendingUnknown() { return 0; } },
    inboundRepository: { async reconcileUnmatchedStatuses() { return 0; } },
    acknowledgementService: { async enqueuePending() { acknowledgements++; return { enqueued: 0 }; } },
    drain: async () => { drains++; return { processed: 0 }; },
    clock: { now: () => "2026-12-27T00:00:00.000Z" },
    idGenerator: { next: () => "id" },
    acknowledgementEnabled: true,
    outboundEnabled: "off"
  });
  const result = await sweeper.run();
  assert.equal(result.outboundDisabled, true);
  assert.equal(result.drained, 0);
  assert.equal(acknowledgements, 0);
  assert.equal(drains, 0);
});

test("only the exact on value enables outbound draining", async () => {
  let claims = 0;
  const create = enabled => createChannelOutboxDrainer({
    outboxRepository: { async claimPending() { claims++; return null; }, async getClaimedPayload() {}, async settle() {} },
    routeRepository: { async getActiveAddressForOwner() {} },
    payloadSealer: { async open() {} },
    channelPort: { async send() {} },
    clock: { now: () => "2026-12-27T00:00:00.000Z" },
    idGenerator: { next: () => "id" },
    enabled
  });
  await create("ON")(1);
  await create("true")(1);
  assert.equal(claims, 0);
  await create("on")(1);
  assert.equal(claims, 1);
});
