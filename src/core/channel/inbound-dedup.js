export function createInboundDeduplicator({ repository }) {
  if (!repository || typeof repository.insertInbound !== "function") throw new TypeError("Inbound repository required");
  return {
    async accept(event) {
      try {
        await repository.insertInbound(event);
        return { status:"new", inboundEventId:event.inboundEventId };
      } catch (error) {
        if (error?.code === "DUPLICATE_INBOUND" || error?.cause?.code === "SQLITE_CONSTRAINT_UNIQUE" ||
            /UNIQUE constraint failed: channel_inbound_events\.provider, channel_inbound_events\.provider_message_id/i.test(String(error?.message))) {
          return { status:"duplicate" };
        }
        throw error;
      }
    }
  };
}
