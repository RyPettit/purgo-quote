-- Purgō: accepted portfolio properties become ordinary jobs (Jobs, Today, the calendar and invoicing), one per property.
--   jobs.portfolio_site_id        the portfolio property a job was made for
--   portfolio_make_jobs()         makes the jobs for the accepted properties chosen, at the accepted price (less the
--                                 portfolio discount they accepted at), on the portfolio's customer account
--   portfolio_job_refresh()       keeps the property's job status in step with its job's visits: booked (with the date),
--                                 completed, or couldn't access. When the next visit is booked after a finished one,
--                                 the finished one is filed in the property's work history first.
-- While a property has a live job, its status and dates are set only from the job (the report and photos stay editable).
-- Safe to re-run.

-- (customer_account below also lists quote expiry: see quote-expiry.sql)
alter table public.quotes add column if not exists valid_until date;
alter table public.quotes add column if not exists requote_at timestamptz;
alter table public.jobs add column if not exists portfolio_site_id uuid references public.portfolio_sites(id) on delete set null;
create index if not exists jobs_portfolio_site on public.jobs (portfolio_site_id) where portfolio_site_id is not null;

-- make jobs for accepted properties. p_sites: [{id, minutes, notes}], p: {service, weeks, monthly}
create or replace function public.portfolio_make_jobs(pid uuid, p_sites jsonb, p jsonb default '{}'::jsonb) returns jsonb
language plpgsql security definer set search_path = public as $$
declare pf portfolios; x jsonb; s portfolio_sites; it jsonb; ratio numeric; price numeric; jid uuid; jno bigint; who text; made jsonb := '[]'::jsonb;
  svc text := coalesce(nullif(p->>'service', ''), 'gutters'); wk int := nullif(coalesce(p->>'weeks', ''), '')::int; mon boolean := coalesce((p->>'monthly')::boolean, false);
begin
  if not public.is_staff() then raise exception 'Not allowed' using errcode = '42501'; end if;
  select * into pf from portfolios where id = pid;
  if pf.id is null then raise exception 'Portfolio not found.'; end if;
  if pf.account_id is null then raise exception 'Link this portfolio to a customer account first (account page → Portfolios).'; end if;
  if svc not in ('windows','gutters','roof','pressure','other') then svc := 'other'; end if;
  if wk is not null and (wk < 1 or wk > 104) then raise exception 'How often must be between 1 and 104 weeks.'; end if;
  select name into who from profiles where id = auth.uid();
  for x in select * from jsonb_array_elements(coalesce(p_sites, '[]'::jsonb)) loop
    select * into s from portfolio_sites where id = (x->>'id')::uuid and portfolio_id = pid;
    if s.id is null or s.accepted_at is null then continue; end if;
    if exists (select 1 from jobs where portfolio_site_id = s.id and status <> 'ended') then continue; end if;   -- already a job
    select i into it from jsonb_array_elements(case when jsonb_typeof(pf.customer_quote->'items') = 'array' then pf.customer_quote->'items' else '[]'::jsonb end) i
      where i->>'id' = s.id::text limit 1;
    -- the portfolio discount they accepted at (e.g. 10% for 20+ properties)
    select case when a.sub > 0 then 1 - a.disc / a.sub else 1 end into ratio from portfolio_acceptances a
      where a.portfolio_id = pid and s.id::text = any(a.site_ids::text[]) order by a.created_at desc limit 1;
    price := round(coalesce((it->>'price')::numeric, 0) * coalesce(ratio, 1), 2);
    insert into jobs (account_id, line, postcode, service, title, price, frequency_weeks, monthly, next_due, duration_min, notes, created_by_name, portfolio_site_id)
    values (pf.account_id, coalesce(nullif(trim(s.address), ''), s.name), s.postcode, svc, s.name, price,
            case when mon then null else wk end, mon, current_date,
            greatest(15, least(1440, coalesce(nullif(x->>'minutes', '')::int, 60))),
            nullif(left(trim(coalesce(x->>'notes', '')), 2000), ''), coalesce(who, 'Portal'), s.id)
    returning id, job_no into jid, jno;
    made := made || jsonb_build_object('site', s.id, 'job', jid, 'job_no', jno, 'price', price);
  end loop;
  if jsonb_array_length(made) > 0 then
    insert into account_comms (account_id, kind, direction, subject, body, created_by_name)
    values (pf.account_id, 'note', 'out', 'Jobs made from ' || pf.name,
      jsonb_array_length(made) || ' accepted propert' || case when jsonb_array_length(made) = 1 then 'y' else 'ies' end || ' turned into jobs, ready to book.', coalesce(who, 'Portal'));
  end if;
  return jsonb_build_object('made', made);
