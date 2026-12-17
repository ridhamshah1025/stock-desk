-- Run once in Supabase: SQL Editor -> paste -> Run.
create table if not exists snapshot (
  ticker text primary key,
  data jsonb not null,
  updated_at timestamptz not null default now()
);
create table if not exists iv_history (
  day date not null,
  ticker text not null,
  iv30 real,
  iv1y real,
  primary key (day, ticker)
);
create table if not exists user_state (
  user_id uuid not null default auth.uid() references auth.users on delete cascade,
  key text not null,
  value jsonb,
  updated_at timestamptz not null default now(),
  primary key (user_id, key)
);

-- Nobody can read or write without signing in.
alter table snapshot enable row level security;
alter table iv_history enable row level security;
alter table user_state enable row level security;

create policy "signed in can read" on snapshot for select to authenticated using (true);
create policy "signed in can read" on iv_history for select to authenticated using (true);
create policy "own rows only" on user_state for all to authenticated
  using (user_id = auth.uid()) with check (user_id = auth.uid());
