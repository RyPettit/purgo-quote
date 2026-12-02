-- Purgō: portfolio customers keep their property details up to date and ask for quotes for more work.
--   portfolio_sites.customer_info   what the customer tells us: site contact, phone, access, units, notes
--   portfolio_site_changes          every change a customer makes (old and new), for staff to check
--   portfolio_requests              "please quote for…" on a property: services, details, timing, status
-- Customers change things only through customer_update_site() and customer_request_quote(). Safe to re-run.

alter table public.portfolio_sites add column if not exists customer_info jsonb not null default '{}'::jsonb;

create table if not exists public.portfolio_site_changes (
  id uuid primary key default gen_random_uuid(),
  portfolio_id uuid not null references public.portfolios(id) on delete cascade,
  site_id uuid not null references public.portfolio_sites(id) on delete cascade,
  field text not null,
  old_value text,
  new_value text,
  by_name text,
  created_at timestamptz not null default now()
);
create index if not exists portfolio_site_changes_pf on public.portfolio_site_changes (portfolio_id, created_at desc);
alter table public.portfolio_site_changes enable row level security;
drop policy if exists portfolio_site_changes_read on public.portfolio_site_changes;
create policy portfolio_site_changes_read on public.portfolio_site_changes for select to authenticated using (public.is_staff());
revoke all on public.portfolio_site_changes from anon;

create table if not exists public.portfolio_requests (
  id uuid primary key default gen_random_uuid(),
  portfolio_id uuid not null references public.portfolios(id) on delete cascade,
  site_id uuid references public.portfolio_sites(id) on delete cascade,
  services text[] not null default '{}',
  details text,
  timing text,
  status text not null default 'open' check (status in ('open','quoted','closed')),
  requested_by uuid default auth.uid(),
  requested_by_name text,
  staff_note text,
  closed_by_name text,
  closed_at timestamptz,
  created_at timestamptz not null default now()
);
create index if not exists portfolio_requests_pf on public.portfolio_requests (portfolio_id, created_at desc);
alter table public.portfolio_requests enable row level security;
drop policy if exists portfolio_requests_read on public.portfolio_requests;
create policy portfolio_requests_read on public.portfolio_requests for select to authenticated using (public.is_staff());
drop policy if exists portfolio_requests_staff on public.portfolio_requests;
create policy portfolio_requests_staff on public.portfolio_requests for update to authenticated using (public.is_staff()) with check (public.is_staff());
revoke all on public.portfolio_requests from anon;
grant select, update on public.portfolio_requests to authenticated;

-- the customer edits a property: name, address, postcode and their own details
create or replace function public.customer_update_site(p_site uuid, p jsonb) returns jsonb
language plpgsql security definer set search_path = public as $$
declare s portfolio_sites; who text; k text; v text; o text; n int := 0; info jsonb; changed text[] := '{}';
  keys text[] := array['site_contact','site_phone','access','units','notes'];
  labels jsonb := '{"name":"Name","address":"Address","postcode":"Postcode","site_contact":"Site contact","site_phone":"Site contact phone","access":"Access","units":"Flats / units","notes":"Notes"}';
begin
  select * into s from portfolio_sites where id = p_site;
  if s.id is null or not (public.is_portfolio_customer(s.portfolio_id) or public.is_staff()) then
    raise exception 'This property is not available to your account.' using errcode = '42501';
  end if;
  select name into who from profiles where id = auth.uid();
  who := coalesce(who, 'Customer');
  -- name, address, postcode
  foreach k in array array['name','address','postcode'] loop
    if p ? k then
      v := left(trim(coalesce(p->>k, '')), case when k = 'postcode' then 10 else 200 end);
      if k = 'postcode' then v := upper(v); end if;
      o := case k when 'name' then s.name when 'address' then s.address else s.postcode end;
      if v is distinct from coalesce(o, '') and not (k = 'address' and v = '') then
        execute format('update portfolio_sites set %I = $1 where id = $2', k) using nullif(v, ''), p_site;
        insert into portfolio_site_changes (portfolio_id, site_id, field, old_value, new_value, by_name) values (s.portfolio_id, p_site, k, o, v, who);
        changed := changed || (labels->>k); n := n + 1;
      end if;
    end if;
  end loop;
  -- their own details
  info := coalesce(s.customer_info, '{}'::jsonb);
  foreach k in array keys loop
    if p ? k then
      v := left(trim(coalesce(p->>k, '')), case when k = 'notes' then 1000 else 200 end);
      o := coalesce(info->>k, '');
      if v is distinct from o then
        info := case when v = '' then info - k else info || jsonb_build_object(k, v) end;
        insert into portfolio_site_changes (portfolio_id, site_id, field, old_value, new_value, by_name) values (s.portfolio_id, p_site, k, nullif(o, ''), nullif(v, ''), who);
        changed := changed || (labels->>k); n := n + 1;
      end if;
    end if;
  end loop;
  if n > 0 then
    update portfolio_sites set customer_info = info || jsonb_build_object('updated_at', now(), 'updated_by', who) where id = p_site;
    if not public.is_staff() then
      insert into notifications (kind, title, body, portfolio_id)
      values ('portfolio_site_changed', who || ' updated ' || coalesce(nullif(s.name, ''), s.address, 'a property'),
        (select name from portfolios where id = s.portfolio_id) || ' · ' || array_to_string(changed, ', '), s.portfolio_id);
    end if;
  end if;
  return jsonb_build_object('changed', n);
end $$;
revoke execute on function public.customer_update_site(uuid, jsonb) from public, anon;
grant execute on function public.customer_update_site(uuid, jsonb) to authenticated;

-- the customer asks for a quote for more work on a property
create or replace function public.customer_request_quote(p_site uuid, p_services text[], p_details text default null, p_timing text default null) returns uuid
language plpgsql security definer set search_path = public as $$
declare s portfolio_sites; who text; rid uuid; svc text[];
begin
  select * into s from portfolio_sites where id = p_site;
  if s.id is null or not public.is_portfolio_customer(s.portfolio_id) then
    raise exception 'This property is not available to your account.' using errcode = '42501';
  end if;
  select array_agg(distinct left(trim(x), 60)) into svc from unnest(coalesce(p_services, '{}')) x where trim(x) <> '';
  if svc is null then raise exception 'Choose at least one service.'; end if;
  if array_length(svc, 1) > 12 then raise exception 'Too many services.'; end if;
  if (select count(*) from portfolio_requests where requested_by = auth.uid() and created_at > now() - interval '1 day') >= 30 then
    raise exception 'That''s a lot of requests today – please call us on 07930 877034.';
  end if;
  select name into who from profiles where id = auth.uid();
  insert into portfolio_requests (portfolio_id, site_id, services, details, timing, requested_by_name)
    values (s.portfolio_id, p_site, svc, nullif(left(trim(coalesce(p_details, '')), 2000), ''), nullif(left(trim(coalesce(p_timing, '')), 60), ''), coalesce(who, 'Customer'))
    returning id into rid;
  insert into notifications (kind, title, body, portfolio_id)
  values ('portfolio_quote_request', coalesce(who, 'The customer') || ' asked for a quote',
    coalesce(nullif(s.name, ''), s.address, 'Property') || ' · ' || array_to_string(svc, ', '), s.portfolio_id);
  return rid;
end $$;
revoke execute on function public.customer_request_quote(uuid, text[], text, text) from public, anon;
grant execute on function public.customer_request_quote(uuid, text[], text, text) to authenticated;

-- the customer's view: each property's details, and their quote requests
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
