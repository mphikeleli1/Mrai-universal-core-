-- Bind each inbound message to the exact route that authorised ingress.
-- Historical rows remain NULL and fail closed in the persisted-event resolver.
ALTER TABLE inbound_events ADD COLUMN route_id TEXT;
