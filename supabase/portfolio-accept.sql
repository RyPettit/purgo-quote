-- Purgō: customers accept a portfolio quote online, all of it or property by property.
-- The shared quote (portfolios.customer_quote) carries the priced properties (items). The customer ticks
-- properties in their portal and presses Accept; staff can record an acceptance for them (an email reply).
-- Prices come from the shared quote, never from the browser. The portfolio discount applies once the
-- properties accepted so far reach the quote's minimum. Safe to re-run.

alter table public.portfolio_sites add column if not exists accepted_at timestamptz;
alter table public.portfolio_sites add column if not exists accepted_by_name text;
alter table public.notifications add column if not exists portfolio_id uuid references public.portfolios(id) on delete cascade;

create table if not exists public.portfolio_acceptances (
  id uuid primary key default gen_random_uuid(),
  portfolio_id uuid not null references public.portfolios(id) on delete cascade,
  site_ids uuid[] not null,
  sub numeric not null default 0,
  disc numeric not null default 0,
  vat numeric not null default 0,
  total numeric not null default 0,
  accepted_by uuid default auth.uid(),
  accepted_by_name text,
  by_staff boolean not null default false,
  note text,
  created_at timestamptz not null default now()
);
create index if not exists portfolio_acceptances_pf on public.portfolio_acceptances (portfolio_id, created_at);
alter table public.portfolio_acceptances enable row level security;
drop policy if exists portfolio_acceptances_read on public.portfolio_acceptances;
create policy portfolio_acceptances_read on public.portfolio_acceptances for select to authenticated using (public.is_staff());
revoke all on public.portfolio_acceptances from anon;

create or replace function public.portfolio_accept(pid uuid, p_sites uuid[], p_note text default null) returns jsonb
language plpgsql security definer set search_path = public as $$
declare q jsonb; staff boolean := public.is_staff(); who text; picked uuid[]; n_before int; n_after int;
  s_sub numeric; s_disc numeric := 0; s_vat numeric; s_total numeric; dpct numeric; dmin int; vrate numeric; pname text;
begin
  if not (staff or public.is_portfolio_customer(pid)) then
    raise exception 'This portfolio is not available to your account.' using errcode = '42501';
  end if;
  select customer_quote, name into q, pname from portfolios where id = pid;
  if q is null or jsonb_typeof(q->'items') <> 'array' then raise exception 'There is no quote to accept yet.'; end if;
  -- only properties on the shared quote that aren't accepted yet
  select array_agg(s.id order by s.ref) into picked
  from portfolio_sites s
  where s.portfolio_id = pid and s.id = any(p_sites) and s.accepted_at is null
    and exists (select 1 from jsonb_array_elements(q->'items') i where i->>'id' = s.id::text);
  if picked is null then raise exception 'Those properties are already accepted, or aren''t on the quote.'; end if;
  select count(*) into n_before from portfolio_sites where portfolio_id = pid and accepted_at is not null;
  n_after := n_before + array_length(picked, 1);
  select coalesce(sum((i->>'price')::numeric), 0) into s_sub from jsonb_array_elements(q->'items') i where (i->>'id')::uuid = any(picked);
  dpct := coalesce((q->>'discPct')::numeric, 0); dmin := coalesce((q->>'discMin')::int, 0); vrate := coalesce((q->>'vatRate')::numeric, 0);
  if dpct > 0 and n_after >= greatest(dmin, 1) then s_disc := round(s_sub * dpct / 100, 2); end if;
  s_vat := round((s_sub - s_disc) * vrate / 100, 2);
  s_total := round(s_sub - s_disc + s_vat, 2);
  select name into who from profiles where id = auth.uid();
  update portfolio_sites set accepted_at = now(), accepted_by_name = coalesce(who, 'Customer') where id = any(picked);
  insert into portfolio_acceptances (portfolio_id, site_ids, sub, disc, vat, total, accepted_by_name, by_staff, note)
    values (pid, picked, s_sub, s_disc, s_vat, s_total, coalesce(who, 'Customer'), staff, nullif(trim(coalesce(p_note, '')), ''));
  update portfolios set status = 'accepted' where id = pid and status <> 'accepted';
  if not staff then
    insert into notifications (kind, title, body, portfolio_id)
    values ('portfolio_accepted', coalesce(who, 'The customer') || ' accepted ' || array_length(picked, 1) || ' propert' || case when array_length(picked, 1) = 1 then 'y' else 'ies' end,
      pname || ' · ' || to_char(s_total, 'FM£999,999,990.00') || case when vrate > 0 then ' inc VAT' else '' end
        || case when nullif(trim(coalesce(p_note, '')), '') is not null then ' · "' || left(trim(p_note), 120) || '"' else '' end, pid);
  end if;
  return jsonb_build_object('accepted', array_length(picked, 1), 'sub', s_sub, 'disc', s_disc, 'vat', s_vat, 'total', s_total);
