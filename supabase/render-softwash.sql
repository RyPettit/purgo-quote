-- Purgō: render soft wash. Measured jobs at £6.50/m² for the first 50 m², then £3.40/m² (width × height × how many, less openings);
-- standard properties at a set
-- price each, with the usual render area used to plan time and chemicals. The chemical cost per m² (swChem) is a cost, so staff
-- never see it. Change any figure in Admin → Prices and costs → Render soft wash. Safe to re-run: figures already saved are kept.

update public.settings set value = jsonb_build_object(
  'swRate', 6.5, 'swBand', 50, 'swRate2', 3.4, 'swSpeed', 25, 'swSetupTime', 0.75, 'swChem', 0.20,
  'swP_T2', 290, 'swP_T3', 395, 'swP_S2', 480, 'swP_S3', 650, 'swP_D2', 630, 'swP_D3', 870, 'swP_B', 410,
  'swA_T2', 45, 'swA_T3', 70, 'swA_S2', 95, 'swA_S3', 145, 'swA_D2', 140, 'swA_D3', 210, 'swA_B', 75) || value, updated_at = now()
where key = 'rates';

create or replace function public.price_book() returns jsonb
language plpgsql stable security definer set search_path = public as $function$
declare
  r jsonb; f jsonb; ch jsonb;
begin
  if not public.is_staff() then
    if exists (select 1 from profiles where id = auth.uid() and role = 'customer') then
      raise exception 'This is a customer login. Refresh the page to open your customer view.' using errcode = '42501';
    end if;
    raise exception 'Your account is not active. Ask Purgō to switch it on.' using errcode = '42501';
  end if;
  select value into r from settings where key = 'rates';
  r := coalesce(r, '{}'::jsonb);
  if public.is_admin() then
    select value || jsonb_build_object('status', (select value from settings where key = 'fuel_status')) into f from settings where key = 'fuel';
    select coalesce(jsonb_agg(jsonb_build_object('id', id, 'name', name, 'cost', cost, 'cover', cover, 'markup', markup, 'app', app_rate) order by sort, name), '[]'::jsonb)
      into ch from chemicals where active;
    return jsonb_build_object('role', 'admin', 'rates', r, 'chems', ch, 'fuel', f);
  end if;
  select coalesce(jsonb_agg(jsonb_build_object('id', id, 'name', name, 'cover', cover, 'sell', round(cost * (1 + markup / 100), 4), 'app', app_rate) order by sort, name), '[]'::jsonb)
    into ch from chemicals where active;
  return jsonb_build_object(
    'role', 'staff',
    'rates', (r - array['labourPaid','targetMargin','sandBag','sandMarkup','groutBag','groutMarkup','vanMpg','rigLph','waterCost','swChem'])
             || jsonb_build_object('sandBagSell', round(coalesce((r->>'sandBag')::numeric, 0) * (1 + coalesce((r->>'sandMarkup')::numeric, 0) / 100), 4),
                                   'groutBagSell', round(coalesce((r->>'groutBag')::numeric, 45) * (1 + coalesce((r->>'groutMarkup')::numeric, 20) / 100), 4)),
    'chems', ch);
end $function$;

-- Render soft wash is its own job service ('render'), not pressure washing: allowed on jobs, named on job reports and portfolio jobs.
alter table public.jobs drop constraint if exists jobs_service_check;
alter table public.jobs add constraint jobs_service_check check (service in ('windows','gutters','roof','pressure','render','other'));

CREATE OR REPLACE FUNCTION public.job_file_now(p_job uuid, p_by text)
 RETURNS uuid
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare jb jobs; rid uuid;
begin
  select * into jb from jobs where id = p_job;
  if jb.id is null then return null; end if;
  if not exists (select 1 from jsonb_each_text(coalesce(jb.report, '{}'::jsonb)) e where trim(e.value) <> '')
     and not exists (select 1 from visit_photos where job_id = p_job and report_id is null) then
    return null;
  end if;
  insert into job_reports (job_id, account_id, portfolio_site_id, done_on, service, report, shared, created_by_name)
  values (jb.id, jb.account_id, jb.portfolio_site_id,
    coalesce((select max(date) from visits where job_id = jb.id and status = 'done'), current_date),
    case jb.service when 'gutters' then 'Gutter clearance' when 'windows' then 'Window cleaning' when 'roof' then 'Roof cleaning' when 'pressure' then 'Pressure washing' when 'render' then 'Render soft wash' else 'Work' end
      || coalesce(' – ' || nullif(jb.title, ''), ''),
    coalesce(jb.report, '{}'::jsonb), jb.report_shared, p_by)
  returning id into rid;
  update visit_photos set report_id = rid where job_id = jb.id and report_id is null;
  update jobs set report = '{}'::jsonb, report_shared = false where id = jb.id;
  return rid;
end $function$;

