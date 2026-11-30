# Payment failure tracking

Goal: tell apart a buyer who **chose to leave** from one whose payment **failed against their will**.
Everything here is record-only. None of it changes when a payment is marked completed or failed.

## What is recorded

| Where | Field | Meaning |
|---|---|---|
| `payments.failure_reason` | `instrument-declined` | PayPal refused the card/PayPal funding at capture (buyer had approved) |
| | `capture-declined` / `capture-failed` | Capture came back DECLINED/FAILED (details in `failure_detail`) |
| | `order-created-expired` | Order never approved at PayPal within 3 hours |
| | `order-payer_action_required-expired` | Stuck at a card check (e.g. 3-D Secure) for 3 hours |
| | `order-voided` | PayPal voided the order |
| `payments.failure_detail` | jsonb | `orderStatus`, `captureStatus`, `statusReason`, `processorResponse` (card codes), `issues`, `debugId`, `paymentMethod`, `source` |
| `paypal_webhook_events` | `order_id`, `resource_id`, `resource_status`, `status_reason` | Which order each webhook was about |
| `analytics_events` (`checkout_issue`) | `stage` | `cancel_return` (PayPal's cancel link), `back_return` (browser Back), `success_return_unpaid`, `capture_error`, `action_required`, `create_error` |
| | `secondsAway` | Seconds between pressing pay and coming back (same tab only) |
| | `orderAgeSeconds` | Seconds since the server created the order (works across tabs) |
| | `paymentSource` | What PayPal reports the buyer picked on a not-approved order (often empty) |
| | `restoredFromCache` | Back-button return where the browser restored the page from cache |

## Why the PayPal page itself is still partly a black box

Checkout redirects to PayPal's page (no PayPal JS buttons). If a guest card is declined **on PayPal's page**,
PayPal shows the error there and the order simply stays `CREATED`; PayPal does not tell us why. So a
`cancel_return` with `CREATED` can still be either "changed my mind" or "card refused on PayPal's page".
Time away and retries are the best signals for that case.

## Suggested reading

- **Against their will:** any `failure_reason` of `instrument-declined`, `capture-*`, `*-payer_action_required-*`;
  a second attempt for the same submission; `secondsAway` over ~120s (they were filling in a card).
- **Chose to leave (likely):** one attempt only, `secondsAway` under ~10s, no later attempt.
- **Unclear:** everything else.

## Setup needed outside the code

1. Run `scripts/030_payment_failure_tracking.sql` in Supabase (additive; the app works without it, the new fields just stay empty).
2. In the PayPal developer dashboard, add the webhook events **Payment capture denied** (`PAYMENT.CAPTURE.DENIED`)
   and **Payment capture declined** (`PAYMENT.CAPTURE.DECLINED`) to the existing webhook.
