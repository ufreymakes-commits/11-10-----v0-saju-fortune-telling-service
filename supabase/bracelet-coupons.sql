-- One single-use Shopify coupon per Ultimate (deluxe) buyer. Not applied yet: needs the owner's OK first.
create table if not exists public.bracelet_coupons (
  submission_id uuid primary key references public.submissions(id) on delete cascade,
  code text,
  shopify_discount_id text,
  status text not null default 'pending' check (status in ('pending','issued','failed')),
  attempts int not null default 0,
  last_error text,
  expires_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
alter table public.bracelet_coupons enable row level security;
-- No policies on purpose: only the server (service role) reads and writes this table.

-- Records that the owner was emailed about a failed coupon (one alert per buyer).
alter table public.bracelet_coupons add column if not exists admin_notified_at timestamptz;
