-- Purgō: activity log. Every change a signed-in person makes in the Portal (made / edited / deleted, by table),
-- emails and texts sent on their behalf, and the screens they open. Admin → Activity log reads it.
-- Changes made by the system (reminders, Sage, Stripe, cron) aren't logged: there is no person behind them.
-- Edits to the same record by the same person within 10 minutes are merged into one entry (autosave makes many).
-- Values are kept only for short fields, never for anything that looks like a token, secret, key or password.
-- Kept 13 months. Safe to re-run.

create table if not exists public.activity_log (
  id bigint generated always as identity primary key,
  at timestamptz not null default now(),
  first_at timestamptz not null default now(),
  actor_id uuid,
  actor_name text,
  actor_role text,
  action text not null,          -- insert | update | delete | view
  tbl text,                      -- table changed, or the screen for a view
  record_id text,
  account_id uuid,
  label text,                    -- what it was, in words: "PQ-1094 Victoria Slater"
  changes jsonb,                 -- {column: [old, new]} or {column: null} when the value isn't kept
  n int not null default 1       -- how many saves were merged into this entry
);
create index if not exists activity_log_at on public.activity_log (at desc);
create index if not exists activity_log_actor_at on public.activity_log (actor_id, at desc);
create index if not exists activity_log_merge on public.activity_log (actor_id, tbl, record_id, at desc) where action = 'update';
alter table public.activity_log enable row level security;
drop policy if exists activity_log_admin_read on public.activity_log;
create policy activity_log_admin_read on public.activity_log for select to authenticated using (public.is_admin());
revoke all on public.activity_log from anon;
revoke insert, update, delete on public.activity_log from authenticated;

-- a record in words, for the log
create or replace function public.activity_label(p_tbl text, r jsonb) returns text
language plpgsql stable security definer set search_path = public as $$
declare acc text; jb text;
begin
  if r ? 'account_id' and (r->>'account_id') is not null then select name into acc from accounts where id = (r->>'account_id')::uuid; end if;
  return case p_tbl
    when 'quotes' then concat_ws(' ', 'PQ-' || (r->>'quote_no'), nullif(r->>'customer', ''), case when (r->>'total') is not null then '£' || (r->>'total') end)
    when 'jobs' then concat_ws(' · ', 'JB-' || (r->>'job_no'), coalesce(nullif(r->>'title', ''), r->>'service'), nullif(r->>'line', ''), acc)
    when 'visits' then (select concat_ws(' · ', coalesce(nullif(j.title, ''), j.service), nullif(j.line, ''), to_char((r->>'date')::date, 'Dy DD Mon'), acc) from jobs j where j.id = (r->>'job_id')::uuid)
    when 'accounts' then concat_ws(' ', r->>'name', '(AC-' || (r->>'account_no') || ')')
    when 'invoices' then concat_ws(' ', 'INV-' || (r->>'invoice_no'), nullif(r->>'bill_name', ''), case when (r->>'total') is not null then '£' || (r->>'total') end)
    when 'payments' then concat_ws(' · ', '£' || (r->>'amount'), r->>'method', acc)
    when 'account_comms' then concat_ws(' · ', nullif(r->>'subject', ''), acc, nullif(r->>'to_addr', ''))
    when 'addresses' then concat_ws(', ', r->>'line', r->>'postcode', acc)
    when 'portfolio_sites' then concat_ws(', ', r->>'address', r->>'postcode')
    when 'visit_photos' then concat_ws(' · ', coalesce(nullif(r->>'caption', ''), r->>'name', r->>'kind'), acc)
    else coalesce(nullif(concat_ws(' · ', coalesce(r->>'name', r->>'title', r->>'subject', r->>'label', r->>'key', r->>'address'), acc), ''), r->>'id')
  end;
exception when others then return coalesce(r->>'name', r->>'id');
end $$;
revoke execute on function public.activity_label(text, jsonb) from public, anon, authenticated;

