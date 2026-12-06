-- Purgō: the customer report and photos live with the job, not the property.
--   jobs.report / report_shared   the job's report (work carried out, condition, defects, recommendations); added to over
--                                 as many visits as the job takes
--   visit_photos                  the job's photos and documents: taken on Today against a visit, or added on the job.
--                                 share = the customer sees it
--   job_reports                   finished reports, filed from the job (Job report → File to work history); the job then
--                                 starts a fresh report for its next visit
--   customer_communications()     everything we've emailed the customer, plus portfolio quote letters, for their portal
-- Safe to re-run.

alter table public.jobs add column if not exists report jsonb not null default '{}'::jsonb;
alter table public.jobs add column if not exists report_shared boolean not null default false;

create table if not exists public.job_reports (
  id uuid primary key default gen_random_uuid(),
  job_id uuid not null references public.jobs(id) on delete cascade,
  account_id uuid references public.accounts(id) on delete cascade,
  portfolio_site_id uuid references public.portfolio_sites(id) on delete set null,
  done_on date,
  service text,
  report jsonb not null default '{}'::jsonb,
  shared boolean not null default false,
  created_by_name text,
  created_at timestamptz not null default now()
);
create index if not exists job_reports_job on public.job_reports (job_id, created_at desc);
create index if not exists job_reports_site on public.job_reports (portfolio_site_id) where portfolio_site_id is not null;
alter table public.job_reports enable row level security;
drop policy if exists job_reports_staff on public.job_reports;
create policy job_reports_staff on public.job_reports for all to authenticated using (public.is_staff()) with check (public.is_staff());
revoke all on public.job_reports from anon;

alter table public.visit_photos alter column visit_id drop not null;
alter table public.visit_photos add column if not exists job_id uuid references public.jobs(id) on delete cascade;
alter table public.visit_photos add column if not exists share boolean not null default false;
alter table public.visit_photos add column if not exists caption text;
alter table public.visit_photos add column if not exists name text;
alter table public.visit_photos add column if not exists report_id uuid references public.job_reports(id) on delete set null;
alter table public.visit_photos drop constraint if exists visit_photos_kind_check;
alter table public.visit_photos add constraint visit_photos_kind_check check (kind in ('before','after','other','file'));
update public.visit_photos p set job_id = v.job_id from public.visits v where v.id = p.visit_id and p.job_id is null;
create index if not exists visit_photos_job on public.visit_photos (job_id, created_at) where job_id is not null;

-- a photo taken against a visit belongs to that visit's job
create or replace function public.visit_photo_job() returns trigger
language plpgsql set search_path = public as $$
begin
  if new.job_id is null and new.visit_id is not null then select job_id into new.job_id from visits where id = new.visit_id; end if;
  return new;
end $$;
drop trigger if exists visit_photo_job on public.visit_photos;
create trigger visit_photo_job before insert on public.visit_photos for each row execute function public.visit_photo_job();

-- documents (PDF reports, certificates) can be kept with a job as well as photos
update storage.buckets set allowed_mime_types = array['image/jpeg','image/png','image/webp','image/heic','application/pdf'] where id = 'visit-photos';

-- customers see the photos and documents shared from jobs on their portfolio properties
create or replace function public.customer_can_see_job_file(obj text) returns boolean
language sql stable security definer set search_path = public as $$
  select exists (
    select 1 from visit_photos ph join jobs j on j.id = ph.job_id join portfolio_sites s on s.id = j.portfolio_site_id
    where ph.path = obj and ph.share and public.is_portfolio_customer(s.portfolio_id)
      and (ph.report_id is null or exists (select 1 from job_reports r where r.id = ph.report_id and r.shared)))
$$;
revoke execute on function public.customer_can_see_job_file(text) from public, anon;
grant execute on function public.customer_can_see_job_file(text) to authenticated;
drop policy if exists visit_photos_customer_read on storage.objects;
create policy visit_photos_customer_read on storage.objects for select to authenticated using (bucket_id = 'visit-photos' and public.customer_can_see_job_file(name));