CREATE OR REPLACE FUNCTION public.portfolio_job_refresh(p_job uuid, p_from_visit boolean DEFAULT true)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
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
    when 'windows' then 'Windows, frames and sills cleaned.' when 'roof' then 'Roof cleaned.' when 'pressure' then 'Hard surfaces pressure washed.' when 'render' then 'Render soft washed and rinsed down.' else 'Work carried out as quoted.' end;
  select * into nxt from visits where job_id = p_job and status = 'booked' order by date, start_time nulls last limit 1;
  select * into lst from visits where job_id = p_job and (status = 'done' or (status = 'skipped' and skip_reason ilike 'no access%'))
    order by date desc, coalesce(done_at, skipped_at) desc nulls last limit 1;

  if nxt.id is not null and (lst.id is null or nxt.date > lst.date) then
    -- the next visit is booked: a finished visit before it goes into the work history first
    -- (not when the next visit is an extra day on the same work: the job isn't finished yet)
    if j->>'status' in ('done','noaccess') and coalesce(j->>'done', '') <> '' and (j->>'done')::date < nxt.date and not coalesce(nxt.extra, false) then
      insert into portfolio_visits (portfolio_id, site_id, done_on, status, services, work, report, reason, photos, shared, created_by_name)
      values (s.portfolio_id, s.id, (j->>'done')::date, case when j->>'status' = 'noaccess' then 'noaccess' else 'done' end,
        case jb.service when 'gutters' then 'Gutter clearance' when 'windows' then 'Window cleaning' when 'roof' then 'Roof cleaning' when 'pressure' then 'Pressure washing' when 'render' then 'Render soft wash' else 'Work' end,
        case when j->>'status' = 'noaccess' then null else coalesce(nullif(j#>>'{report,work}', ''), work) end,
        case when (j->>'shareReport')::boolean and j->>'status' <> 'noaccess' then j->'report' end,
        case when j->>'status' = 'noaccess' then nullif(j->>'reason', '') end,
        coalesce(s.photos->'job', '[]'::jsonb), true, 'Auto (job ' || jb.job_no || ')');
      update portfolio_sites set photos = jsonb_set(coalesce(photos, '{}'::jsonb), '{job}', '[]'::jsonb) where id = s.id;
      j := blank;
    end if;
    nj := j || jsonb_build_object('status', 'booked', 'booked', nxt.date::text);
  elsif lst.id is not null and coalesce(j->>'done', '') <> lst.date::text and exists (select 1 from portfolio_visits pv where pv.site_id = s.id and pv.done_on = lst.date) then
    nj := j || '{"status":"","booked":""}'::jsonb;
  elsif lst.id is not null then
    nj := j || jsonb_build_object('status', case when lst.status = 'done' then 'done' else 'noaccess' end, 'done', lst.date::text);
    if lst.status = 'done' and coalesce(nj#>>'{report,work}', '') = '' then
      nj := nj || jsonb_build_object('report', coalesce(nj->'report', '{}'::jsonb) || jsonb_build_object('work', work));
    end if;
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
end $function$;

CREATE OR REPLACE FUNCTION public.portfolio_make_jobs(pid uuid, p_sites jsonb, p jsonb DEFAULT '{}'::jsonb)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare pf portfolios; x jsonb; s portfolio_sites; it jsonb; ratio numeric; price numeric; jid uuid; jno bigint; who text; made jsonb := '[]'::jsonb;
  svc text := coalesce(nullif(p->>'service', ''), 'gutters'); wk int := nullif(coalesce(p->>'weeks', ''), '')::int; mon boolean := coalesce((p->>'monthly')::boolean, false);
begin
  if not public.is_staff() then raise exception 'Not allowed' using errcode = '42501'; end if;
  select * into pf from portfolios where id = pid;
  if pf.id is null then raise exception 'Portfolio not found.'; end if;
  if pf.account_id is null then raise exception 'Link this portfolio to a customer account first (account page → Portfolios).'; end if;
  if svc not in ('windows','gutters','roof','pressure','render','other') then svc := 'other'; end if;
  if wk is not null and (wk < 1 or wk > 104) then raise exception 'How often must be between 1 and 104 weeks.'; end if;
  select name into who from profiles where id = auth.uid();
  for x in select * from jsonb_array_elements(coalesce(p_sites, '[]'::jsonb)) loop
    select * into s from portfolio_sites where id = (x->>'id')::uuid and portfolio_id = pid;
    if s.id is null or s.accepted_at is null then continue; end if;
    if exists (select 1 from jobs where portfolio_site_id = s.id and status <> 'ended') then continue; end if;
    select i into it from jsonb_array_elements(case when jsonb_typeof(pf.customer_quote->'items') = 'array' then pf.customer_quote->'items' else '[]'::jsonb end) i
      where i->>'id' = s.id::text limit 1;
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
end $function$;
