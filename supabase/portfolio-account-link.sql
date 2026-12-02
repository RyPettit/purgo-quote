-- Purgō: a portfolio's business details are the account's details, kept the same both ways.
--   Company name  ↔ accounts.name            Email            ↔ accounts.email
--   Phone         ↔ accounts.phone           Billing address  ↔ accounts.billing_line + billing_postcode
--   Main contact  ↔ the account's primary contact (account_contacts.is_primary)
--   Accounts email ↔ accounts.accounts_email (invoices go here when it's set)
--   PO / reference ↔ accounts.po_note
-- A change on the account page, on the portfolio, or by the customer in their login updates the others.
-- Only fields that actually changed are copied, so nothing loops. Safe to re-run.

alter table public.accounts add column if not exists accounts_email text;
alter table public.accounts add column if not exists po_note text;

-- "Riverside House, Nelson Street, Hull, HU1 1XE" → ("Riverside House, Nelson Street, Hull", "HU1 1XE")
create or replace function public.split_billing(t text, out line text, out pc text)
language plpgsql immutable set search_path = public as $$
declare m text[];
begin
  t := trim(regexp_replace(regexp_replace(coalesce(t, ''), '\s*[\r\n]+\s*', ', ', 'g'), '[\s,]+$', ''));
  if t = '' then return; end if;
  m := regexp_match(t, '^(.*?)[\s,]*([A-Za-z]{1,2}[0-9][A-Za-z0-9]?\s*[0-9][A-Za-z]{2})$');
  if m is null then line := t; return; end if;
  line := nullif(trim(regexp_replace(m[1], '[\s,]+$', '')), '');
  pc := regexp_replace(upper(regexp_replace(m[2], '\s', '', 'g')), '^(.+)([0-9][A-Z]{2})$', '\1 \2');
end $$;

-- the account's details onto every portfolio linked to it (only where something differs)
create or replace function public.account_to_portfolios(acc uuid) returns void
language plpgsql security definer set search_path = public as $$
begin
  update portfolios p set
    client = s.name, email = s.email, contact = coalesce(s.contact, p.contact),
    customer_details = (coalesce(p.customer_details, '{}'::jsonb) - array['phone','billing_address','accounts_email','po_note']) || s.det
  from (
    select a.name, a.email,
      (select c.name from account_contacts c where c.account_id = a.id and c.is_primary order by c.created_at limit 1) contact,
      jsonb_strip_nulls(jsonb_build_object('phone', a.phone,
        'billing_address', nullif(concat_ws(', ', nullif(a.billing_line, ''), nullif(a.billing_postcode, '')), ''),
        'accounts_email', a.accounts_email, 'po_note', a.po_note)) det
    from accounts a where a.id = acc
  ) s
  where p.account_id = acc
    and (p.client, p.email, p.contact, p.customer_details) is distinct from
        (s.name, s.email, coalesce(s.contact, p.contact), (coalesce(p.customer_details, '{}'::jsonb) - array['phone','billing_address','accounts_email','po_note']) || s.det);
end $$;
revoke execute on function public.account_to_portfolios(uuid) from public, anon, authenticated;

-- make the named person the account's primary contact (an existing contact with that name, or a new one)
create or replace function public.account_set_primary(acc uuid, nm text) returns void
language plpgsql security definer set search_path = public as $$
declare cid uuid;
begin
  nm := left(trim(coalesce(nm, '')), 120);
  if nm = '' then return; end if;
  if exists (select 1 from account_contacts where account_id = acc and is_primary and lower(name) = lower(nm)) then return; end if;
  select id into cid from account_contacts where account_id = acc and lower(name) = lower(nm) order by created_at limit 1;
  if cid is null then insert into account_contacts (account_id, name, is_primary) values (acc, nm, false) returning id into cid; end if;
  update account_contacts set is_primary = false where account_id = acc and is_primary and id <> cid;
  update account_contacts set is_primary = true where id = cid;
end $$;
revoke execute on function public.account_set_primary(uuid, text) from public, anon, authenticated;

-- a portfolio changed (staff, or the customer in their login): copy what changed to the account
create or replace function public.portfolio_to_account() returns trigger
language plpgsql security definer set search_path = public as $$
declare a accounts; d jsonb; od jsonb; b record;
  n_name text; n_email text; n_phone text; n_line text; n_pc text; n_ae text; n_po text;
begin
  if new.account_id is null then return null; end if;
  if tg_op = 'INSERT' or new.account_id is distinct from old.account_id then
    perform public.account_to_portfolios(new.account_id);   -- newly linked: the account's details win
    return null;
  end if;
  select * into a from accounts where id = new.account_id;
  if a.id is null then return null; end if;
  d := coalesce(new.customer_details, '{}'::jsonb); od := coalesce(old.customer_details, '{}'::jsonb);
  n_name := a.name; n_email := a.email; n_phone := a.phone; n_line := a.billing_line; n_pc := a.billing_postcode; n_ae := a.accounts_email; n_po := a.po_note;
  if new.client is distinct from old.client and nullif(trim(new.client), '') is not null then n_name := trim(new.client); end if;
  if new.email is distinct from old.email then n_email := nullif(lower(trim(coalesce(new.email, ''))), ''); end if;
  if (d->>'phone') is distinct from (od->>'phone') then n_phone := nullif(trim(coalesce(d->>'phone', '')), ''); end if;
  if (d->>'billing_address') is distinct from (od->>'billing_address') then
    select * into b from public.split_billing(d->>'billing_address'); n_line := b.line; n_pc := b.pc;
  end if;
  if (d->>'accounts_email') is distinct from (od->>'accounts_email') then n_ae := nullif(lower(trim(coalesce(d->>'accounts_email', ''))), ''); end if;
  if (d->>'po_note') is distinct from (od->>'po_note') then n_po := nullif(trim(coalesce(d->>'po_note', '')), ''); end if;
  if (n_name, n_email, n_phone, n_line, n_pc, n_ae, n_po) is distinct from (a.name, a.email, a.phone, a.billing_line, a.billing_postcode, a.accounts_email, a.po_note) then
    update accounts set name = n_name, email = n_email, phone = n_phone, billing_line = n_line, billing_postcode = n_pc, accounts_email = n_ae, po_note = n_po where id = a.id;
  end if;
  if new.contact is distinct from old.contact then perform public.account_set_primary(a.id, new.contact); end if;
  return null;
end $$;
drop trigger if exists portfolios_to_account on public.portfolios;
create trigger portfolios_to_account after insert or update of client, contact, email, customer_details, account_id on public.portfolios
  for each row execute function public.portfolio_to_account();

-- the account changed (account page, merge, website enquiry…): copy it to its portfolios
create or replace function public.account_to_portfolios_trg() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  if (new.name, new.email, new.phone, new.billing_line, new.billing_postcode, new.accounts_email, new.po_note)
     is distinct from (old.name, old.email, old.phone, old.billing_line, old.billing_postcode, old.accounts_email, old.po_note) then
    perform public.account_to_portfolios(new.id);
  end if;
  return null;
end $$;
drop trigger if exists accounts_to_portfolios on public.accounts;
create trigger accounts_to_portfolios after update on public.accounts for each row execute function public.account_to_portfolios_trg();

-- the primary contact changed: the portfolios' main contact follows
create or replace function public.contacts_to_portfolios_trg() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  if tg_op = 'DELETE' then return null; end if;
  if new.is_primary then perform public.account_to_portfolios(new.account_id); end if;
  return null;
end $$;
drop trigger if exists account_contacts_to_portfolios on public.account_contacts;
create trigger account_contacts_to_portfolios after insert or update of name, is_primary on public.account_contacts
  for each row execute function public.contacts_to_portfolios_trg();

-- invoices go to the accounts email when the customer has given one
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
  select inv, row_number() over (order by v.date, j.job_no),
    concat_ws(' – ', coalesce(nullif(j.title,''), initcap(j.service)), nullif(concat_ws(', ', j.line, j.postcode), '')) || ' (' || to_char(v.date, 'FMDD Mon YYYY') || ')',
    1, coalesce(v.price, j.price, 0), case when s.vat_registered then s.vat_rate else 0 end, v.id, j.id, v.date
  from visits v join jobs j on j.id = v.job_id where v.id = any(p_visits);
  perform invoice_refresh(inv);
  -- emailed on the next scheduled run, if there's an address to send it to
  if p_send and em is not null then
    update invoices set status = 'sent', send_requested = true where id = inv;
    perform invoice_refresh(inv);
  end if;
  return inv;
end $$;
revoke execute on function public.invoice_from_visits(uuid[], boolean) from public, anon;
grant execute on function public.invoice_from_visits(uuid[], boolean) to authenticated;

-- first run: fill gaps on the account from its portfolios, then the account's details go to the portfolios
do $$ declare p record; b record; begin
  for p in select * from portfolios where account_id is not null loop
    select * into b from public.split_billing(p.customer_details->>'billing_address');
    update accounts a set
      email = coalesce(a.email, nullif(lower(trim(coalesce(p.email, ''))), '')),
      phone = coalesce(a.phone, nullif(p.customer_details->>'phone', '')),
      billing_line = case when a.billing_line is null and a.billing_postcode is null then b.line else a.billing_line end,
      billing_postcode = case when a.billing_line is null and a.billing_postcode is null then b.pc else a.billing_postcode end,
      accounts_email = coalesce(a.accounts_email, nullif(p.customer_details->>'accounts_email', '')),
      po_note = coalesce(a.po_note, nullif(p.customer_details->>'po_note', ''))
    where a.id = p.account_id;
    if nullif(trim(coalesce(p.contact, '')), '') is not null and not exists (select 1 from account_contacts where account_id = p.account_id and is_primary) then
      perform public.account_set_primary(p.account_id, p.contact);
    end if;
    perform public.account_to_portfolios(p.account_id);
  end loop;
end $$;
