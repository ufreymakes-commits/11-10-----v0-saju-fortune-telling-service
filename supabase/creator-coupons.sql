-- Single-use creator coupons: a code gives one free Standard order ($27.98: report + Ask the Gumiho 3 questions + 2027 Snapshot).
-- A code can be claimed exactly once: the claim is one atomic UPDATE ... WHERE used_at IS NULL in app/api/coupon/route.ts.
-- Additive only (new table). Apply with the owner's OK; nothing existing is changed.
create table if not exists public.creator_coupons (
  code text primary key,
  tier text not null default 'standard' check (tier in ('standard')),
  note text,                                   -- who the code was issued to (e.g. the creator's name)
  expires_at timestamptz,                      -- null = never expires
  used_at timestamptz,                         -- set when the code is claimed
  used_submission_id uuid references public.submissions(id) on delete set null,
  created_at timestamptz not null default now()
);
alter table public.creator_coupons enable row level security;
-- No policies on purpose: only the server (service role) reads and writes this table.
