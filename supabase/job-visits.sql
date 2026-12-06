-- Purgō: a job can take more than one visit, and its report is filed into the work history automatically.
--   visits.extra        another visit for the same piece of work (e.g. a second day to finish). It doesn't start a new
--                       report: the job's report and photos stay open across all its visits.
--   Filing              when the job's NEXT visit is booked (an ordinary booking, not an extra one) after a visit has been
--                       done, the report and photos so far are filed into the work history and the job starts a fresh
--                       report. A one-off job keeps its report on the job (the customer sees finished jobs' reports).
-- Run after job-reports.sql. Safe to re-run.

alter table public.visits add column if not exists extra boolean not null default false;

-- file the job's current report (no permission check: used by the triggers below and by job_file_report)
create or replace function public.job_file_now(p_job uuid, p_by text) returns uuid
language plpgsql security definer set search_path = public as $$
declare jb jobs; rid uuid;
begin
  select * into jb from jobs where id = p_job;
  if jb.id is null then return null; end if;
  if not exists (select 1 from jsonb_each_text(coalesce(jb.report, '{}'::jsonb)) e where trim(e.value) <> '')
     and not exists (select 1 from visit_photos where job_id = p_job and report_id is null) then
    return null;                                     -- nothing written or photographed yet
  end if;
  insert into job_reports (job_id, account_id, portfolio_site_id, done_on, service, report, shared, created_by_name)
  values (jb.id, jb.account_id, jb.portfolio_site_id,
    coalesce((select max(date) from visits where job_id = jb.id and status = 'done'), current_date),
    case jb.service when 'gutters' then 'Gutter clearance' when 'windows' then 'Window cleaning' when 'roof' then 'Roof cleaning' when 'pressure' then 'Pressure washing' else 'Work' end
      || coalesce(' – ' || nullif(jb.title, ''), ''),
    coalesce(jb.report, '{}'::jsonb), jb.report_shared, p_by)
  returning id into rid;
  update visit_photos set report_id = rid where job_id = jb.id and report_id is null;
  update jobs set report = '{}'::jsonb, report_shared = false where id = jb.id;
  return rid;
end $$;
revoke execute on function public.job_file_now(uuid, text) from public, anon, authenticated;

-- staff can still file by hand
create or replace function public.job_file_report(p_job uuid) returns uuid
language plpgsql security definer set search_path = public as $$
declare rid uuid; who text;
begin
  if not public.is_staff() then raise exception 'Not allowed' using errcode = '42501'; end if;
  select name into who from profiles where id = auth.uid();
  rid := public.job_file_now(p_job, coalesce(who, 'Portal'));
  if rid is null then raise exception 'There''s no report or photos to file yet.'; end if;
  return rid;
end $$;
revoke execute on function public.job_file_report(uuid) from public, anon;
grant execute on function public.job_file_report(uuid) to authenticated;

-- booking the job's next visit (not an extra one) after a visit has been done files the report so far
create or replace function public.visits_auto_file() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  if new.job_id is not null and new.status = 'booked' and not new.extra
     and exists (select 1 from visits v where v.job_id = new.job_id and v.id <> new.id and v.status = 'done' and v.date <= new.date) then
    perform public.job_file_now(new.job_id, 'Auto – next visit booked');
  end if;
  return null;
end $$;
drop trigger if exists visits_auto_file on public.visits;
create trigger visits_auto_file after insert on public.visits for each row execute function public.visits_auto_file();

-- (a finished one-off job keeps its report on the job, where the customer still sees it; it isn't filed away)
drop trigger if exists jobs_auto_file on public.jobs;
drop function if exists public.jobs_auto_file();

-- done or skipped: the job's next clean is due one cycle on; a one-off job is finished once nothing else is booked.
-- An extra visit (more of the same work) doesn't move the next due date on.
create or replace function public.visit_roll_job() returns trigger language plpgsql set search_path = public as $$
declare j jobs; nxt date;
begin
  if new.status in ('done','skipped') and (tg_op = 'INSERT' or old.status is distinct from new.status) then
    select * into j from jobs where id = new.job_id;
    if j.monthly or j.frequency_weeks is not null then
      if not new.extra then
        nxt := case when j.monthly then (new.date + interval '1 month')::date else new.date + j.frequency_weeks * 7 end;
        if j.next_due is null or j.next_due < nxt then
          update jobs set next_due = nxt where id = j.id;
        end if;
      end if;
    elsif new.status = 'done' and not exists (select 1 from visits v where v.job_id = j.id and v.id <> new.id and v.status = 'booked') then
      update jobs set status = 'ended', next_due = null where id = j.id;
    end if;
    if new.status = 'done' then
      update accounts set status = 'active' where id = new.account_id and status = 'lead';
    end if;
  end if;
  return new;
end $$;
