-- Purgō: shared portfolio quotes expire. After the valid-until date the customer can't accept online and
-- asks for an updated quote instead. Staff can still record an acceptance (e.g. agreed by phone).
-- customer_quote.validUntil is stored when the quote is shared; older shares fall back to
-- publishedAt + the portfolio's validDays (default 30). Safe to re-run.

create or replace function public.portfolio_quote_expires(q jsonb, st jsonb) returns date
language sql stable set search_path = public as $$
  select case when q is null then null
    when nullif(q->>'validUntil', '') is not null then (q->>'validUntil')::date
    when nullif(q->>'publishedAt', '') is not null then
      ((q->>'publishedAt')::timestamptz at time zone 'Europe/London')::date + coalesce(nullif(st->>'validDays', '')::int, 30)
  end
$$;

-- stamp the expiry on quotes already shared
update public.portfolios set customer_quote = customer_quote || jsonb_build_object('validUntil', public.portfolio_quote_expires(customer_quote, settings))
where customer_quote is not null and nullif(customer_quote->>'validUntil', '') is null and nullif(customer_quote->>'publishedAt', '') is not null;

create or replace function public.portfolio_accept(pid uuid, p_sites uuid[], p_note text default null) returns jsonb
language plpgsql security definer set search_path = public as $$
declare q jsonb; staff boolean := public.is_staff(); who text; picked uuid[]; n_before int; n_after int;
  s_sub numeric; s_disc numeric := 0; s_vat numeric; s_total numeric; dpct numeric; dmin int; vrate numeric; pname text;
begin
  if not (staff or public.is_portfolio_customer(pid)) then
    raise exception 'This portfolio is not available to your account.' using errcode = '42501';
  end if;
  select customer_quote, name into q, pname from portfolios where id = pid;
  if q is null or jsonb_typeof(q->'items') <> 'array' then raise exception 'There is no quote to accept yet.'; end if;
  -- an expired quote can't be accepted online: the customer asks for an updated one (staff can still record an acceptance)
  if not staff and public.portfolio_quote_expires(q, (select settings from portfolios where id = pid)) < (now() at time zone 'Europe/London')::date then
    raise exception 'This quote expired on %. Please ask us for an updated quote.', to_char(public.portfolio_quote_expires(q, (select settings from portfolios where id = pid)), 'FMDD FMMonth YYYY');
  end if;
  -- only properties on the shared quote that aren't accepted yet
  select array_agg(s.id order by s.ref) into picked
  from portfolio_sites s
  where s.portfolio_id = pid and s.id = any(p_sites) and s.accepted_at is null
    and exists (select 1 from jsonb_array_elements(q->'items') i where i->>'id' = s.id::text);
  if picked is null then raise exception 'Those properties are already accepted, or aren''t on the quote.'; end if;
  select count(*) into n_before from portfolio_sites where portfolio_id = pid and accepted_at is not null;
  n_after := n_before + array_length(picked, 1);
  select coalesce(sum((i->>'price')::numeric), 0) into s_sub from jsonb_array_elements(q->'items') i where (i->>'id')::uuid = any(picked);
  dpct := coalesce((q->>'discPct')::numeric, 0); dmin := coalesce((q->>'discMin')::int, 0); vrate := coalesce((q->>'vatRate')::numeric, 0);
  if dpct > 0 and n_after >= greatest(dmin, 1) then s_disc := round(s_sub * dpct / 100, 2); end if;
  s_vat := round((s_sub - s_disc) * vrate / 100, 2);
  s_total := round(s_sub - s_disc + s_vat, 2);
  select name into who from profiles where id = auth.uid();
  update portfolio_sites set accepted_at = now(), accepted_by_name = coalesce(who, 'Customer') where id = any(picked);
  insert into portfolio_acceptances (portfolio_id, site_ids, sub, disc, vat, total, accepted_by_name, by_staff, note)
    values (pid, picked, s_sub, s_disc, s_vat, s_total, coalesce(who, 'Customer'), staff, nullif(trim(coalesce(p_note, '')), ''));
  update portfolios set status = 'accepted' where id = pid and status <> 'accepted';
  if not staff then
    insert into notifications (kind, title, body, portfolio_id)
    values ('portfolio_accepted', coalesce(who, 'The customer') || ' accepted ' || array_length(picked, 1) || ' propert' || case when array_length(picked, 1) = 1 then 'y' else 'ies' end,
      pname || ' · ' || to_char(s_total, 'FM£999,999,990.00') || case when vrate > 0 then ' inc VAT' else '' end
        || case when nullif(trim(coalesce(p_note, '')), '') is not null then ' · "' || left(trim(p_note), 120) || '"' else '' end, pid);
  end if;
  return jsonb_build_object('accepted', array_length(picked, 1), 'sub', s_sub, 'disc', s_disc, 'vat', s_vat, 'total', s_total);
end $$;
revoke execute on function public.portfolio_accept(uuid, uuid[], text) from public, anon;
grant execute on function public.portfolio_accept(uuid, uuid[], text) to authenticated;

-- the customer asks for an updated quote (one open request at a time)
create or replace function public.customer_request_requote(pid uuid, p_note text default null) returns jsonb
language plpgsql security definer set search_path = public as $$
declare who text; rid uuid; at_ timestamptz; pname text; acc uuid; note text := nullif(left(trim(coalesce(p_note, '')), 1000), '');
begin
  if not public.is_portfolio_customer(pid) then raise exception 'This portfolio is not available to your account.' using errcode = '42501'; end if;
  select id, created_at into rid, at_ from portfolio_requests
    where portfolio_id = pid and status = 'open' and site_id is null and services @> array['Updated quote'] order by created_at desc limit 1;
  if rid is not null then return jsonb_build_object('id', rid, 'at', at_, 'already', true); end if;
  select name into who from profiles where id = auth.uid();
  select name, account_id into pname, acc from portfolios where id = pid;
  insert into portfolio_requests (portfolio_id, account_id, services, details, requested_by_name)
    values (pid, acc, array['Updated quote'], note, coalesce(who, 'Customer')) returning id, created_at into rid, at_;
  if acc is not null then
    insert into account_comms (account_id, kind, direction, subject, body, created_by_name)
      values (acc, 'note', 'in', 'Updated quote requested from the customer portal', pname || coalesce(E'\n' || note, ''), coalesce(who, 'Customer'));
  end if;
  insert into notifications (kind, title, body, portfolio_id)
    values ('portfolio_requote', coalesce(who, 'The customer') || ' asked for an updated quote', pname || ' · the shared quote has expired' || coalesce(' · "' || left(note, 120) || '"', ''), pid);
  return jsonb_build_object('id', rid, 'at', at_, 'already', false);
end $$;
revoke execute on function public.customer_request_requote(uuid, text) from public, anon;
grant execute on function public.customer_request_requote(uuid, text) to authenticated;
