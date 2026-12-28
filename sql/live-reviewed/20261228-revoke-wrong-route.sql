-- Reviewed one-time repair: revoke the sole active WhatsApp route only.
-- The count guard makes this a no-op if the live route count is not exactly one.
UPDATE channel_routes
SET status = 'revoked',
    updated_at = '2026-12-28T00:00:00.000Z'
WHERE channel = 'whatsapp'
  AND status = 'active'
  AND (SELECT COUNT(*) FROM channel_routes WHERE status = 'active') = 1;
