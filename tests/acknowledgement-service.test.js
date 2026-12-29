import test from "node:test";
import assert from "node:assert/strict";
import { createChannelAcknowledgementService } from "../src/infrastructure/channel/acknowledgement-service.js";

test("temporary acknowledgement recovery only queries the last ten minutes", async () => {
  let query;
  const service = createChannelAcknowledgementService({
    inboundRepository: {
      async listPendingAcknowledgements(input) { query = input; return []; }
    },
    outboxRepository: { async enqueue() { throw new Error("no rows should be enqueued"); } },
    payloadSealer: { async open() { return ""; }, async seal() { return {}; } },
    activeSealKeyId: "test-key",
    clock: { now: () => "2026-12-29T00:00:00.000Z" },
    idGenerator: { next: () => "test-id" }
  });
  const result = await service.enqueuePending();
  assert.deepEqual(result, { examined: 0, enqueued: 0 });
  assert.equal(query.receivedAfter, "2026-12-28T23:50:00.000Z");
  assert.equal(query.limit, 10);
});
