-- Purgō: the customer portal belongs to the customer account, not to a portfolio.
-- Logins are given to an account (account_customers) and see everything on it: their sites, regular work,
-- visits booked and done, quotes, invoices, and any portfolios. Managed from the account page (Customer portal tab).
-- Older per-portfolio logins (portfolio_customers) are copied across and keep working. Safe to re-run.

create table if not exists public.account_customers (
  account_id uuid not null references public.accounts(id) on delete cascade,
  user_id uuid not null references public.profiles(id) on delete cascade,
  added_by_name text,
  created_at timestamptz not null default now(),
  primary key (account_id, user_id)
);
create index if not exists account_customers_user on public.account_customers (user_id);
alter table public.account_customers enable row level security;
drop policy if exists account_customers_read on public.account_customers;
create policy account_customers_read on public.account_customers for select to authenticated using (public.is_staff());
revoke all on public.account_customers from anon;

-- everyone who could see a portfolio can now see its account
insert into public.account_customers (account_id, user_id, added_by_name, created_at)
select p.account_id, pc.user_id, pc.added_by_name, pc.created_at
from public.portfolio_customers pc join public.portfolios p on p.id = pc.portfolio_id
where p.account_id is not null
on conflict do nothing;

create or replace function public.is_account_customer(acc uuid) returns boolean
language sql stable security definer set search_path = public as $$
  select exists (select 1 from account_customers ac join profiles p on p.id = ac.user_id
                 where ac.account_id = acc and ac.user_id = auth.uid() and p.active and p.role = 'customer')
$$;

-- a portfolio is visible to the logins on its account (and any older per-portfolio logins)
create or replace function public.is_portfolio_customer(pid uuid) returns boolean
language sql stable security definer set search_path = public as $$
  select exists (select 1 from profiles me where me.id = auth.uid() and me.active and me.role = 'customer')
     and (exists (select 1 from portfolio_customers pc where pc.portfolio_id = pid and pc.user_id = auth.uid())
       or exists (select 1 from portfolios p join account_customers ac on ac.account_id = p.account_id where p.id = pid and ac.user_id = auth.uid()))
$$;

-- quote requests can be for a site on the account, not only a portfolio property
alter table public.portfolio_requests alter column portfolio_id drop not null;
alter table public.portfolio_requests add column if not exists account_id uuid references public.accounts(id) on delete cascade;
alter table public.portfolio_requests add column if not exists address_id uuid references public.addresses(id) on delete set null;
alter table public.portfolio_requests add column if not exists address text;
update public.portfolio_requests r set account_id = p.account_id from public.portfolios p where p.id = r.portfolio_id and r.account_id is null;
create index if not exists portfolio_requests_acc on public.portfolio_requests (account_id, created_at desc);

-- the accounts this login can see
create or replace function public.customer_accounts() returns jsonb
language sql stable security definer set search_path = public as $$
  select coalesce(jsonb_agg(jsonb_build_object('id', a.id, 'name', a.name) order by a.name), '[]'::jsonb)
  from accounts a where public.is_account_customer(a.id)
$$;
revoke execute on function public.customer_accounts() from public, anon;
grant execute on function public.customer_accounts() to authenticated;