create or replace function public.activity_capture() returns trigger
language plpgsql security definer set search_path = public as $$
declare o jsonb; nw jsonb; r jsonb; uid uuid := auth.uid(); nm text; rl text; ch jsonb := '{}'; k text; rid text; acc uuid; prev activity_log; merged jsonb; skip text[] := array['updated_at','created_at','sage_dirty','sage_synced_at','search','fts'];
begin
  if pg_trigger_depth() > 1 then return null; end if;                 -- knock-on changes from other triggers aren't separate actions
  o := case when TG_OP <> 'INSERT' then to_jsonb(old) end;
  nw := case when TG_OP <> 'DELETE' then to_jsonb(new) end;
  r := coalesce(nw, o);
  if uid is null and TG_OP = 'INSERT' and (r->>'created_by') is not null then uid := (r->>'created_by')::uuid; end if;   -- sent by a function for a person
  if uid is null then return null; end if;
  select name, role into nm, rl from profiles where id = uid;
  if TG_OP = 'UPDATE' then
    for k in select jsonb_object_keys(nw) loop
      if k = any(skip) or (o->k) is not distinct from (nw->k) then continue; end if;
      ch := ch || jsonb_build_object(k, case
        when k ~* '(token|secret|password|key|refresh|hash)' then null
        when jsonb_typeof(nw->k) in ('object', 'array') or length(coalesce(o->>k, '')) > 80 or length(coalesce(nw->>k, '')) > 80 then null
        else jsonb_build_array(o->k, nw->k) end);
    end loop;
    if ch = '{}'::jsonb then return null; end if;                        -- nothing really changed
  end if;
  rid := coalesce(r->>'id', r->>'key', r->>'job_id', r->>'quote_id');
  acc := case when r ? 'account_id' then (r->>'account_id')::uuid when TG_TABLE_NAME = 'accounts' then (r->>'id')::uuid end;
  if TG_OP = 'UPDATE' then
    select * into prev from activity_log where actor_id = uid and tbl = TG_TABLE_NAME and record_id = rid and action = 'update' and at > now() - interval '10 minutes' order by at desc limit 1;
    if prev.id is not null then
      -- keep the first "old" value of each field and the latest "new" one
      merged := coalesce(prev.changes, '{}'::jsonb);
      for k in select jsonb_object_keys(ch) loop
        if jsonb_typeof(merged->k) = 'array' and jsonb_typeof(ch->k) = 'array' then merged := merged || jsonb_build_object(k, jsonb_build_array(merged->k->0, ch->k->1));
        else merged := merged || jsonb_build_object(k, ch->k); end if;
      end loop;
      update activity_log set at = now(), n = n + 1, label = activity_label(TG_TABLE_NAME, r), changes = merged
      where id = prev.id;
      return null;
    end if;
  end if;
  insert into activity_log (actor_id, actor_name, actor_role, action, tbl, record_id, account_id, label, changes)
  values (uid, coalesce(nm, 'Unknown'), coalesce(rl, 'customer'), lower(TG_OP), TG_TABLE_NAME, rid, acc, activity_label(TG_TABLE_NAME, r),
    case when TG_OP = 'UPDATE' then ch
         else (select jsonb_object_agg(key, value) from jsonb_each(r) where key in ('kind','direction','status','method','amount','date','price','total','service') and jsonb_typeof(value) in ('string','number')) end);
  return null;
exception when others then
  raise warning 'activity log: %', sqlerrm;   -- logging must never stop the change itself
  return null;
end $$;
revoke execute on function public.activity_capture() from public, anon, authenticated;

do $$ declare t text; begin
  foreach t in array array['quotes','jobs','visits','accounts','account_contacts','addresses','account_comms','invoices','invoice_lines','payments',
    'portfolios','portfolio_sites','portfolio_visits','portfolio_requests','visit_photos','job_reports','diary_blocks','rounds','round_dates',
    'staff_calendars','intro_letters','letter_signers','letter_industries','marketing_sends','marketing_settings','message_templates',
    'business_profile','invoice_settings','chemicals','settings','profiles','website_enquiries','website_link','mail_connection','accounting_connection'] loop
    if to_regclass('public.' || t) is not null then
      execute format('drop trigger if exists %I on public.%I', t || '_activity', t);
      execute format('create trigger %I after insert or update or delete on public.%I for each row execute function public.activity_capture()', t || '_activity', t);
    end if;
  end loop;
end $$;

-- screens opened (called by the Portal; the same screen isn't logged again within 2 minutes)
create or replace function public.log_view(p_screen text, p_detail text default null, p_record text default null) returns void
language plpgsql security definer set search_path = public as $$
declare uid uuid := auth.uid(); nm text; rl text;
begin
  if uid is null then return; end if;
  select name, role into nm, rl from profiles where id = uid;
  if rl is null or rl not in ('admin', 'staff') then return; end if;
  if exists (select 1 from activity_log where actor_id = uid and action = 'view' and tbl = left(p_screen, 60) and record_id is not distinct from left(p_record, 80) and at > now() - interval '2 minutes') then return; end if;
  insert into activity_log (actor_id, actor_name, actor_role, action, tbl, record_id, label)
  values (uid, nm, rl, 'view', left(p_screen, 60), left(p_record, 80), left(p_detail, 200));
end $$;
revoke execute on function public.log_view(text, text, text) from public, anon;
grant execute on function public.log_view(text, text, text) to authenticated;

-- keep 13 months
do $$ begin
  if exists (select 1 from pg_extension where extname = 'pg_cron') then
    perform cron.unschedule(jobid) from cron.job where jobname = 'purgo-activity-trim';
    perform cron.schedule('purgo-activity-trim', '17 3 * * *', $c$delete from public.activity_log where at < now() - interval '13 months'$c$);
  end if;
end $$;
