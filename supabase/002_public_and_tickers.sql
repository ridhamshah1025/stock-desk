-- Anyone can look at the charts; only the signed-in owner can change the stock list.
drop policy if exists "signed in can read" on snapshot;
drop policy if exists "anyone can read" on snapshot;
create policy "anyone can read" on snapshot for select to anon, authenticated using (true);

create table if not exists tickers (
  ticker text primary key check (ticker ~ '^[A-Z][A-Z0-9.\-]{0,9}$'),
  error text,
  created_at timestamptz not null default now()
);
alter table tickers enable row level security;
drop policy if exists "signed in can read" on tickers;
drop policy if exists "signed in can add" on tickers;
drop policy if exists "signed in can remove" on tickers;
create policy "signed in can read" on tickers for select to authenticated using (true);
create policy "signed in can add" on tickers for insert to authenticated with check (error is null);
create policy "signed in can remove" on tickers for delete to authenticated using (ticker <> 'SPY');

insert into tickers (ticker) values
  ('SPY'),('QQQ'),('AAPL'),('AMD'),('AMZN'),('GOOGL'),('META'),('MSFT'),('MU'),('NVDA'),('TSLA')
on conflict do nothing;