-- everything a customer sees on their account
create or replace function public.customer_account(acc uuid) returns jsonb
language plpgsql stable security definer set search_path = public as $$
declare r jsonb; a accounts;
begin
  if not (public.is_account_customer(acc) or public.is_staff()) then
    raise exception 'This account is not available to your login.' using errcode = '42501';
  end if;
  select * into a from accounts where id = acc;
  select jsonb_build_object(
    'id', a.id, 'name', a.name, 'kind', a.kind, 'email', a.email, 'phone', a.phone,
    'contact', (select c.name from account_contacts c where c.account_id = a.id and c.is_primary order by c.created_at limit 1),
    'billing_address', nullif(concat_ws(', ', nullif(a.billing_line, ''), nullif(a.billing_postcode, '')), ''),
    'accounts_email', a.accounts_email, 'po_note', a.po_note,
    'terms', case when a.kind = 'com' then coalesce(a.payment_terms_days, (select terms_days from invoice_settings where id = 1), 14) else 0 end,
    'portfolios', coalesce((select jsonb_agg(jsonb_build_object('id', p.id, 'name', p.name,
        'total', (select count(*) from portfolio_sites s where s.portfolio_id = p.id and coalesce((s.data->>'include')::boolean, true)
                    and coalesce(s.data->>'status','') <> 'noquote' and coalesce(s.data->'job'->>'status','') <> 'na'
                    and not exists (select 1 from portfolio_sites k where k.portfolio_id = p.id and k.data->>'parentId' = s.id::text)),
        'done', (select count(*) from portfolio_sites s where s.portfolio_id = p.id and s.data->'job'->>'status' = 'done'),
        'to_accept', (select count(*) from jsonb_array_elements(case when jsonb_typeof(p.customer_quote->'items') = 'array' then p.customer_quote->'items' else '[]'::jsonb end) i
                      where not exists (select 1 from portfolio_sites s where s.id::text = i->>'id' and s.accepted_at is not null))
      ) order by p.name) from portfolios p where p.account_id = a.id), '[]'::jsonb),
    'sites', coalesce((select jsonb_agg(jsonb_build_object('id', d.id, 'line', d.line, 'postcode', d.postcode) order by d.line) from addresses d where d.account_id = a.id), '[]'::jsonb),
    'jobs', coalesce((select jsonb_agg(jsonb_build_object('id', j.id, 'site', j.address_id, 'line', j.line, 'postcode', j.postcode, 'service', j.service, 'title', j.title,
        'price', j.price, 'weeks', j.frequency_weeks, 'monthly', j.monthly, 'next_due', j.next_due, 'status', j.status) order by j.line, j.service)
      from jobs j where j.account_id = a.id and j.status <> 'ended'), '[]'::jsonb),
    'visits', coalesce((select jsonb_agg(v order by v->>'date' desc) from (
        select jsonb_build_object('id', v.id, 'date', v.date, 'time', v.start_time, 'status', v.status, 'job', v.job_id, 'site', j.address_id,
               'service', j.service, 'title', j.title, 'line', j.line, 'postcode', j.postcode) v
        from visits v join jobs j on j.id = v.job_id
        where v.account_id = a.id and v.status in ('booked','done','skipped')
          and v.date between current_date - 730 and current_date + 180
        order by v.date desc limit 400) x(v)), '[]'::jsonb),
    'quotes', coalesce((select jsonb_agg(jsonb_build_object('id', q.id, 'no', q.quote_no, 'ref', q.ref, 'address', q.address, 'postcode', q.postcode,
        'total', coalesce(case when q.status = 'accepted' then q.accepted_total end, q.total), 'status', q.status, 'shared', coalesce(q.shared_at, q.sent_at, q.created_at),
        'accepted', q.accepted_at, 'token', q.share_token) order by coalesce(q.shared_at, q.sent_at, q.created_at) desc)
      from quotes q where q.account_id = a.id and q.share_token is not null and q.status in ('sent','accepted','declined')), '[]'::jsonb),
    'invoices', coalesce((select jsonb_agg(jsonb_build_object('id', i.id, 'no', i.invoice_no, 'date', i.issue_date, 'due', i.due_date, 'total', i.total, 'paid', i.paid,
        'status', i.status, 'token', i.share_token) order by i.issue_date desc, i.invoice_no desc)
      from invoices i where i.account_id = a.id and i.status not in ('draft','void')), '[]'::jsonb),
    'requests', coalesce((select jsonb_agg(jsonb_build_object('id', q.id, 'site', q.address_id, 'address', q.address, 'services', q.services, 'details', q.details,
        'timing', q.timing, 'status', q.status, 'at', q.created_at, 'by', q.requested_by_name, 'reply', q.staff_note) order by q.created_at desc)
      from portfolio_requests q where q.account_id = a.id and q.portfolio_id is null), '[]'::jsonb)
  ) into r;
  return r;
end $$;
revoke execute on function public.customer_account(uuid) from public, anon;
grant execute on function public.customer_account(uuid) to authenticated;

-- who can sign in to this account
create or replace function public.customer_account_team(acc uuid) returns jsonb
language sql stable security definer set search_path = public as $$
  select case when public.is_account_customer(acc) or public.is_staff() then
    coalesce((select jsonb_agg(jsonb_build_object('id', p.id, 'name', p.name, 'email', p.email, 'me', p.id = auth.uid(), 'added', ac.created_at, 'added_by', ac.added_by_name) order by ac.created_at)
              from account_customers ac join profiles p on p.id = ac.user_id where ac.account_id = acc and p.active), '[]'::jsonb)
  else '[]'::jsonb end
$$;
revoke execute on function public.customer_account_team(uuid) from public, anon;
grant execute on function public.customer_account_team(uuid) to authenticated;

