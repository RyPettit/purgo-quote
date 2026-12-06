-- Purgō: normal quotes expire 30 days after they're emailed (as the quote itself says).
-- valid_until is set each time the quote is emailed (share_quote with the customer's copy), so emailing it
-- again gives the customer a fresh 30 days. After that date the online quote can't be accepted; the customer
-- presses "Request an updated quote" instead (requote_at), which alerts the Portal. Safe to re-run.
-- Apply BEFORE portfolio-jobs.sql's customer_account (it reads these columns).

alter table public.quotes add column if not exists valid_until date;
alter table public.quotes add column if not exists requote_at timestamptz;
alter table public.quotes add column if not exists requote_note text;

-- quotes already sent: 30 days from when they were first sent (what the customer's page has been using)
update public.quotes set valid_until = (coalesce(sent_at, shared_at) at time zone 'Europe/London')::date + 30
where valid_until is null and share_token is not null and coalesce(sent_at, shared_at) is not null;

-- emailing the quote (with the customer's copy) starts a new 30 days and answers any "updated quote" request
create or replace function public.share_quote(p_quote uuid, p_html text) returns uuid
language plpgsql set search_path = public as $$
declare t uuid;
begin
  if not public.is_staff() then raise exception 'Not allowed' using errcode = '42501'; end if;
  update quotes set share_token = coalesce(share_token, gen_random_uuid()), customer_html = coalesce(p_html, customer_html),
    shared_at = case when p_html is null then shared_at else now() end,
    valid_until = case when p_html is null then valid_until else (now() at time zone 'Europe/London')::date + 30 end,
    requote_at = case when p_html is null then requote_at else null end,
    requote_note = case when p_html is null then requote_note else null end
  where id = p_quote returning share_token into t;
  if t is null then raise exception 'Quote not found'; end if;
  return t;
end $$;
grant execute on function public.share_quote(uuid, text) to authenticated;
