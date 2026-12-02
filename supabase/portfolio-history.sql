-- Purgō: work history for each portfolio property.
-- When a visit is finished, staff press "Start next visit": the visit (date, work, report, photos) is kept here
-- and the property's job is cleared for the next one. Staff can also add past or other work by hand.
-- Customers see the visits marked shared, with only the photos ticked "Show customer". Safe to re-run.

create table if not exists public.portfolio_visits (
  id uuid primary key default gen_random_uuid(),
  portfolio_id uuid not null references public.portfolios(id) on delete cascade,
  site_id uuid not null references public.portfolio_sites(id) on delete cascade,
  done_on date,
  status text not null default 'done' check (status in ('done','noaccess')),
  services text,                       -- e.g. "Gutter clearance", "Window cleaning"
  work text,                           -- what was done, as the customer sees it
  report jsonb,                        -- {work, condition, issues, recommend} when the report was shared
  reason text,                         -- why we couldn't get access
  photos jsonb not null default '[]'::jsonb,   -- [{path, caption, stage, share, added}]
  shared boolean not null default true,
  created_by_name text,
  created_at timestamptz not null default now()
);
create index if not exists portfolio_visits_site on public.portfolio_visits (site_id, done_on desc);
create index if not exists portfolio_visits_pf on public.portfolio_visits (portfolio_id, done_on desc);
alter table public.portfolio_visits enable row level security;
drop policy if exists portfolio_visits_staff on public.portfolio_visits;
create policy portfolio_visits_staff on public.portfolio_visits for all to authenticated using (public.is_staff()) with check (public.is_staff());
revoke all on public.portfolio_visits from anon;
grant select, insert, update, delete on public.portfolio_visits to authenticated;

-- customers may also open photos from past visits that were ticked "Show customer"
create or replace function public.customer_can_see_file(obj text) returns boolean
language plpgsql stable security definer set search_path = public as $$
declare pid uuid; sid text;
begin
  begin pid := split_part(obj, '/', 1)::uuid; exception when others then return false; end;
  if not public.is_portfolio_customer(pid) then return false; end if;
  sid := split_part(obj, '/', 2);
  if sid = '_portfolio' then
    return exists (select 1 from portfolios p, jsonb_array_elements(public.jarr(p.files)) f
                   where p.id = pid and f->>'path' = obj and (f->>'share')::boolean);
  end if;
  return exists (select 1 from portfolio_sites s
                 where s.portfolio_id = pid and s.id::text = sid
                   and (exists (select 1 from jsonb_array_elements(public.jarr(s.photos->'job')) ph where ph->>'path' = obj and (ph->>'share')::boolean)
                     or exists (select 1 from jsonb_array_elements(public.jarr(s.photos->'files')) f where f->>'path' = obj and (f->>'share')::boolean)))
      or exists (select 1 from portfolio_visits v, jsonb_array_elements(public.jarr(v.photos)) ph
                 where v.portfolio_id = pid and v.site_id::text = sid and v.shared and ph->>'path' = obj and (ph->>'share')::boolean);
end $$;

-- the customer's view now includes each property's work history
create or replace function public.customer_portfolio(pid uuid) returns jsonb
language plpgsql stable security definer set search_path = public as $$
declare r jsonb;
begin
  if not (public.is_portfolio_customer(pid) or public.is_staff()) then
    raise exception 'This portfolio is not available to your account.' using errcode = '42501';
  end if;
  select jsonb_build_object(
    'id', p.id, 'name', p.name, 'client', p.client, 'service', p.service,
    'quote', p.customer_quote,
    'accepted', coalesce((select jsonb_agg(jsonb_build_object('id', s.id, 'at', s.accepted_at, 'by', s.accepted_by_name))
                          from portfolio_sites s where s.portfolio_id = p.id and s.accepted_at is not null), '[]'::jsonb),
    'requests', coalesce((select jsonb_agg(jsonb_build_object('id', q.id, 'site', q.site_id, 'services', q.services, 'details', q.details, 'timing', q.timing,
                            'status', q.status, 'at', q.created_at, 'by', q.requested_by_name, 'reply', q.staff_note) order by q.created_at desc)
                          from portfolio_requests q where q.portfolio_id = p.id), '[]'::jsonb),
    'files', coalesce((select jsonb_agg(jsonb_build_object('path', f->>'path', 'name', f->>'name', 'added', f->>'added'))
                       from jsonb_array_elements(public.jarr(p.files)) f where (f->>'share')::boolean), '[]'::jsonb),
    'sites', coalesce((select jsonb_agg(jsonb_build_object(
        'id', s.id, 'ref', s.ref, 'name', s.name, 'address', s.address, 'postcode', s.postcode, 'lat', s.lat, 'lng', s.lng,
        'accepted', s.accepted_at,
        'is_group', exists (select 1 from portfolio_sites k where k.portfolio_id = s.portfolio_id and k.data->>'parentId' = s.id::text),
        'info', s.customer_info,
        'history', coalesce((select jsonb_agg(jsonb_build_object('id', v.id, 'done', v.done_on, 'status', v.status, 'services', v.services, 'work', v.work,
                         'report', v.report, 'reason', v.reason,
                         'photos', coalesce((select jsonb_agg(jsonb_build_object('path', ph->>'path', 'caption', ph->>'caption', 'stage', ph->>'stage'))
                                             from jsonb_array_elements(public.jarr(v.photos)) ph where (ph->>'share')::boolean), '[]'::jsonb)) order by v.done_on desc nulls last, v.created_at desc)
                       from portfolio_visits v where v.site_id = s.id and v.shared), '[]'::jsonb),
        'type', s.data->>'type', 'storeys', s.data->>'storeys', 'units', s.data->>'units',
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
