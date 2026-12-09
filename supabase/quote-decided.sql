-- Purgō: when a quote is accepted or declined, record when and (if done in the Portal) who by, so the Quotes page can
-- sort by it and show it. Online acceptances already set accepted_at / accepted_name (the customer's name).
-- Safe to re-run.

alter table public.quotes add column if not exists status_by_name text;   -- staff member who marked it accepted / declined

create or replace function public.quote_status_stamp() returns trigger
language plpgsql security definer set search_path = public as $$
declare who text;
begin
  if new.status is distinct from old.status and new.status in ('accepted', 'declined') then
    if auth.uid() is not null then select name into who from profiles where id = auth.uid(); end if;
    new.status_by_name := who;   -- null when the customer accepted online
    if new.status = 'accepted' and new.accepted_at is not distinct from old.accepted_at then new.accepted_at := now(); end if;
    if new.status = 'declined' then new.declined_at := now(); end if;
  end if;
  return new;
end $$;
revoke execute on function public.quote_status_stamp() from public, anon, authenticated;
drop trigger if exists quotes_status_stamp on public.quotes;
create trigger quotes_status_stamp before update of status on public.quotes for each row execute function public.quote_status_stamp();
