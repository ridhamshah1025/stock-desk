-- Run as the database owner. Use the same GitHub connection as ticker additions.
begin;
create extension if not exists pg_cron;
create extension if not exists pg_net;
-- Outgoing requests temporarily contain authorization headers.
revoke select on net.http_request_queue from public, anon, authenticated;

create table if not exists public.morning_delivery (
  session_day date primary key,
  claimed_at timestamptz not null default now(),
  accepted_at timestamptz
);
alter table public.morning_delivery enable row level security;
revoke all on public.morning_delivery from public, anon, authenticated;
grant select,insert,update on public.morning_delivery to service_role;

create or replace function public.stock_clock(probe boolean default false)
returns bigint language plpgsql security invoker set search_path = '' as $$
declare
  local_now timestamp := now() at time zone 'America/Toronto';
  action text;
  token text;
  request_id bigint;
begin
  if probe then
    action := 'check';
  elsif extract(isodow from local_now) > 5 then
    return null;
  elsif to_char(local_now,'HH24:MI') = '08:47' then
    action := 'market';
  elsif to_char(local_now,'HH24:MI') in ('08:56','09:04') then
    if exists (select from public.morning_delivery where session_day=local_now::date) then
      return null;
    end if;
    action := 'brief';
  else
    return null;
  end if;
  select decrypted_secret into strict token from vault.decrypted_secrets where name='github_token';
  select net.http_post(
    url := 'https://api.github.com/repos/ridhamshah1025/stock-desk/actions/workflows/clock.yml/dispatches',
    body := jsonb_build_object('ref','main','inputs',jsonb_build_object(
      'task',action,'day',local_now::date::text)),
    headers := jsonb_build_object('Authorization','Bearer ' || token,'Accept','application/vnd.github+json',
                                  'User-Agent','stock-desk','Content-Type','application/json'),
    timeout_milliseconds := 10000) into request_id;
  return request_id;
end $$;
revoke all on function public.stock_clock(boolean) from public, anon, authenticated, service_role;

-- pg_cron uses UTC. Test local time inside the function for both DST offsets.
select cron.schedule('stock-open-prepare','47,56 12,13 * * 1-5','select public.stock_clock()');
select cron.schedule('stock-open-check','4 13,14 * * 1-5','select public.stock_clock()');
commit;
