-- Purgō: solar panel cleaning. A quote section (per panel, minimum charge) and its own job service ('solar').
-- Starting figures: £8 a panel, £70 minimum, +£3 a panel for heavy soiling, +25% on three storeys; time: 15 min set-up and
-- pack-down, 4 min a panel (2.5 min single storey), heavy ×1.5, three storey ×1.25; about 4 L of pure water a panel.
-- Change them in Admin → Prices and costs → Solar panels. Run after render-softwash.sql. Safe to re-run.

update public.settings set value = jsonb_build_object('solarRate', 8, 'solarMin', 70, 'solarHeavy', 3, 'solar3Up', 25,
  'solarSetup', 0.25, 'solarMins', 4, 'solarMins1', 2.5, 'solarWater', 4) || value where key = 'rates';

alter table public.jobs drop constraint if exists jobs_service_check;
alter table public.jobs add constraint jobs_service_check check (service in ('windows','gutters','roof','pressure','render','solar','other'));

-- the service's name on job reports and portfolio work history, and the default "work done" wording
do $$ declare f text; d text; n int := 0; begin
  foreach f in array array['public.job_file_now(uuid,text)', 'public.portfolio_job_refresh(uuid,boolean)', 'public.portfolio_make_jobs(uuid,jsonb,jsonb)'] loop
    d := pg_get_functiondef(f::regprocedure);
    if position('''solar''' in d) > 0 then continue; end if;      -- already done
    d := replace(d, $x$when 'render' then 'Render soft wash' $x$, $x$when 'render' then 'Render soft wash' when 'solar' then 'Solar panel cleaning' $x$);
    d := replace(d, $x$when 'render' then 'Render soft washed and rinsed down.'$x$, $x$when 'render' then 'Render soft washed and rinsed down.' when 'solar' then 'Solar panels cleaned with pure water and a soft brush.'$x$);
    d := replace(d, $x$'pressure','render','other')$x$, $x$'pressure','render','solar','other')$x$);
    if position('''solar''' in d) = 0 then raise exception 'Could not add solar to %', f; end if;
    execute d; n := n + 1;
  end loop;
  raise notice 'solar added to % functions', n;
end $$;