-- the customer updates their business and contact details (the account; portfolios follow automatically)
create or replace function public.customer_update_account(acc uuid, p jsonb) returns jsonb
language plpgsql security definer set search_path = public as $$
declare a accounts; who text; v text; n int := 0; changed text[] := '{}'; b record; prim text;
  n_name text; n_email text; n_phone text; n_line text; n_pc text; n_ae text; n_po text;
begin
  select * into a from accounts where id = acc;
  if a.id is null or not (public.is_account_customer(acc) or public.is_staff()) then
    raise exception 'This account is not available to your login.' using errcode = '42501';
  end if;
  select name into who from profiles where id = auth.uid();
  who := coalesce(who, 'Customer');
  n_name := a.name; n_email := a.email; n_phone := a.phone; n_line := a.billing_line; n_pc := a.billing_postcode; n_ae := a.accounts_email; n_po := a.po_note;
  if p ? 'name' then v := left(trim(coalesce(p->>'name', '')), 200); if v <> '' and v is distinct from a.name then n_name := v; changed := changed || 'Company name'::text; end if; end if;
  if p ? 'email' then v := lower(left(trim(coalesce(p->>'email', '')), 200));
    if v <> '' and v !~ '^[^\s@]+@[^\s@]+\.[^\s@]+$' then raise exception 'That email address doesn''t look right.'; end if;
    if nullif(v, '') is distinct from a.email then n_email := nullif(v, ''); changed := changed || 'Email'::text; end if; end if;
  if p ? 'phone' then v := left(trim(coalesce(p->>'phone', '')), 40); if nullif(v, '') is distinct from a.phone then n_phone := nullif(v, ''); changed := changed || 'Phone'::text; end if; end if;
  if p ? 'billing_address' then
    select * into b from public.split_billing(left(coalesce(p->>'billing_address', ''), 400));
    if (b.line, b.pc) is distinct from (a.billing_line, a.billing_postcode) then n_line := b.line; n_pc := b.pc; changed := changed || 'Billing address'::text; end if; end if;
  if p ? 'accounts_email' then v := lower(left(trim(coalesce(p->>'accounts_email', '')), 200));
    if v <> '' and v !~ '^[^\s@]+@[^\s@]+\.[^\s@]+$' then raise exception 'The accounts email doesn''t look right.'; end if;
    if nullif(v, '') is distinct from a.accounts_email then n_ae := nullif(v, ''); changed := changed || 'Accounts email'::text; end if; end if;
  if p ? 'po_note' then v := left(trim(coalesce(p->>'po_note', '')), 200); if nullif(v, '') is distinct from a.po_note then n_po := nullif(v, ''); changed := changed || 'Purchase order / reference'::text; end if; end if;
  if array_length(changed, 1) > 0 then
    update accounts set name = n_name, email = n_email, phone = n_phone, billing_line = n_line, billing_postcode = n_pc, accounts_email = n_ae, po_note = n_po where id = acc;
  end if;
  if p ? 'contact' then
    v := left(trim(coalesce(p->>'contact', '')), 120);
    select name into prim from account_contacts where account_id = acc and is_primary limit 1;
    if v <> '' and v is distinct from prim then perform public.account_set_primary(acc, v); changed := changed || 'Main contact'::text; end if;
  end if;
  if p ? 'my_name' and not public.is_staff() then
    v := left(trim(coalesce(p->>'my_name', '')), 80);
    if v <> '' and v is distinct from who then update profiles set name = v where id = auth.uid(); changed := changed || 'Their own name'::text; who := v; end if;
  end if;
  n := coalesce(array_length(changed, 1), 0);
  if n > 0 and not public.is_staff() then
    insert into account_comms (account_id, kind, direction, subject, body, created_by_name)
      values (acc, 'note', 'in', 'Details updated in the customer portal', who || ' changed: ' || array_to_string(changed, ', '), who);
    insert into notifications (kind, title, body, account_id)
      values ('portal_details_changed', who || ' updated their details', a.name || ' · ' || array_to_string(changed, ', '), acc);
  end if;
  return jsonb_build_object('changed', n);
end $$;
revoke execute on function public.customer_update_account(uuid, jsonb) from public, anon;
grant execute on function public.customer_update_account(uuid, jsonb) to authenticated;

