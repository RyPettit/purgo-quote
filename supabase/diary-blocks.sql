-- Purgō: time blocked off in someone's diary (holidays, days off, time off in a day, regular commitments).
--   all_day     a holiday or day off: start_date to end_date (one day if they're the same)
--   timed       start_time to end_time on start_date
--   repeat_weeks  1 = every week, 2 = every other week …, from start_date until repeat_until (or for good)
-- The planners and the day picker don't book work into blocked time, and each block is copied to the person's
-- Google Calendar (a repeating block as one repeating event). Run after jobs.sql. Safe to re-run.

create table if not exists public.diary_blocks (
  id uuid primary key default gen_random_uuid(),
  calendar_id uuid not null references public.staff_calendars(id) on delete cascade,
  kind text not null default 'off' check (kind in ('holiday','off','busy')),
  title text,
  all_day boolean not null default true,
  start_date date not null,
  end_date date not null,
  start_time time,
  end_time time,
  repeat_weeks int check (repeat_weeks is null or repeat_weeks between 1 and 52),
  repeat_until date,
  notes text,
  created_by_name text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  gcal_event_id text,
  gcal_calendar text,
  gcal_dirty boolean not null default true,
  gcal_error text,
  gcal_synced_at timestamptz,
  constraint diary_blocks_dates check (end_date >= start_date),
  constraint diary_blocks_times check (all_day or (start_time is not null and end_time is not null and end_time > start_time))
);
create index if not exists diary_blocks_cal_idx on public.diary_blocks (calendar_id, start_date);
create index if not exists diary_blocks_dirty_idx on public.diary_blocks (gcal_dirty) where gcal_dirty;

drop trigger if exists diary_blocks_touch on public.diary_blocks;
create trigger diary_blocks_touch before update on public.diary_blocks for each row execute function public.touch_updated_at();

-- a changed block needs copying to Google Calendar again
create or replace function public.diary_block_dirty() returns trigger language plpgsql set search_path = public as $$
begin
  if tg_op = 'INSERT' then new.gcal_dirty := true; return new; end if;
  if (new.calendar_id, new.kind, coalesce(new.title,''), new.all_day, new.start_date, new.end_date, new.start_time, new.end_time, new.repeat_weeks, new.repeat_until, coalesce(new.notes,''))
     is distinct from (old.calendar_id, old.kind, coalesce(old.title,''), old.all_day, old.start_date, old.end_date, old.start_time, old.end_time, old.repeat_weeks, old.repeat_until, coalesce(old.notes,''))
     and not (new.gcal_dirty is distinct from old.gcal_dirty) then
    new.gcal_dirty := true;
  end if;
  return new;
end $$;
drop trigger if exists diary_blocks_dirty on public.diary_blocks;
create trigger diary_blocks_dirty before insert or update on public.diary_blocks for each row execute function public.diary_block_dirty();

-- a deleted block's event is removed from Google Calendar on the next sync
drop trigger if exists diary_blocks_trash on public.diary_blocks;
create trigger diary_blocks_trash after delete on public.diary_blocks for each row execute function public.visit_trash_event();

alter table public.diary_blocks enable row level security;
drop policy if exists diary_blocks_read on public.diary_blocks;
create policy diary_blocks_read on public.diary_blocks for select to authenticated using (public.is_staff());
drop policy if exists diary_blocks_insert on public.diary_blocks;
create policy diary_blocks_insert on public.diary_blocks for insert to authenticated with check (public.is_staff());
drop policy if exists diary_blocks_update on public.diary_blocks;
create policy diary_blocks_update on public.diary_blocks for update to authenticated using (public.is_staff()) with check (public.is_staff());
drop policy if exists diary_blocks_delete on public.diary_blocks;
create policy diary_blocks_delete on public.diary_blocks for delete to authenticated using (public.is_staff());
