-- WhatsApp communication layer. Text payloads are stored only through protected_payloads.
PRAGMA foreign_keys = ON;

CREATE TABLE channel_identities (
  channel_identity_id TEXT PRIMARY KEY,
  user_id TEXT NOT NULL REFERENCES identities(user_id),
  channel TEXT NOT NULL CHECK(channel = 'whatsapp'),
  external_id TEXT NOT NULL,
  provider TEXT NOT NULL CHECK(provider IN ('green-api','meta-cloud-api')),
  assurance_level INTEGER NOT NULL DEFAULT 1 CHECK(assurance_level = 1),
  verified_at TEXT,
  revoked_at TEXT,
  created_at TEXT NOT NULL,
  UNIQUE(channel, external_id)
);

CREATE TABLE channel_conversations (
  conversation_id TEXT PRIMARY KEY,
  user_id TEXT NOT NULL REFERENCES identities(user_id),
  channel TEXT NOT NULL CHECK(channel = 'whatsapp'),
  status TEXT NOT NULL CHECK(status IN ('open','paused','closed')),
  current_task_id TEXT REFERENCES core_tasks(task_id),
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  expires_at TEXT
);
CREATE UNIQUE INDEX idx_channel_one_open_conversation
  ON channel_conversations(user_id, channel) WHERE status = 'open';
CREATE INDEX idx_channel_conversations_user_status
  ON channel_conversations(user_id, channel, status, updated_at);

CREATE TABLE channel_inbound_events (
  inbound_event_id TEXT PRIMARY KEY,
  provider TEXT NOT NULL CHECK(provider IN ('green-api','meta-cloud-api')),
  provider_message_id TEXT NOT NULL,
  channel_identity_id TEXT NOT NULL REFERENCES channel_identities(channel_identity_id),
  conversation_id TEXT NOT NULL REFERENCES channel_conversations(conversation_id),
  message_type TEXT NOT NULL CHECK(message_type IN ('text','voice','photo','document','link','button_reply','list_reply','unsupported')),
  payload_ref TEXT REFERENCES protected_payloads(payload_id),
  media_ref TEXT,
  media_mime_type TEXT,
  media_size_bytes INTEGER,
  media_file_name TEXT,
  media_status TEXT NOT NULL DEFAULT 'not_applicable' CHECK(media_status IN ('not_applicable','refused_pending_scanner')),
  status TEXT NOT NULL DEFAULT 'received' CHECK(status IN ('received','processing','processed','unsupported')),
  dedup_status TEXT NOT NULL DEFAULT 'new' CHECK(dedup_status IN ('new','duplicate')),
  received_at TEXT NOT NULL,
  normalized_at TEXT,
  failure_code TEXT,
  UNIQUE(provider, provider_message_id)
);
CREATE INDEX idx_channel_inbound_conversation_time
  ON channel_inbound_events(conversation_id, received_at);
CREATE INDEX idx_channel_inbound_status_time
  ON channel_inbound_events(status, received_at);

CREATE TABLE channel_outbound_messages (
  outbound_message_id TEXT PRIMARY KEY,
  client_message_id TEXT NOT NULL UNIQUE,
  conversation_id TEXT NOT NULL REFERENCES channel_conversations(conversation_id),
  task_id TEXT REFERENCES core_tasks(task_id),
  message_type TEXT NOT NULL CHECK(message_type IN ('text','buttons','list','file','template')),
  payload_ref TEXT REFERENCES protected_payloads(payload_id),
  provider_message_id TEXT,
  status TEXT NOT NULL CHECK(status IN ('queued','sent','delivered','read','failed','outcome_unknown')),
  reconciliation_attempts INTEGER NOT NULL DEFAULT 0 CHECK(reconciliation_attempts >= 0),
  reconciled_at TEXT,
  created_at TEXT NOT NULL,
  sent_at TEXT,
  last_error_code TEXT
);
CREATE UNIQUE INDEX idx_channel_outbound_provider_message
  ON channel_outbound_messages(provider_message_id) WHERE provider_message_id IS NOT NULL;
CREATE INDEX idx_channel_outbound_conversation_time
  ON channel_outbound_messages(conversation_id, created_at);
CREATE INDEX idx_channel_outbound_status_time
  ON channel_outbound_messages(status, created_at);

-- Metadata only. Provider media is never fetched or copied into Core storage in Batch B.
CREATE TABLE channel_media (
  media_id TEXT PRIMARY KEY,
  inbound_event_id TEXT NOT NULL UNIQUE REFERENCES channel_inbound_events(inbound_event_id),
  provider_media_ref TEXT NOT NULL,
  mime_type TEXT,
  size_bytes INTEGER CHECK(size_bytes IS NULL OR size_bytes >= 0),
  file_name TEXT,
  media_status TEXT NOT NULL CHECK(media_status = 'refused_pending_scanner'),
  provider_reference_expires_at TEXT,
  created_at TEXT NOT NULL
);

CREATE TRIGGER channel_inbound_events_no_update
BEFORE UPDATE ON channel_inbound_events
WHEN OLD.provider != NEW.provider OR OLD.provider_message_id != NEW.provider_message_id
  OR OLD.channel_identity_id != NEW.channel_identity_id OR OLD.conversation_id != NEW.conversation_id
BEGIN SELECT RAISE(ABORT,'inbound event identity is immutable'); END;

CREATE TRIGGER channel_media_no_update
BEFORE UPDATE ON channel_media
BEGIN SELECT RAISE(ABORT,'media metadata is immutable'); END;
CREATE TRIGGER channel_media_no_delete
BEFORE DELETE ON channel_media
BEGIN SELECT RAISE(ABORT,'media metadata is immutable'); END;
