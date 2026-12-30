-- The whole-market scan (job/scan.py). One row "_list" with a short line per stock, and one row per stock with its chart.
-- Run once in Supabase: SQL Editor -> paste -> Run. Only a signed-in account can read it. Only the evening job writes.
create table if not exists public.scan (
  ticker text primary key,
  data jsonb not null,
  updated_at timestamptz not null default now()
);
alter table public.scan enable row level security;
revoke all on public.scan from anon, authenticated;
grant select on public.scan to authenticated;
grant select, insert, update, delete on public.scan to service_role;
drop policy if exists "signed in can read" on public.scan;
create policy "signed in can read" on public.scan for select to authenticated using (true);
