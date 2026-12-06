-- Purgō: a portfolio is the customer's permanent list of properties. Each property is a record that quotes and jobs
-- are made from, by us or by the customer:
--   quotes.portfolio_site_id     a quote made for one property (the quote tool), listed on the property with its status
--   portfolio_requests.kind      'quote' (please price this) or 'book' (please book this work in)
--   customer_request_booking()   the customer asks for work to be booked on a property
--   customer_portfolio()         every property (not only the ones on the survey quote), each with its quotes and jobs
-- Prices live on quotes and jobs, not on the property. Safe to re-run.

alter table public.quotes add column if not exists portfolio_site_id uuid references public.portfolio_sites(id) on delete set null;
create index if not exists quotes_portfolio_site on public.quotes (portfolio_site_id) where portfolio_site_id is not null;

alter table public.portfolio_requests add column if not exists kind text not null default 'quote';
alter table public.portfolio_requests drop constraint if exists portfolio_requests_kind_check;
alter table public.portfolio_requests add constraint portfolio_requests_kind_check check (kind in ('quote','book'));

create or replace function public.customer_request_booking(p_site uuid, p_services text[], p_details text default null, p_timing text default null) returns uuid
language plpgsql security definer set search_path = public as $$
declare s portfolio_sites; who text; rid uuid; svc text[]; acc uuid;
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
  select account_id into acc from portfolios where id = s.portfolio_id;
  insert into portfolio_requests (portfolio_id, account_id, site_id, kind, services, details, timing, requested_by_name)
    values (s.portfolio_id, acc, p_site, 'book', svc, nullif(left(trim(coalesce(p_details, '')), 2000), ''), nullif(left(trim(coalesce(p_timing, '')), 60), ''), coalesce(who, 'Customer'))
    returning id into rid;
  if acc is not null then
    insert into account_comms (account_id, kind, direction, subject, body, created_by_name)
      values (acc, 'note', 'in', 'Work booking requested from the customer portal',
        array_to_string(svc, ', ') || ' at ' || coalesce(nullif(s.name, ''), s.address, 'a property')
        || coalesce(E'\n' || nullif(left(trim(coalesce(p_details, '')), 2000), ''), '') || coalesce(E'\nWhen: ' || nullif(p_timing, ''), ''), coalesce(who, 'Customer'));
  end if;
  insert into notifications (kind, title, body, portfolio_id)
  values ('portfolio_book_request', coalesce(who, 'The customer') || ' asked for work to be booked',
    coalesce(nullif(s.name, ''), s.address, 'Property') || ' · ' || array_to_string(svc, ', ') || coalesce(' · ' || nullif(p_timing, ''), ''), s.portfolio_id);
  return rid;
end $$;
revoke execute on function public.customer_request_booking(uuid, text[], text, text) from public, anon;
grant execute on function public.customer_request_booking(uuid, text[], text, text) to authenticated;

create or replace function public.customer_portfolio(pid uuid) returns jsonb
language plpgsql stable security definer set search_path = public as $$
declare r jsonb;
begin
  if not (public.is_portfolio_customer(pid) or public.is_staff()) then
    raise exception 'This portfolio is not available to your account.' using errcode = '42501';
  end if;
  select jsonb_build_object(
    'id', p.id, 'name', p.name, 'client', p.client, 'service', p.service, 'contact', p.contact, 'email', p.email, 'details', p.customer_details,
    'quote', p.customer_quote,
    'accepted', coalesce((select jsonb_agg(jsonb_build_object('id', s.id, 'at', s.accepted_at, 'by', s.accepted_by_name))
                          from portfolio_sites s where s.portfolio_id = p.id and s.accepted_at is not null), '[]'::jsonb),
    'requests', coalesce((select jsonb_agg(jsonb_build_object('id', q.id, 'site', q.site_id, 'kind', q.kind, 'services', q.services, 'details', q.details, 'timing', q.timing,
                            'status', q.status, 'at', q.created_at, 'by', q.requested_by_name, 'reply', q.staff_note) order by q.created_at desc)
                          from portfolio_requests q where q.portfolio_id = p.id), '[]'::jsonb),
    'files', coalesce((select jsonb_agg(jsonb_build_object('path', f->>'path', 'name', f->>'name', 'added', f->>'added'))
                       from jsonb_array_elements(public.jarr(p.files)) f where (f->>'share')::boolean), '[]'::jsonb),
    'sites', coalesce((select jsonb_agg(jsonb_build_object(
        'id', s.id, 'ref', s.ref, 'name', s.name, 'address', s.address, 'postcode', s.postcode, 'lat', s.lat, 'lng', s.lng,
        'accepted', s.accepted_at,
        -- part of the survey quote's scope (the rest of the portfolio is listed but wasn't asked to be quoted)
        'scope', coalesce((s.data->>'include')::boolean, true) and coalesce(s.data->>'status','') <> 'noquote' and coalesce(s.data->'job'->>'status','') <> 'na',
        -- quotes made for this property (the quote tool), as the customer was sent them
        'quotes', coalesce((select jsonb_agg(jsonb_build_object('id', q.id, 'no', q.quote_no, 'total', coalesce(case when q.status = 'accepted' then q.accepted_total end, q.total),
                    'status', q.status, 'shared', coalesce(q.shared_at, q.sent_at, q.created_at), 'accepted', q.accepted_at, 'token', q.share_token,
                    'valid', q.valid_until, 'requote', q.requote_at) order by coalesce(q.shared_at, q.sent_at, q.created_at) desc)
                  from quotes q where q.portfolio_site_id = s.id and q.share_token is not null and q.status in ('sent','accepted','declined')), '[]'::jsonb),
        -- jobs on this property, with the next booked visit and the last one done
        'jobs', coalesce((select jsonb_agg(jsonb_build_object('id', j.id, 'service', j.service, 'title', j.title, 'price', j.price, 'weeks', j.frequency_weeks,
                    'monthly', j.monthly, 'status', j.status, 'next_due', j.next_due,
                    'next', (select jsonb_build_object('date', v.date, 'time', v.start_time) from visits v
                             where v.job_id = j.id and v.status = 'booked' and v.date >= current_date order by v.date, v.start_time nulls last limit 1),
                    'last', (select max(v.date) from visits v where v.job_id = j.id and v.status = 'done')) order by j.created_at)
                  from jobs j where j.portfolio_site_id = s.id and j.status <> 'ended'), '[]'::jsonb),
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
      where s.portfolio_id = p.id), '[]'::jsonb)
  ) into r from portfolios p where p.id = pid;
  return r;
end $$;
