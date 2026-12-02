-- Purgō: what customers look at.
--   portal_open           a customer signed in to (or opened) their portal (at most once every 30 minutes)
--   portfolio_quote_view  a portfolio customer opened the Quote tab (at most once every 30 minutes per portfolio)
--   quote_view            someone opened an emailed quote link (logged by the quote-public function)
-- Staff previews are never logged. Safe to re-run.

create table if not exists public.customer_activity (
  id uuid primary key default gen_random_uuid(),
  kind text not null check (kind in ('portal_open','portfolio_quote_view','quote_view')),
  portfolio_id uuid references public.portfolios(id) on delete cascade,
  quote_id uuid references public.quotes(id) on delete cascade,
  account_id uuid references public.accounts(id) on delete set null,
  user_id uuid,
  who text,
  created_at timestamptz not null default now()
);
create index if not exists customer_activity_pf on public.customer_activity (portfolio_id, created_at desc);
create index if not exists customer_activity_q on public.customer_activity (quote_id, created_at desc);
create index if not exists customer_activity_user on public.customer_activity (user_id, kind, created_at desc);
alter table public.customer_activity enable row level security;
drop policy if exists customer_activity_read on public.customer_activity;
create policy customer_activity_read on public.customer_activity for select to authenticated using (public.is_staff());
revoke all on public.customer_activity from anon;

alter table public.quotes add column if not exists last_viewed_at timestamptz;
alter table public.quotes add column if not exists view_count int not null default 0;

-- called by the customer portal
create or replace function public.portal_event(p_kind text, p_portfolio uuid default null) returns void
language plpgsql security definer set search_path = public as $$
declare who text; pname text;
begin
  if auth.uid() is null or public.is_staff() then return; end if;   -- staff previews aren't customer activity
  select name into who from profiles where id = auth.uid() and role = 'customer' and active;
  if who is null then return; end if;
  if p_kind = 'portal_open' then
    if exists (select 1 from customer_activity where user_id = auth.uid() and kind = 'portal_open' and created_at > now() - interval '30 minutes') then return; end if;
    insert into customer_activity (kind, user_id, who) values ('portal_open', auth.uid(), who);
  elsif p_kind = 'portfolio_quote_view' then
    if p_portfolio is null or not public.is_portfolio_customer(p_portfolio) then return; end if;
    if exists (select 1 from customer_activity where user_id = auth.uid() and kind = 'portfolio_quote_view' and portfolio_id = p_portfolio
               and created_at > now() - interval '30 minutes') then return; end if;
    insert into customer_activity (kind, portfolio_id, user_id, who) values ('portfolio_quote_view', p_portfolio, auth.uid(), who);
    -- the bell, at most once a day for each portfolio
    if not exists (select 1 from notifications where kind = 'portfolio_quote_viewed' and portfolio_id = p_portfolio and created_at > now() - interval '1 day') then
      select name into pname from portfolios where id = p_portfolio;
      insert into notifications (kind, title, body, portfolio_id) values ('portfolio_quote_viewed', who || ' is looking at the quote', pname, p_portfolio);
    end if;
  end if;
end $$;
revoke execute on function public.portal_event(text, uuid) from public, anon;
grant execute on function public.portal_event(text, uuid) to authenticated;

-- staff: a portfolio's activity, including sign-ins by the customers linked to it
create or replace function public.portfolio_activity(pid uuid) returns setof public.customer_activity
language sql stable security definer set search_path = public as $$
  select a.* from customer_activity a
  where public.is_staff()
    and (a.portfolio_id = pid or (a.kind = 'portal_open' and a.user_id in (select user_id from portfolio_customers where portfolio_id = pid)))
  order by a.created_at desc limit 60
$$;
revoke execute on function public.portfolio_activity(uuid) from public, anon;
grant execute on function public.portfolio_activity(uuid) to authenticated;

-- an emailed quote link was opened (called by quote-public); a refresh within 30 minutes counts once
create or replace function public.log_quote_view(p_quote uuid) returns void
language plpgsql security definer set search_path = public as $$
begin
  perform pg_advisory_xact_lock(hashtext('quote_view:' || p_quote::text));
  if exists (select 1 from customer_activity where quote_id = p_quote and kind = 'quote_view' and created_at > now() - interval '30 minutes') then return; end if;
  insert into customer_activity (kind, quote_id, account_id, who) select 'quote_view', id, account_id, customer from quotes where id = p_quote;
  update quotes set last_viewed_at = now(), view_count = view_count + 1 where id = p_quote;
end $$;
revoke execute on function public.log_quote_view(uuid) from public, anon, authenticated;