end $$;
revoke execute on function public.portfolio_accept(uuid, uuid[], text) from public, anon;
grant execute on function public.portfolio_accept(uuid, uuid[], text) to authenticated;

-- the customer's view: each property also says whether it's accepted
create or replace function public.customer_portfolio(pid uuid) returns jsonb
language plpgsql stable security definer set search_path = public as $$
declare r jsonb;
begin
  if not (public.is_portfolio_customer(pid) or public.is_staff()) then
    raise exception 'This portfolio is not available to your account.' using errcode = '42501';
  end if;
  select jsonb_build_object(
    'id', p.id, 'name', p.name, 'client', p.client,
    'quote', p.customer_quote,
    'accepted', coalesce((select jsonb_agg(jsonb_build_object('id', s.id, 'at', s.accepted_at, 'by', s.accepted_by_name))
                          from portfolio_sites s where s.portfolio_id = p.id and s.accepted_at is not null), '[]'::jsonb),
    'files', coalesce((select jsonb_agg(jsonb_build_object('path', f->>'path', 'name', f->>'name', 'added', f->>'added'))
                       from jsonb_array_elements(public.jarr(p.files)) f where (f->>'share')::boolean), '[]'::jsonb),
    'sites', coalesce((select jsonb_agg(jsonb_build_object(
        'id', s.id, 'ref', s.ref, 'name', s.name, 'address', s.address, 'postcode', s.postcode, 'lat', s.lat, 'lng', s.lng,
        'accepted', s.accepted_at,
        'is_group', exists (select 1 from portfolio_sites k where k.portfolio_id = s.portfolio_id and k.data->>'parentId' = s.id::text),
        'job', jsonb_build_object('status', s.data->'job'->'status', 'booked', s.data->'job'->'booked',
                                  'done', s.data->'job'->'done', 'reason', s.data->'job'->'reason'),
        'report', case when (s.data->'job'->>'shareReport')::boolean then s.data->'job'->'report' end,
        'photos', coalesce((select jsonb_agg(jsonb_build_object('path', ph->>'path', 'caption', ph->>'caption', 'stage', ph->>'stage', 'added', ph->>'added'))
                            from jsonb_array_elements(public.jarr(s.photos->'job')) ph where (ph->>'share')::boolean), '[]'::jsonb),
        'files', coalesce((select jsonb_agg(jsonb_build_object('path', f->>'path', 'name', f->>'name', 'added', f->>'added'))
                           from jsonb_array_elements(public.jarr(s.photos->'files')) f where (f->>'share')::boolean), '[]'::jsonb)
      ) order by s.ref)
      from portfolio_sites s
      where s.portfolio_id = p.id
        and coalesce((s.data->>'include')::boolean, true) and coalesce(s.data->>'status','') <> 'noquote'
        and coalesce(s.data->'job'->>'status','') <> 'na'), '[]'::jsonb)
  ) into r from portfolios p where p.id = pid;
  return r;
end $$;