-- the job's work is finished: file its report (and photos) into the work history, and start a fresh report
create or replace function public.job_file_report(p_job uuid) returns uuid
language plpgsql security definer set search_path = public as $$
declare jb jobs; rid uuid; who text;
begin
  if not public.is_staff() then raise exception 'Not allowed' using errcode = '42501'; end if;
  select * into jb from jobs where id = p_job;
  if jb.id is null then raise exception 'Job not found.'; end if;
  if coalesce(jb.report, '{}'::jsonb) = '{}'::jsonb and not exists (select 1 from visit_photos where job_id = p_job and report_id is null) then
    raise exception 'There''s no report or photos to file yet.';
  end if;
  select name into who from profiles where id = auth.uid();
  insert into job_reports (job_id, account_id, portfolio_site_id, done_on, service, report, shared, created_by_name)
  values (jb.id, jb.account_id, jb.portfolio_site_id,
    coalesce((select max(date) from visits where job_id = jb.id and status = 'done'), current_date),
    case jb.service when 'gutters' then 'Gutter clearance' when 'windows' then 'Window cleaning' when 'roof' then 'Roof cleaning' when 'pressure' then 'Pressure washing' else 'Work' end
      || coalesce(' – ' || nullif(jb.title, ''), ''),
    coalesce(jb.report, '{}'::jsonb), jb.report_shared, coalesce(who, 'Portal'))
  returning id into rid;
  update visit_photos set report_id = rid where job_id = jb.id and report_id is null;
  update jobs set report = '{}'::jsonb, report_shared = false where id = jb.id;
  return rid;
end $$;
revoke execute on function public.job_file_report(uuid) from public, anon;
grant execute on function public.job_file_report(uuid) to authenticated;

-- the property's status still follows its job's visits; reports are no longer filed from the property
create or replace function public.portfolio_job_refresh(p_job uuid, p_from_visit boolean default true) returns void
language plpgsql security definer set search_path = public as $$
declare jb jobs; s portfolio_sites; j jsonb; nj jsonb; nxt visits; lst visits;
  blank jsonb := '{"status":"","booked":"","done":"","reason":""}';
begin
  select * into jb from jobs where id = p_job;
  if jb.id is null or jb.portfolio_site_id is null then return; end if;
  select * into s from portfolio_sites where id = jb.portfolio_site_id for update;
  if s.id is null then return; end if;
  j := coalesce(s.data->'job', blank);
  if j->>'status' = 'na' then return; end if;
  select * into nxt from visits where job_id = p_job and status = 'booked' order by date, start_time nulls last limit 1;
  select * into lst from visits where job_id = p_job and (status = 'done' or (status = 'skipped' and skip_reason ilike 'no access%'))
    order by date desc, coalesce(done_at, skipped_at) desc nulls last limit 1;
  if nxt.id is not null and (lst.id is null or nxt.date > lst.date) then
    nj := j || jsonb_build_object('status', 'booked', 'booked', nxt.date::text);
  elsif lst.id is not null then
    nj := j || jsonb_build_object('status', case when lst.status = 'done' then 'done' else 'noaccess' end, 'done', lst.date::text, 'booked', '');
    if lst.status <> 'done' and coalesce(nj->>'reason', '') = '' then nj := nj || '{"reason":"We couldn''t get access to the property."}'::jsonb; end if;
  elsif j->>'status' = 'booked' and p_from_visit then
    nj := j || '{"status":"","booked":""}'::jsonb;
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

-- the customer's communications: everything we've emailed them (and portfolio quote letters), newest first
create or replace function public.customer_communications(acc uuid) returns jsonb
language sql stable security definer set search_path = public as $$
  select case when not public.is_account_customer(acc) and not public.is_staff() then null else
    coalesce((select jsonb_agg(jsonb_build_object('id', c.id, 'at', coalesce(c.occurred_at, c.created_at), 'kind', c.kind, 'subject', c.subject,
        'to', c.to_addr, 'body', left(c.body, 4000), 'letter', (c.meta ? 'html')) order by coalesce(c.occurred_at, c.created_at) desc)
      from (select * from account_comms where account_id = acc and direction = 'out' and kind in ('email','quote','invoice')
            order by coalesce(occurred_at, created_at) desc limit 300) c), '[]'::jsonb) end
$$;
revoke execute on function public.customer_communications(uuid) from public, anon;
grant execute on function public.customer_communications(uuid) to authenticated;

