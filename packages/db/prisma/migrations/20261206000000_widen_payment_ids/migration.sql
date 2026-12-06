-- Telegram payment charge ids are ~130 characters long (not a UUID): payment_events.event_id
-- (VARCHAR(128)) rejected them, so a paid top-up could not be recorded or credited.
-- Widening a VARCHAR is a catalog-only change: no table rewrite, no triggers fire.
ALTER TABLE "payment_events" ALTER COLUMN "event_id" TYPE VARCHAR(256);
-- wallet_transactions.idempotency_key = 'topup:' + charge id: keep generous headroom.
ALTER TABLE "wallet_transactions" ALTER COLUMN "idempotency_key" TYPE VARCHAR(300);
