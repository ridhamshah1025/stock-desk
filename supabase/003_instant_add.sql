-- Adding a stock starts the GitHub job right away (instead of waiting for the hourly run).
-- Needs one secret named github_token in Supabase Vault (you add it in the dashboard; never in code).
-- Without the secret nothing happens and the hourly run still loads the stock.
create extension if not exists pg_net;

create or replace function public.start_job_on_new_ticker() returns trigger
language plpgsql security definer set search_path = '' as $$
declare token text;
begin
  select decrypted_secret into token from vault.decrypted_secrets where name = 'github_token';
  if token is not null then
    perform net.http_post(
      url := 'https://api.github.com/repos/ridhamshah1025/stock-desk/actions/workflows/daily.yml/dispatches',
      body := '{"ref":"main","inputs":{"new_only":"true"}}'::jsonb,
      headers := jsonb_build_object('Authorization', 'Bearer ' || token, 'Accept', 'application/vnd.github+json',
                                    'User-Agent', 'stock-desk', 'Content-Type', 'application/json'));
  end if;
  return new;
exception when others then
  return new;          -- adding a stock must never fail because of this
end $$;

revoke all on function public.start_job_on_new_ticker() from public, anon, authenticated;
drop trigger if exists ticker_added on public.tickers;
create trigger ticker_added after insert on public.tickers for each row execute function public.start_job_on_new_ticker();
