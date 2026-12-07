-- Purgō: a job's discount can be for every visit (jobs.price is the discounted price, as before) or the first visit only
-- (jobs.discount_first_only: jobs.price is the full price and the first visit gets the discount, like the First Clean
-- Surcharge). visits.discount is the amount taken off that visit, so totals, Today and invoices stay right; invoices
-- show it as its own line. Discounts on a quote carry onto the job made from it (jobs.js). Run after
-- first-clean-surcharge.sql. Safe to re-run.

alter table public.jobs add column if not exists discount_first_only boolean not null default false;
alter table public.visits add column if not exists discount numeric not null default 0 check (discount >= 0);

-- the first booked visit (until one is done) carries the First Clean Surcharge and a first-visit-only discount
create or replace function public.job_first_surcharge(p_job uuid) returns void
language plpgsql security definer set search_path = public as $$
declare jb jobs; fs numeric; fd numeric := 0; base numeric; target uuid;
begin
  select * into jb from jobs where id = p_job;
  if jb.id is null then return; end if;
  fs := coalesce(jb.first_surcharge, 0);
  if jb.discount_first_only and coalesce(jb.discount_value, 0) > 0 then
    base := coalesce(jb.base_price, jb.price, 0);
    fd := round(case when jb.discount_type = 'pct' then base * least(jb.discount_value, 100) / 100 else least(jb.discount_value, base) end, 2);
  end if;
  if (fs > 0 or fd > 0) and not exists (select 1 from visits where job_id = p_job and status = 'done' and not coalesce(extra, false)) then
    select id into target from visits where job_id = p_job and status = 'booked' and not coalesce(extra, false)
      order by date, start_time nulls last, created_at limit 1;
  end if;
  update visits v set
    price = round(coalesce(v.price, jb.price, 0) - v.surcharge + v.discount + (case when v.id = target then fs - fd else 0 end), 2),
    surcharge = case when v.id = target then fs else 0 end,
    discount = case when v.id = target then fd else 0 end
  where v.job_id = p_job and v.status <> 'done'
    and (v.surcharge is distinct from (case when v.id = target then fs else 0 end) or v.discount is distinct from (case when v.id = target then fd else 0 end));
end $$;
revoke execute on function public.job_first_surcharge(uuid) from public, anon, authenticated;

-- a change to the job's price or discount: booked visits that were at the old price follow the new one (a visit
-- re-priced by hand is left alone), then the first visit's surcharge / discount is put back on
create or replace function public.job_price_changed() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  if old.price is distinct from new.price then
    update visits v set price = coalesce(new.price, 0) + v.surcharge - v.discount
    where v.job_id = new.id and v.status = 'booked' and not coalesce(v.extra, false)
      and coalesce(v.price, 0) - v.surcharge + v.discount = coalesce(old.price, 0);
  end if;
  perform job_first_surcharge(new.id);
  return null;
end $$;
revoke execute on function public.job_price_changed() from public, anon, authenticated;

drop trigger if exists jobs_first_surcharge on public.jobs;
create trigger jobs_first_surcharge after update of first_surcharge, discount_first_only, discount_type, discount_value, base_price, price on public.jobs
  for each row when (old.first_surcharge is distinct from new.first_surcharge or old.discount_first_only is distinct from new.discount_first_only
    or old.discount_type is distinct from new.discount_type or old.discount_value is distinct from new.discount_value
    or old.base_price is distinct from new.base_price or old.price is distinct from new.price)
  execute function public.job_price_changed();

-- invoices (supersedes portfolio-account-link.sql, which had dropped the surcharge line): the surcharge and a first-visit discount are their own lines under the clean they belong to
create or replace function public.invoice_from_visits(p_visits uuid[], p_send boolean default false) returns uuid
language plpgsql security definer set search_path = public as $$
declare acc uuid; n int; inv uuid; s invoice_settings; a accounts; who text; em text;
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
  em := coalesce(nullif(a.accounts_email, ''), a.email);
  select name into who from profiles where id = auth.uid();
  insert into invoices (account_id, bill_name, bill_address, email, created_by_name)
    values (acc, a.name, nullif(concat_ws(', ', a.billing_line, a.billing_postcode), ''), em, coalesce(who, 'Auto'))
    returning id into inv;
  insert into invoice_lines (invoice_id, sort, description, qty, unit_price, vat_rate, visit_id, job_id, service_date)
  select inv, row_number() over (order by x.date, x.job_no, x.k), x.description, 1, x.unit_price, case when s.vat_registered then s.vat_rate else 0 end, x.vid, x.jid, x.date
  from (
    select v.date, j.job_no, 0 as k, v.id as vid, j.id as jid,
      concat_ws(' – ', coalesce(nullif(j.title,''), initcap(j.service)), nullif(concat_ws(', ', j.line, j.postcode), '')) || ' (' || to_char(v.date, 'FMDD Mon YYYY') || ')' as description,
      coalesce(v.price, j.price, 0) - coalesce(v.surcharge, 0) + coalesce(v.discount, 0) as unit_price
    from visits v join jobs j on j.id = v.job_id where v.id = any(p_visits)
    union all
    select v.date, j.job_no, 1, v.id, j.id, 'First Clean Surcharge (' || to_char(v.date, 'FMDD Mon YYYY') || ')', v.surcharge
    from visits v join jobs j on j.id = v.job_id where v.id = any(p_visits) and coalesce(v.surcharge, 0) > 0
    union all
    select v.date, j.job_no, 2, v.id, j.id, coalesce(nullif(j.discount_note, ''), 'Discount') || ' (first visit)', -v.discount
    from visits v join jobs j on j.id = v.job_id where v.id = any(p_visits) and coalesce(v.discount, 0) > 0
  ) x;
  perform invoice_refresh(inv);
  if p_send and em is not null then
    update invoices set status = 'sent', send_requested = true where id = inv;
    perform invoice_refresh(inv);
  end if;
  return inv;
end $$;
revoke execute on function public.invoice_from_visits(uuid[], boolean) from public, anon;
grant execute on function public.invoice_from_visits(uuid[], boolean) to authenticated;
