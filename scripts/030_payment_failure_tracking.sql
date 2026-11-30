-- Why a checkout did not finish (analysis only). Additive, nullable columns: safe to run any time,
-- and the app keeps working the same before and after it is run.

-- Reason a payment row ended up failed, e.g. 'instrument-declined', 'capture-declined', 'order-created-expired',
-- with PayPal's details (order/capture status, status_details.reason, processor_response codes, issues).
ALTER TABLE public.payments
  ADD COLUMN IF NOT EXISTS failure_reason text,
  ADD COLUMN IF NOT EXISTS failure_detail jsonb;

-- Which order / capture each PayPal webhook event was about, and the status PayPal reported.
ALTER TABLE public.paypal_webhook_events
  ADD COLUMN IF NOT EXISTS order_id text,
  ADD COLUMN IF NOT EXISTS resource_id text,
  ADD COLUMN IF NOT EXISTS resource_status text,
  ADD COLUMN IF NOT EXISTS status_reason text;

CREATE INDEX IF NOT EXISTS paypal_webhook_events_order_id_idx ON public.paypal_webhook_events (order_id);
