export const OUTBOX_BLOCKING_STATUSES = Object.freeze(["PENDING", "SENDING", "UNKNOWN"]);
export const OUTBOX_GUARD_SQL = "SELECT COUNT(*) AS pending FROM outbound_messages WHERE status IN (" +
  OUTBOX_BLOCKING_STATUSES.map(status => "'" + status + "'").join(",") + ")";