-- one letter in full (a portfolio quote as it was shared)
create or replace function public.customer_letter(acc uuid, p_id uuid) returns jsonb
language plpgsql stable security definer set search_path = public as $$
declare c account_comms;
begin
  if not (public.is_account_customer(acc) or public.is_staff()) then raise exception 'Not available to your login.' using errcode = '42501'; end if;
  select * into c from account_comms where id = p_id and account_id = acc and direction = 'out';
  if c.id is null then raise exception 'Not found.'; end if;
  return jsonb_build_object('id', c.id, 'at', coalesce(c.occurred_at, c.created_at), 'subject', c.subject, 'body', c.body, 'html', c.meta->>'html');
end $$;
revoke execute on function public.customer_letter(uuid, uuid) from public, anon;
grant execute on function public.customer_letter(uuid, uuid) to authenticated;

-- quote letters already shared on portfolios go into their account's communications
insert into public.account_comms (account_id, kind, direction, subject, body, meta, occurred_at, created_by_name)
select p.account_id, 'quote', 'out',
  'Portfolio quote' || coalesce(' ' || nullif(p.customer_quote->>'ref', ''), '') || ' – ' || p.name,
  'Shared in your customer portal' || case when jsonb_typeof(p.customer_quote->'items') = 'array'
    then ': ' || jsonb_array_length(p.customer_quote->'items') || ' properties' else '' end
    || coalesce(', valid until ' || to_char((p.customer_quote->>'validUntil')::date, 'FMDD FMMonth YYYY'), '') || '.',
  jsonb_build_object('portfolio_id', p.id, 'html', p.customer_quote->>'html', 'ref', p.customer_quote->>'ref', 'published', p.customer_quote->>'publishedAt'),
  (p.customer_quote->>'publishedAt')::timestamptz, coalesce(p.customer_quote->>'publishedBy', 'Purgō')
from public.portfolios p
where p.account_id is not null and p.customer_quote ? 'html' and nullif(p.customer_quote->>'publishedAt', '') is not null
  and not exists (select 1 from public.account_comms c where c.account_id = p.account_id and c.meta->>'portfolio_id' = p.id::text
                  and c.meta->>'published' = p.customer_quote->>'publishedAt');

create or replace function public.customer_portfolio(pid uuid) returns jsonb
language plpgsql stable security definer set search_path = public as $$
declare r jsonb;
begin
  if not (public.is_portfolio_customer(pid) or public.is_staff()) then
    raise exception 'This portfolio is not available to your account.' using errcode = '42501';
  end if;
  select jsonb_build_object(
    'id', p.id, 'account_id', p.account_id, 'name', p.name, 'client', p.client, 'service', p.service, 'contact', p.contact, 'email', p.email, 'details', p.customer_details,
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
                    'last', (select max(v.date) from visits v where v.job_id = j.id and v.status = 'done'),
                    -- the job's customer report and the photos and documents chosen for the customer (supabase/job-reports.sql)
                    'report', case when j.report_shared then j.report end,
                    'photos', coalesce((select jsonb_agg(jsonb_build_object('path', ph.path, 'kind', ph.kind, 'caption', ph.caption, 'name', ph.name, 'bucket', 'visit-photos') order by ph.created_at)
                                        from visit_photos ph where ph.job_id = j.id and ph.report_id is null and ph.share), '[]'::jsonb)) order by j.created_at)
                  from jobs j where j.portfolio_site_id = s.id
                    and (j.status <> 'ended' or exists (select 1 from jsonb_each_text(j.report) e where trim(e.value) <> '')
                         or exists (select 1 from visit_photos ph where ph.job_id = j.id and ph.report_id is null and ph.share))), '[]'::jsonb),
        -- finished job reports, filed into the property's work history
        'reports', coalesce((select jsonb_agg(jsonb_build_object('id', r.id, 'done', r.done_on, 'service', r.service, 'report', r.report,
                    'photos', coalesce((select jsonb_agg(jsonb_build_object('path', ph.path, 'kind', ph.kind, 'caption', ph.caption, 'name', ph.name, 'bucket', 'visit-photos') order by ph.created_at)
                                        from visit_photos ph where ph.report_id = r.id and ph.share), '[]'::jsonb)) order by r.done_on desc nulls last, r.created_at desc)
                  from job_reports r where r.portfolio_site_id = s.id and r.shared), '[]'::jsonb),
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
