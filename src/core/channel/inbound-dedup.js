export function createInboundDeduplicator({ repository }) {
  if (!repository || typeof repository.insertInbound !== "function") throw new TypeError("Inbound repository required");
  return {
    async accept(event, payloadRecord=null) {
      try {
        await repository.insertInbound({event,payloadRecord});
        return { status:"new", inboundEventId:event.inboundEventId };
      } catch (error) {
        if (error?.code === "DUPLICATE_INBOUND" ||
            /UNIQUE constraint failed: channel_inbound_events\.provider, channel_inbound_events\.provider_message_id/i.test(String(error?.message))) {
          return { status:"duplicate" };
        }
        throw error;
      }
    }
  };
}
