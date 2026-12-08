-- Review popup + friend code ($5 off). Applied to production 2026-12-08. Additive only. Not applied yet: needs the owner's OK first.
create table if not exists public.report_reviews (
  submission_id uuid primary key references public.submissions(id) on delete cascade,
  rating smallint not null check (rating between 1 and 5),
  review_text text,
  reviewer_name text,
  -- Personal friend code, only for 4-5 star reviews. Friends enter it at checkout for 30% off.
  referral_code text unique,
  -- The popup tells buyers the review may be shown on the site. Nothing is shown until this is set to true.
  is_public boolean not null default false,
  created_at timestamptz not null default now()
);
alter table public.report_reviews enable row level security;
-- No policies on purpose: only the server (service role) reads and writes this table.

-- Friend-code orders: which code, and the cents taken off (null = full price). Was discount_percent until the $5 flat change.
alter table public.payments add column if not exists referral_code text;
alter table public.payments add column if not exists discount_cents int;
create index if not exists payments_referral_code_idx on public.payments (referral_code) where referral_code is not null;

-- Daily review digest to the owner (13:00 KST). Applied to production 2026-12-08.
alter table public.report_reviews add column if not exists owner_notified_at timestamptz;
