-- Compatibility purchases: remember the PayPal payer email so "Find Your Report" can find them. Run once in the Supabase SQL editor. Safe to re-run.
-- The app writes this in a separate best-effort step, so it keeps working before this is applied.
ALTER TABLE compatibility_payments ADD COLUMN IF NOT EXISTS payer_email text;
CREATE INDEX IF NOT EXISTS compatibility_payments_payer_email_idx ON compatibility_payments (lower(payer_email));
