-- One reliable clock for the timed jobs (GitHub's own schedule often skips runs).
-- Reuses the github_token already stored in Vault. GitHub's schedule stays as the backup.
begin;

create or replace function public.stock_timer(task text)
returns bigint language plpgsql security invoker set search_path = '' as $$
declare
  local_now timestamp := now() at time zone 'America/New_York';
  weekday int := extract(isodow from local_now);
  hm text := to_char(local_now,'HH24:MI');
  file text;
  args jsonb := '{}';
  token text;
  request_id bigint;
begin
  if task = 'pulse' then           -- news, prices and level alerts
    if (weekday <= 5 and hm between '06:00' and '20:05')
       or (weekday > 5 and hm like '%:0_' and extract(hour from local_now)::int % 3 = 0) then
      file := 'pulse.yml';
    end if;
  elsif task = 'watch' then        -- open trades before the open, the week's list on Sunday
    if weekday <= 5 and hm between '08:38' and '08:50' then
      file := 'watch.yml'; args := '{"mode":"morning"}';
    elsif weekday = 7 and hm between '17:58' and '18:10' then
      file := 'watch.yml'; args := '{"mode":"sunday"}';
    end if;
  elsif task = 'close' then        -- all stocks after the close; skipped when already saved
    if weekday <= 5 and hm between '16:33' and '16:45' then
      file := 'daily.yml'; args := '{"auto":"true"}';
    end if;
  end if;
  if file is null then
    return null;
  end if;
  select decrypted_secret into strict token from vault.decrypted_secrets where name='github_token';
  select net.http_post(
    url := 'https://api.github.com/repos/ridhamshah1025/stock-desk/actions/workflows/' || file || '/dispatches',
    body := jsonb_build_object('ref','main','inputs',args),
    headers := jsonb_build_object('Authorization','Bearer ' || token,'Accept','application/vnd.github+json',
                                  'User-Agent','stock-desk','Content-Type','application/json'),
    timeout_milliseconds := 10000) into request_id;
  return request_id;
end $$;
revoke all on function public.stock_timer(text) from public, anon, authenticated, service_role;

-- pg_cron uses UTC. Each pair covers summer and winter time; the function checks New York time.
select cron.schedule('stock-pulse','*/15 * * * *',$c$select public.stock_timer('pulse')$c$);
select cron.schedule('stock-watch-morning','40 12,13 * * 1-5',$c$select public.stock_timer('watch')$c$);
select cron.schedule('stock-watch-sunday','0 22,23 * * 0',$c$select public.stock_timer('watch')$c$);
select cron.schedule('stock-close','35 20,21 * * 1-5',$c$select public.stock_timer('close')$c$);
commit;
