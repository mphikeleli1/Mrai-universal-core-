PRAGMA foreign_keys = ON;

CREATE TABLE conversations (
  conversation_id TEXT PRIMARY KEY,
  owner_user_id TEXT NOT NULL REFERENCES identities(user_id),
  channel TEXT NOT NULL CHECK(channel = 'whatsapp'),
  status TEXT NOT NULL CHECK(status IN ('active','closed')),
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  version INTEGER NOT NULL DEFAULT 1 CHECK(version > 0)
);
CREATE UNIQUE INDEX idx_conversations_one_active
  ON conversations(owner_user_id, channel) WHERE status = 'active';

CREATE TABLE channel_routes (
  route_id TEXT PRIMARY KEY,
  owner_user_id TEXT NOT NULL REFERENCES identities(user_id),
  channel TEXT NOT NULL CHECK(channel = 'whatsapp'),
  address_payload_id TEXT NOT NULL REFERENCES protected_payloads(payload_id),
  lookup_hash TEXT NOT NULL,
  lookup_key_id TEXT NOT NULL,
  status TEXT NOT NULL CHECK(status IN ('active','revoked')),
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  UNIQUE(channel, lookup_hash)
);
CREATE INDEX idx_channel_routes_owner ON channel_routes(owner_user_id, channel, status);

CREATE TABLE inbound_events (
  event_id TEXT PRIMARY KEY,
  channel TEXT NOT NULL CHECK(channel = 'whatsapp'),
  provider_message_id TEXT NOT NULL,
  provider_event_type TEXT NOT NULL CHECK(provider_event_type IN ('incomingMessageReceived','outgoingMessageStatus')),
  provider_status TEXT,
  owner_user_id TEXT REFERENCES identities(user_id),
  conversation_id TEXT REFERENCES conversations(conversation_id),
  payload_id TEXT REFERENCES protected_payloads(payload_id),
  provider_timestamp INTEGER NOT NULL,
  received_at TEXT NOT NULL,
  processing_status TEXT NOT NULL CHECK(processing_status IN (
    'RECEIVED_PENDING_INTERPRETATION','STATUS_UNMATCHED','STATUS_MATCHED','IGNORED'
  )),
  CHECK(
    (provider_event_type = 'incomingMessageReceived' AND provider_status IS NULL) OR
    (provider_event_type = 'outgoingMessageStatus' AND provider_status IS NOT NULL)
  )
);
CREATE UNIQUE INDEX idx_inbound_message_dedupe
  ON inbound_events(channel, provider_message_id)
  WHERE provider_event_type = 'incomingMessageReceived';
CREATE UNIQUE INDEX idx_inbound_status_dedupe
  ON inbound_events(channel, provider_message_id, provider_status)
  WHERE provider_event_type = 'outgoingMessageStatus';
CREATE INDEX idx_inbound_conversation_time ON inbound_events(conversation_id, received_at);
CREATE INDEX idx_inbound_unmatched_status ON inbound_events(processing_status, provider_message_id);

CREATE TABLE outbound_messages (
  outbound_message_id TEXT PRIMARY KEY,
  conversation_id TEXT NOT NULL REFERENCES conversations(conversation_id),
  owner_user_id TEXT NOT NULL REFERENCES identities(user_id),
  payload_id TEXT NOT NULL REFERENCES protected_payloads(payload_id),
  delivery_class TEXT NOT NULL CHECK(delivery_class IN ('session','template')),
  status TEXT NOT NULL CHECK(status IN ('PENDING','SENDING','SENT_ACCEPTED','FAILED_FINAL','UNKNOWN')),
  idempotency_key TEXT NOT NULL UNIQUE,
  lease_expires_at TEXT,
  fencing_token TEXT,
  attempt_count INTEGER NOT NULL DEFAULT 0 CHECK(attempt_count >= 0),
  provider_message_id TEXT,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  version INTEGER NOT NULL DEFAULT 1 CHECK(version > 0),
  CHECK(
    (status = 'SENDING' AND lease_expires_at IS NOT NULL AND fencing_token IS NOT NULL) OR
    (status <> 'SENDING')
  )
);
CREATE INDEX idx_outbound_pending ON outbound_messages(status, created_at);
CREATE INDEX idx_outbound_conversation ON outbound_messages(conversation_id, created_at);
CREATE UNIQUE INDEX idx_outbound_provider_message
  ON outbound_messages(provider_message_id) WHERE provider_message_id IS NOT NULL;

CREATE TABLE outbound_attempts (
  attempt_id TEXT PRIMARY KEY,
  outbound_message_id TEXT NOT NULL REFERENCES outbound_messages(outbound_message_id),
  attempt_number INTEGER NOT NULL CHECK(attempt_number > 0),
  fencing_token TEXT NOT NULL,
  outcome TEXT NOT NULL CHECK(outcome IN ('accepted','rejected','unknown')),
  provider_message_id TEXT,
  attempted_at TEXT NOT NULL,
  UNIQUE(outbound_message_id, attempt_number)
);
CREATE INDEX idx_outbound_attempts_message ON outbound_attempts(outbound_message_id, attempt_number);

CREATE TABLE delivery_evidence (
  evidence_id TEXT PRIMARY KEY,
  channel TEXT NOT NULL CHECK(channel = 'whatsapp'),
  provider_message_id TEXT NOT NULL,
  provider_status TEXT NOT NULL,
  outbound_message_id TEXT REFERENCES outbound_messages(outbound_message_id),
  conversation_id TEXT REFERENCES conversations(conversation_id),
  received_at TEXT NOT NULL,
  matched_at TEXT,
  CHECK(
    (outbound_message_id IS NULL AND conversation_id IS NULL AND matched_at IS NULL) OR
    (outbound_message_id IS NOT NULL AND conversation_id IS NOT NULL AND matched_at IS NOT NULL)
  )
);
CREATE INDEX idx_delivery_evidence_provider ON delivery_evidence(channel, provider_message_id);
CREATE INDEX idx_delivery_evidence_unmatched ON delivery_evidence(matched_at, provider_message_id);

CREATE TRIGGER outbound_attempts_no_update BEFORE UPDATE ON outbound_attempts
BEGIN SELECT RAISE(ABORT,'outbound attempts are append-only'); END;
CREATE TRIGGER outbound_attempts_no_delete BEFORE DELETE ON outbound_attempts
BEGIN SELECT RAISE(ABORT,'outbound attempts are append-only'); END;
CREATE TRIGGER delivery_evidence_no_update BEFORE UPDATE ON delivery_evidence
BEGIN SELECT RAISE(ABORT,'delivery evidence is append-only'); END;
CREATE TRIGGER delivery_evidence_no_delete BEFORE DELETE ON delivery_evidence
BEGIN SELECT RAISE(ABORT,'delivery evidence is append-only'); END;

CREATE UNIQUE INDEX idx_delivery_evidence_matched_dedupe
  ON delivery_evidence(channel, provider_message_id, provider_status, outbound_message_id)
  WHERE outbound_message_id IS NOT NULL;
