-- Purgō: everything from a quote is carried onto the job made from it, so jobs can show the work in detail,
-- the materials and kit needed, and (for the admin) the estimated cost and profit.
--   quotes.worksheet   the job sheet saved with every quote (purgo.js worksheet()): the work line by line with how each
--                      price was worked out, what was measured, time and crew, materials and kit, method and job notes
--   jobs.quote_detail  that sheet on the job (just the parts of the quote this job covers)
--   job_costs          the estimated cost and profit per visit, from the quote's costs (admin only, like quote_costs)
-- Quotes saved before this have no worksheet: their jobs get the price lines, and the worksheet appears once the
-- quote is opened and saved again. Safe to re-run.

alter table public.quotes add column if not exists worksheet jsonb;
alter table public.jobs add column if not exists quote_detail jsonb;

create table if not exists public.job_costs (
  job_id uuid primary key references public.jobs(id) on delete cascade,
  quote_id uuid references public.quotes(id) on delete set null,
  share numeric not null default 1,          -- the part of the quote this job is (1 = all of it)
  cost_total numeric, profit numeric, margin numeric,
  costs jsonb,
  computed_at timestamptz not null default now()
);
alter table public.job_costs enable row level security;
drop policy if exists job_costs_admin on public.job_costs;
create policy job_costs_admin on public.job_costs for all to authenticated using (public.is_admin()) with check (public.is_admin());
revoke all on public.job_costs from anon;

-- a job made from a quote: take the quote's job sheet if the Portal didn't send one (e.g. made by a script)
create or replace function public.job_quote_detail() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  if new.quote_id is not null and new.quote_detail is null then
    select coalesce(q.worksheet, jsonb_build_object('legacy', true, 'groups', coalesce(q.lines, '[]'::jsonb)))
           || jsonb_build_object('quote_no', q.quote_no, 'quote_id', q.id)
      into new.quote_detail from quotes q where q.id = new.quote_id;
  end if;
  return new;
end $$;
drop trigger if exists jobs_quote_detail on public.jobs;
create trigger jobs_quote_detail before insert or update of quote_id on public.jobs for each row execute function public.job_quote_detail();

-- the job's estimated costs: the quote's, in proportion when the job is only part of the quote
create or replace function public.job_costs_from_quote(p_job uuid) returns void
language plpgsql security definer set search_path = public as $$
declare jb jobs; q quotes; qc quote_costs; sh numeric;
begin
  select * into jb from jobs where id = p_job;
  if jb.id is null or jb.quote_id is null then return; end if;
  select * into q from quotes where id = jb.quote_id;
  select * into qc from quote_costs where quote_id = jb.quote_id;
  if qc.quote_id is null then return; end if;
  sh := case when jb.quote_sections is null or coalesce(q.total, 0) <= 0 then 1
             else least(1, greatest(0, (coalesce(jb.price, 0) + coalesce(jb.first_surcharge, 0)) / q.total)) end;
  insert into job_costs (job_id, quote_id, share, cost_total, profit, margin, costs, computed_at)
  values (jb.id, jb.quote_id, round(sh, 4), round(qc.cost_total * sh, 2), round(qc.profit * sh, 2), qc.margin, qc.costs, now())
  on conflict (job_id) do update set quote_id = excluded.quote_id, share = excluded.share, cost_total = excluded.cost_total,
    profit = excluded.profit, margin = excluded.margin, costs = excluded.costs, computed_at = now();
end $$;
revoke execute on function public.job_costs_from_quote(uuid) from public, anon, authenticated;

create or replace function public.jobs_costs_sync() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  if new.quote_id is not null then perform public.job_costs_from_quote(new.id); end if;
  return null;
end $$;
drop trigger if exists jobs_costs_sync on public.jobs;
create trigger jobs_costs_sync after insert or update of quote_id, quote_sections on public.jobs for each row execute function public.jobs_costs_sync();

-- jobs already made from quotes
update public.jobs j set quote_detail = coalesce(q.worksheet, jsonb_build_object('legacy', true, 'groups', coalesce(q.lines, '[]'::jsonb)))
       || jsonb_build_object('quote_no', q.quote_no, 'quote_id', q.id)
from public.quotes q where q.id = j.quote_id and j.quote_detail is null;
do $$ declare r record; begin
  for r in select id from public.jobs where quote_id is not null and not exists (select 1 from public.job_costs c where c.job_id = jobs.id) loop
    perform public.job_costs_from_quote(r.id);
  end loop;
end $$;
