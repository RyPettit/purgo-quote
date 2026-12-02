-- Purgō: payment terms per customer.
--   Residential: payment due on completion (the due date is the invoice date).
--   Commercial:  net days from the invoice date: the account's own number, or the default in
--                Admin → Invoicing (14 days). Set on the account page, under Finance.
-- Only new invoices (and invoices re-dated when they're sent) take the terms; existing due dates don't move.
-- Safe to re-run.

alter table public.accounts add column if not exists payment_terms_days int check (payment_terms_days is null or payment_terms_days between 0 and 120);

create or replace function public.invoice_guard() returns trigger
language plpgsql set search_path = public as $$
declare k text; t int;
begin
  if tg_op = 'UPDATE' then
    new.invoice_no := old.invoice_no;
    new.share_token := old.share_token;
    if old.status = 'void' and new.status <> 'void' then raise exception 'A void invoice can''t be reopened.'; end if;
    if new.status = 'void' and old.status <> 'void' then
      if not public.is_admin() and auth.uid() is not null then raise exception 'Only the admin can void an invoice.' using errcode = '42501'; end if;
      new.voided_at := now(); new.sage_dirty := true;
    end if;
    if (new.bill_name, new.bill_address, new.issue_date, new.due_date, coalesce(new.notes,''), new.status)
       is distinct from (old.bill_name, old.bill_address, old.issue_date, old.due_date, coalesce(old.notes,''), old.status) then
      new.sage_dirty := true;
    end if;
  end if;
  if new.due_date is null then
    -- residential: due on completion; commercial: the customer's own net days, or the default
    select kind, payment_terms_days into k, t from accounts where id = new.account_id;
    new.due_date := new.issue_date + case when k = 'com' then coalesce(t, (select terms_days from invoice_settings where id = 1), 14) else 0 end;
  end if;
  return new;
end $$;
