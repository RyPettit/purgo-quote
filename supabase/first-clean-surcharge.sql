-- Purgō: First Clean Surcharge on regular window cleans (4, 8 or 12 weekly).
-- The job keeps its per-clean price; jobs.first_surcharge is added to the first clean only.
-- visits.surcharge is the part of visits.price that is the surcharge, so totals, Today and invoices stay right.
-- The first booked clean carries it until a clean is done; if that clean is skipped or moved, it moves to the next one.
-- Invoices show it as its own line. Safe to re-run.

alter table public.jobs add column if not exists first_surcharge numeric not null default 0 check (first_surcharge >= 0);
alter table public.visits add column if not exists surcharge numeric not null default 0 check (surcharge >= 0);

create or replace function public.job_first_surcharge(p_job uuid) returns void
language plpgsql security definer set search_path = public as $$
declare fs numeric; target uuid;
begin
  select coalesce(first_surcharge, 0) into fs from jobs where id = p_job;
  if fs is null then return; end if;
  -- the first clean has happened once any visit of the job is done (the done one keeps what it was charged)
  if fs > 0 and not exists (select 1 from visits where job_id = p_job and status = 'done') then
    select id into target from visits where job_id = p_job and status = 'booked'
      order by date, start_time nulls last, created_at limit 1;
  end if;
  update visits v set price = round(coalesce(v.price, j.price, 0) - v.surcharge + (case when v.id = target then fs else 0 end), 2),
    surcharge = case when v.id = target then fs else 0 end
  from jobs j
  where v.job_id = p_job and j.id = v.job_id and v.status <> 'done' and v.surcharge is distinct from (case when v.id = target then fs else 0 end);
end $$;
revoke execute on function public.job_first_surcharge(uuid) from public, anon, authenticated;

create or replace function public.visit_first_surcharge() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  if pg_trigger_depth() > 1 then return null; end if;   -- our own updates don't re-run this
  if tg_op = 'DELETE' then perform job_first_surcharge(old.job_id); return null; end if;
  perform job_first_surcharge(new.job_id);
  if tg_op = 'UPDATE' and old.job_id is distinct from new.job_id then perform job_first_surcharge(old.job_id); end if;
  return null;
end $$;
revoke execute on function public.visit_first_surcharge() from public, anon, authenticated;
drop trigger if exists visits_first_surcharge on public.visits;
create trigger visits_first_surcharge after insert or delete or update of status, date, start_time, job_id on public.visits
  for each row execute function public.visit_first_surcharge();

create or replace function public.job_first_surcharge_changed() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  perform job_first_surcharge(new.id);
  return null;
end $$;
revoke execute on function public.job_first_surcharge_changed() from public, anon, authenticated;
drop trigger if exists jobs_first_surcharge on public.jobs;
create trigger jobs_first_surcharge after update of first_surcharge on public.jobs
  for each row when (old.first_surcharge is distinct from new.first_surcharge) execute function public.job_first_surcharge_changed();

-- invoices: the surcharge is its own line under the clean it belongs to
create or replace function public.invoice_from_visits(p_visits uuid[], p_send boolean default false) returns uuid
language plpgsql security definer set search_path = public as $$
declare acc uuid; n int; inv uuid; s invoice_settings; a accounts; who text;
begin
  if auth.uid() is not null and not public.is_staff() then raise exception 'Not allowed' using errcode = '42501'; end if;
  select count(distinct account_id), min(account_id::text)::uuid into n, acc from visits where id = any(p_visits);
  if n = 0 then raise exception 'Those visits weren''t found.'; end if;
  if n > 1 then raise exception 'Those visits are for different customers.'; end if;
  if exists (select 1 from invoice_lines l join invoices i on i.id = l.invoice_id where l.visit_id = any(p_visits) and i.status <> 'void') then
    raise exception 'Some of that work is already on an invoice.';
  end if;
  if exists (select 1 from visits where id = any(p_visits) and status <> 'done') then raise exception 'Only done visits can be invoiced.'; end if;
  select * into s from invoice_settings where id = 1;
  select * into a from accounts where id = acc;
  select name into who from profiles where id = auth.uid();
  insert into invoices (account_id, bill_name, bill_address, email, created_by_name)
    values (acc, a.name, nullif(concat_ws(', ', a.billing_line, a.billing_postcode), ''), a.email, coalesce(who, 'Auto'))
    returning id into inv;
  insert into invoice_lines (invoice_id, sort, description, qty, unit_price, vat_rate, visit_id, job_id, service_date)
  select inv, row_number() over (order by x.date, x.job_no, x.k), x.description, 1, x.unit_price, case when s.vat_registered then s.vat_rate else 0 end, x.vid, x.jid, x.date
  from (
    select v.date, j.job_no, 0 as k, v.id as vid, j.id as jid,
      concat_ws(' – ', coalesce(nullif(j.title,''), initcap(j.service)), nullif(concat_ws(', ', j.line, j.postcode), '')) || ' (' || to_char(v.date, 'FMDD Mon YYYY') || ')' as description,
      coalesce(v.price, j.price, 0) - coalesce(v.surcharge, 0) as unit_price
    from visits v join jobs j on j.id = v.job_id where v.id = any(p_visits)
    union all
    select v.date, j.job_no, 1, v.id, j.id, 'First Clean Surcharge (' || to_char(v.date, 'FMDD Mon YYYY') || ')', v.surcharge
    from visits v join jobs j on j.id = v.job_id where v.id = any(p_visits) and coalesce(v.surcharge, 0) > 0
  ) x;
  perform invoice_refresh(inv);
  -- emailed on the next scheduled run, if there's an address to send it to
  if p_send and a.email is not null then
    update invoices set status = 'sent', send_requested = true where id = inv;
    perform invoice_refresh(inv);
  end if;
  return inv;
end $$;
revoke execute on function public.invoice_from_visits(uuid[], boolean) from public, anon;
grant execute on function public.invoice_from_visits(uuid[], boolean) to authenticated;