-- the customer asks for a quote: at one of their sites, or somewhere new
create or replace function public.customer_request_work(acc uuid, p_site uuid, p_address text, p_services text[], p_details text default null, p_timing text default null) returns uuid
language plpgsql security definer set search_path = public as $$
declare who text; rid uuid; svc text[]; addr text; aname text;
begin
  if not public.is_account_customer(acc) then raise exception 'This account is not available to your login.' using errcode = '42501'; end if;
  if p_site is not null then
    select concat_ws(', ', nullif(line, ''), nullif(postcode, '')) into addr from addresses where id = p_site and account_id = acc;
    if addr is null then raise exception 'That site isn''t on your account.'; end if;
  else
    addr := nullif(left(trim(coalesce(p_address, '')), 300), '');
    if addr is null then raise exception 'Tell us the address.'; end if;
  end if;
  select array_agg(distinct left(trim(x), 60)) into svc from unnest(coalesce(p_services, '{}')) x where trim(x) <> '';
  if svc is null then raise exception 'Choose at least one service.'; end if;
  if array_length(svc, 1) > 12 then raise exception 'Too many services.'; end if;
  if (select count(*) from portfolio_requests where requested_by = auth.uid() and created_at > now() - interval '1 day') >= 30 then
    raise exception 'That''s a lot of requests today – please call us on 07930 877034.';
  end if;
  select name into who from profiles where id = auth.uid();
  select name into aname from accounts where id = acc;
  insert into portfolio_requests (account_id, address_id, address, services, details, timing, requested_by_name)
    values (acc, p_site, addr, svc, nullif(left(trim(coalesce(p_details, '')), 2000), ''), nullif(left(trim(coalesce(p_timing, '')), 60), ''), coalesce(who, 'Customer'))
    returning id into rid;
  insert into account_comms (account_id, kind, direction, subject, body, created_by_name)
    values (acc, 'note', 'in', 'Quote request from the customer portal', array_to_string(svc, ', ') || ' at ' || addr
      || coalesce(E'\n' || nullif(left(trim(coalesce(p_details, '')), 2000), ''), '') || coalesce(E'\nWhen: ' || nullif(p_timing, ''), ''), coalesce(who, 'Customer'));
  insert into notifications (kind, title, body, account_id)
    values ('portal_quote_request', coalesce(who, 'The customer') || ' asked for a quote', aname || ' · ' || addr || ' · ' || array_to_string(svc, ', '), acc);
  return rid;
end $$;
revoke execute on function public.customer_request_work(uuid, uuid, text, text[], text, text) from public, anon;
grant execute on function public.customer_request_work(uuid, uuid, text, text[], text, text) to authenticated;

-- staff: an account's portal activity (sign-ins by its logins, portfolio quote views, quote links opened)
create or replace function public.account_portal_activity(acc uuid) returns setof public.customer_activity
language sql stable security definer set search_path = public as $$
  select a.* from customer_activity a
  where public.is_staff()
    and (a.account_id = acc
      or a.portfolio_id in (select id from portfolios where account_id = acc)
      or (a.kind = 'portal_open' and a.user_id in (select user_id from account_customers where account_id = acc)))
  order by a.created_at desc limit 60
$$;
revoke execute on function public.account_portal_activity(uuid) from public, anon;
grant execute on function public.account_portal_activity(uuid) to authenticated;

-- a portfolio's activity includes sign-ins by its account's logins
create or replace function public.portfolio_activity(pid uuid) returns setof public.customer_activity
language sql stable security definer set search_path = public as $$
  select a.* from customer_activity a
  where public.is_staff()
    and (a.portfolio_id = pid or (a.kind = 'portal_open' and (a.user_id in (select user_id from portfolio_customers where portfolio_id = pid)
      or a.user_id in (select ac.user_id from account_customers ac join portfolios p on p.account_id = ac.account_id where p.id = pid))))
  order by a.created_at desc limit 60
$$;
revoke execute on function public.portfolio_activity(uuid) from public, anon;
grant execute on function public.portfolio_activity(uuid) to authenticated;

-- the welcome email speaks for every kind of commercial customer, not just portfolios (only if it hasn't been edited)
update public.message_templates set body = E'Hi {first_name},\n\n{invited_by} has invited you to the {company} customer portal with {business_name}.\n\n{login_text}\n\nWhat you can do in the portal\n• See all of {company}''s sites and properties in one place\n• Check what''s booked and what''s been done, visit by visit\n• View the photos and reports from each visit\n• Read and accept our quotes, and ask us to quote for more work\n• See your invoices and pay online\n• Keep contact and billing details up to date, and give colleagues access\n\nAbout {business_name}\nWe''re exterior cleaning specialists serving Hull and East Yorkshire: gutter cleaning, roof cleaning, window cleaning and pressure washing for homes and businesses. You can find out more at {business_website}.\n\nIf you have any questions, call us on {business_phone} or just reply to this email.\n\n{sign_off}'
where key = 'portal_welcome' and updated_by_name is null;
