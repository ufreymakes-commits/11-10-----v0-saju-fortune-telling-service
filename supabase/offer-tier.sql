-- Applied to production 2026-12-01 (migration payments_add_offer_tier).
-- NULL = legacy checkout (19.99 / 27.98 by gumiho_addon); 'basic' | 'standard' | 'deluxe' = 3-tier checkout.
alter table public.payments add column if not exists offer_tier text;