end $$;
revoke execute on function public.portfolio_make_jobs(uuid, jsonb, jsonb) from public, anon;
grant execute on function public.portfolio_make_jobs(uuid, jsonb, jsonb) to authenticated;

-- the property's job status follows its job's visits
drop function if exists public.portfolio_job_refresh(uuid);
create or replace function public.portfolio_job_refresh(p_job uuid, p_from_visit boolean default true) returns void
language plpgsql security definer set search_path = public as $$
declare jb jobs; s portfolio_sites; j jsonb; nj jsonb; nxt visits; lst visits; work text;
  blank jsonb := '{"status":"","booked":"","done":"","reason":"","shareReport":false,"report":{"work":"","condition":"","issues":"","recommend":""}}';
begin
  select * into jb from jobs where id = p_job;
  if jb.id is null or jb.portfolio_site_id is null then return; end if;
  select * into s from portfolio_sites where id = jb.portfolio_site_id for update;
  if s.id is null then return; end if;
  j := coalesce(s.data->'job', blank);
  if j->>'status' = 'na' then return; end if;
  work := case jb.service
    when 'gutters' then 'All gutters cleared of moss, leaves and debris. Outlets and downpipes checked and flushed. Waste bagged and removed from site.'
    when 'windows' then 'Windows, frames and sills cleaned.' when 'roof' then 'Roof cleaned.' when 'pressure' then 'Hard surfaces pressure washed.' else 'Work carried out as quoted.' end;
  select * into nxt from visits where job_id = p_job and status = 'booked' order by date, start_time nulls last limit 1;
  select * into lst from visits where job_id = p_job and (status = 'done' or (status = 'skipped' and skip_reason ilike 'no access%'))
    order by date desc, coalesce(done_at, skipped_at) desc nulls last limit 1;

  if nxt.id is not null and (lst.id is null or nxt.date > lst.date) then
    -- the next visit is booked: a finished visit before it goes into the work history first
    -- (not when the next visit is an extra day on the same work: the job isn't finished yet)
    if j->>'status' in ('done','noaccess') and coalesce(j->>'done', '') <> '' and (j->>'done')::date < nxt.date and not coalesce(nxt.extra, false) then
      insert into portfolio_visits (portfolio_id, site_id, done_on, status, services, work, report, reason, photos, shared, created_by_name)
      values (s.portfolio_id, s.id, (j->>'done')::date, case when j->>'status' = 'noaccess' then 'noaccess' else 'done' end,
        case jb.service when 'gutters' then 'Gutter clearance' when 'windows' then 'Window cleaning' when 'roof' then 'Roof cleaning' when 'pressure' then 'Pressure washing' else 'Work' end,
        case when j->>'status' = 'noaccess' then null else coalesce(nullif(j#>>'{report,work}', ''), work) end,
        case when (j->>'shareReport')::boolean and j->>'status' <> 'noaccess' then j->'report' end,
        case when j->>'status' = 'noaccess' then nullif(j->>'reason', '') end,
        coalesce(s.photos->'job', '[]'::jsonb), true, 'Auto (job ' || jb.job_no || ')');
      update portfolio_sites set photos = jsonb_set(coalesce(photos, '{}'::jsonb), '{job}', '[]'::jsonb) where id = s.id;
      j := blank;
    end if;
    nj := j || jsonb_build_object('status', 'booked', 'booked', nxt.date::text);
  elsif lst.id is not null and coalesce(j->>'done', '') <> lst.date::text and exists (select 1 from portfolio_visits pv where pv.site_id = s.id and pv.done_on = lst.date) then
    -- that visit is already in the work history (the next one was booked, then cancelled): nothing booked now
    nj := j || '{"status":"","booked":""}'::jsonb;
  elsif lst.id is not null then
    nj := j || jsonb_build_object('status', case when lst.status = 'done' then 'done' else 'noaccess' end, 'done', lst.date::text);
    if lst.status = 'done' and coalesce(nj#>>'{report,work}', '') = '' then
      nj := nj || jsonb_build_object('report', coalesce(nj->'report', '{}'::jsonb) || jsonb_build_object('work', work));
    end if;
    if lst.status <> 'done' and coalesce(nj->>'reason', '') = '' then nj := nj || '{"reason":"We couldn''t get access to the property."}'::jsonb; end if;
  elsif j->>'status' = 'booked' and p_from_visit then
    nj := j || '{"status":"","booked":""}'::jsonb;     -- the booking was cancelled (a date typed in by hand before the job existed is kept)
  else
    return;
  end if;
  if nj is distinct from j then
    perform set_config('purgo.job_sync', '1', true);
    update portfolio_sites set data = jsonb_set(coalesce(data, '{}'::jsonb), '{job}', nj) where id = s.id;
    perform set_config('purgo.job_sync', '', true);
  end if;
end $$;
revoke execute on function public.portfolio_job_refresh(uuid, boolean) from public, anon, authenticated;

create or replace function public.visits_portfolio_sync() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  if tg_op <> 'INSERT' and old.job_id is not null then perform public.portfolio_job_refresh(old.job_id); end if;
  if tg_op <> 'DELETE' and new.job_id is not null and (tg_op = 'INSERT' or new.job_id is distinct from old.job_id) then perform public.portfolio_job_refresh(new.job_id); end if;
  return null;
end $$;
drop trigger if exists visits_portfolio_sync on public.visits;
create trigger visits_portfolio_sync after insert or delete or update of status, date, start_time, job_id, skip_reason on public.visits
  for each row execute function public.visits_portfolio_sync();

-- a job linked (or unlinked) later: bring the property up to date
create or replace function public.jobs_portfolio_sync() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  if new.portfolio_site_id is not null and (tg_op = 'INSERT' or new.portfolio_site_id is distinct from old.portfolio_site_id) then perform public.portfolio_job_refresh(new.id, false); end if;
  return null;
end $$;
drop trigger if exists jobs_portfolio_sync on public.jobs;
create trigger jobs_portfolio_sync after insert or update of portfolio_site_id on public.jobs
  for each row execute function public.jobs_portfolio_sync();

-- while a property has a live job, its job status and dates come only from the job (a portfolio page left open can't undo them)
create or replace function public.portfolio_site_job_guard() returns trigger
language plpgsql set search_path = public as $$
begin
  if coalesce(current_setting('purgo.job_sync', true), '') <> '1'
     and (new.data->'job') is distinct from (old.data->'job')
     and exists (select 1 from jobs where portfolio_site_id = new.id and status <> 'ended') then
    new.data := jsonb_set(new.data, '{job}', coalesce(new.data->'job', '{}'::jsonb) || jsonb_build_object(
      'status', coalesce(old.data#>'{job,status}', '""'::jsonb), 'booked', coalesce(old.data#>'{job,booked}', '""'::jsonb),
      'done', coalesce(old.data#>'{job,done}', '""'::jsonb)));
  end if;
  return new;
end $$;
drop trigger if exists portfolio_site_job_guard on public.portfolio_sites;
create trigger portfolio_site_job_guard before update of data on public.portfolio_sites
  for each row execute function public.portfolio_site_job_guard();

-- the customer's account home: jobs made for portfolio properties stay under the portfolio (their visits still show)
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
        'valid', public.portfolio_quote_expires(p.customer_quote, p.settings),
        'to_accept', (select count(*) from jsonb_array_elements(case when jsonb_typeof(p.customer_quote->'items') = 'array' then p.customer_quote->'items' else '[]'::jsonb end) i
                      where not exists (select 1 from portfolio_sites s where s.id::text = i->>'id' and s.accepted_at is not null))
      ) order by p.name) from portfolios p where p.account_id = a.id), '[]'::jsonb),
    'sites', coalesce((select jsonb_agg(jsonb_build_object('id', d.id, 'line', d.line, 'postcode', d.postcode) order by d.line) from addresses d where d.account_id = a.id), '[]'::jsonb),
    'jobs', coalesce((select jsonb_agg(jsonb_build_object('id', j.id, 'site', j.address_id, 'line', j.line, 'postcode', j.postcode, 'service', j.service, 'title', j.title,
        'price', j.price, 'weeks', j.frequency_weeks, 'monthly', j.monthly, 'next_due', j.next_due, 'status', j.status) order by j.line, j.service)
      from jobs j where j.account_id = a.id and j.status <> 'ended' and j.portfolio_site_id is null), '[]'::jsonb),
    'visits', coalesce((select jsonb_agg(v order by v->>'date' desc) from (
        select jsonb_build_object('id', v.id, 'date', v.date, 'time', v.start_time, 'status', v.status, 'job', v.job_id, 'site', j.address_id,
               'service', j.service, 'title', j.title, 'line', j.line, 'postcode', j.postcode, 'pf', j.portfolio_site_id is not null) v
        from visits v join jobs j on j.id = v.job_id
        where v.account_id = a.id and v.status in ('booked','done','skipped')
          and v.date between current_date - 730 and current_date + 180
        order by v.date desc limit 400) x(v)), '[]'::jsonb),
    'quotes', coalesce((select jsonb_agg(jsonb_build_object('id', q.id, 'no', q.quote_no, 'ref', q.ref, 'address', q.address, 'postcode', q.postcode,
        'total', coalesce(case when q.status = 'accepted' then q.accepted_total end, q.total), 'status', q.status, 'shared', coalesce(q.shared_at, q.sent_at, q.created_at),
        'accepted', q.accepted_at, 'token', q.share_token, 'valid', q.valid_until, 'requote', q.requote_at) order by coalesce(q.shared_at, q.sent_at, q.created_at) desc)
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

