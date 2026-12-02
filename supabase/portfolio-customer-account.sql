-- Purgō: portfolio customers keep their business and contact details up to date, and see their team.
--   portfolios.customer_details   phone, billing address, accounts email, PO / reference notes
--   customer_update_details()     company name, main contact, email + the above + their own name; every change logged, bell alert
--   customer_team()               who else at their firm can sign in to this portfolio
-- Adding and removing colleagues goes through the customer-accounts function (it creates the login).
-- Safe to re-run.

alter table public.portfolios add column if not exists customer_details jsonb not null default '{}'::jsonb;
-- changes to the business details aren't about one property
alter table public.portfolio_site_changes alter column site_id drop not null;

create or replace function public.customer_update_details(pid uuid, p jsonb) returns jsonb
language plpgsql security definer set search_path = public as $$
declare pf portfolios; who text; k text; v text; o text; n int := 0; det jsonb; changed text[] := '{}';
  keys text[] := array['phone','billing_address','accounts_email','po_note'];
  labels jsonb := '{"client":"Company name","contact":"Main contact","email":"Email","phone":"Phone","billing_address":"Billing address","accounts_email":"Accounts email","po_note":"Purchase order / reference","my_name":"Their own name"}';
begin
  select * into pf from portfolios where id = pid;
  if pf.id is null or not (public.is_portfolio_customer(pid) or public.is_staff()) then
    raise exception 'This portfolio is not available to your account.' using errcode = '42501';
  end if;
  select name into who from profiles where id = auth.uid();
  who := coalesce(who, 'Customer');
  foreach k in array array['client','contact','email'] loop
    if p ? k then
      v := left(trim(coalesce(p->>k, '')), 200);
      if k = 'email' then v := lower(v); if v <> '' and v !~ '^[^\s@]+@[^\s@]+\.[^\s@]+$' then raise exception 'That email address doesn''t look right.'; end if; end if;
      o := case k when 'client' then pf.client when 'contact' then pf.contact else pf.email end;
      if v is distinct from coalesce(o, '') and not (k = 'client' and v = '') then
        execute format('update portfolios set %I = $1 where id = $2', k) using nullif(v, ''), pid;
        insert into portfolio_site_changes (portfolio_id, site_id, field, old_value, new_value, by_name) values (pid, null, 'company.' || k, o, nullif(v, ''), who);
        changed := changed || (labels->>k); n := n + 1;
      end if;
    end if;
  end loop;
  det := coalesce(pf.customer_details, '{}'::jsonb);
  foreach k in array keys loop
    if p ? k then
      v := left(trim(coalesce(p->>k, '')), case when k = 'billing_address' then 400 else 200 end);
      if k = 'accounts_email' then v := lower(v); if v <> '' and v !~ '^[^\s@]+@[^\s@]+\.[^\s@]+$' then raise exception 'The accounts email doesn''t look right.'; end if; end if;
      o := coalesce(det->>k, '');
      if v is distinct from o then
        det := case when v = '' then det - k else det || jsonb_build_object(k, v) end;
        insert into portfolio_site_changes (portfolio_id, site_id, field, old_value, new_value, by_name) values (pid, null, 'company.' || k, nullif(o, ''), nullif(v, ''), who);
        changed := changed || (labels->>k); n := n + 1;
      end if;
    end if;
  end loop;
  if n > 0 then update portfolios set customer_details = det || jsonb_build_object('updated_at', now(), 'updated_by', who) where id = pid; end if;
  -- their own name, as it shows to Purgō
  if p ? 'my_name' and not public.is_staff() then
    v := left(trim(coalesce(p->>'my_name', '')), 80);
    if v <> '' and v is distinct from who then
      update profiles set name = v where id = auth.uid();
      insert into portfolio_site_changes (portfolio_id, site_id, field, old_value, new_value, by_name) values (pid, null, 'company.my_name', who, v, v);
      changed := changed || (labels->>'my_name'); n := n + 1; who := v;
    end if;
  end if;
  if n > 0 and not public.is_staff() then
    insert into notifications (kind, title, body, portfolio_id)
    values ('portfolio_site_changed', who || ' updated their business details', pf.name || ' · ' || array_to_string(changed, ', '), pid);
  end if;
  return jsonb_build_object('changed', n);
end $$;
revoke execute on function public.customer_update_details(uuid, jsonb) from public, anon;
grant execute on function public.customer_update_details(uuid, jsonb) to authenticated;

-- who can sign in to this portfolio (for the customer's Team list)
create or replace function public.customer_team(pid uuid) returns jsonb
language sql stable security definer set search_path = public as $$
  select case when public.is_portfolio_customer(pid) or public.is_staff() then
    coalesce((select jsonb_agg(jsonb_build_object('id', p.id, 'name', p.name, 'email', p.email, 'me', p.id = auth.uid(), 'added', pc.created_at, 'added_by', pc.added_by_name) order by pc.created_at)
              from portfolio_customers pc join profiles p on p.id = pc.user_id where pc.portfolio_id = pid and p.active), '[]'::jsonb)
  else '[]'::jsonb end
$$;
revoke execute on function public.customer_team(uuid) from public, anon;
grant execute on function public.customer_team(uuid) to authenticated;

-- the customer's view now includes the business details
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
