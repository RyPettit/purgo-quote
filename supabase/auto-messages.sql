-- Purgō: more automatic customer messages (from the Squeegee audit). Run after messages.sql, sms.sql and growth.sql.
-- Safe to re-run: it never overwrites wording you've edited, and existing customers, bookings, skips and payments
-- are marked as already handled so nobody gets a backlog of messages when this is switched on.
--
--   booking_confirmation  when work is booked (one-off jobs, and the first visit of a regular job), or a one-off is moved
--   welcome               a new customer's first booking (sent instead of the booking confirmation)
--   skipped_visit         a visit skipped on the Today page (not when the customer cancelled)
--   payment_received      a payment recorded against an invoice (card, bank transfer matched in Sage, or by hand)
--   invoice_sms           the invoice link by text, for customers set to get texts
--   invoice_email         the wording of invoice emails (whether they go automatically is set in Admin → Invoicing)
-- All go out on the reminders function's 10-minute run, between 8am and 8pm, by email and/or text as each account says.

alter table public.visits
  add column if not exists confirmed_for date,          -- the date the customer was last told about (booking confirmation)
  add column if not exists skipped_at timestamptz,
  add column if not exists skip_notice_at timestamptz;
alter table public.accounts add column if not exists welcomed_at timestamptz;
alter table public.payments add column if not exists thanked_at timestamptz;
alter table public.invoices add column if not exists texted_at timestamptz;

-- nothing that already exists gets a message
update public.visits set confirmed_for = date where confirmed_for is null;
update public.visits set skip_notice_at = now() where status = 'skipped' and skip_notice_at is null;
update public.accounts set welcomed_at = now() where welcomed_at is null;
update public.payments set thanked_at = now() where thanked_at is null;
update public.invoices set texted_at = now() where texted_at is null and sent_at is not null;

-- when a visit is skipped (the Today page sets status = 'skipped')
create or replace function public.visit_skipped_at() returns trigger language plpgsql set search_path = public as $$
begin
  if new.status = 'skipped' and (tg_op = 'INSERT' or old.status is distinct from 'skipped') then new.skipped_at := now(); new.skip_notice_at := null;
  elsif new.status <> 'skipped' then new.skipped_at := null;
  end if;
  return new;
end $$;
drop trigger if exists visits_skipped_at on public.visits;
create trigger visits_skipped_at before insert or update of status on public.visits for each row execute function public.visit_skipped_at();

insert into public.message_templates (key, name, channel, enabled, subject, body, send_hour, sort) values
('booking_confirmation', 'Booking confirmation', 'email', true,
 'You''re booked in: {business_name}, {date}',
 E'Hi {first_name},\n\nThanks for booking with us. You''re booked in for:\n\n{visit_list}\n\nThere''s no need for you to be in, but please make sure we can get to the property on the day (side gates unlocked, and cars moved off the drive if we''re working there). We''ll send you a reminder the day before.\n\nIf you need to change the date, just reply to this email or call us on {business_phone}.\n\n{sign_off}',
 null, 10),
('booking_confirmation_sms', 'Booking confirmation by text', 'sms', true, null,
 'Hi {first_name}, you''re booked in with {business_name} for {service} on {date}. We''ll text the day before. To change it call {business_phone}',
 null, 11),
('welcome', 'Welcome (a new customer''s first booking)', 'email', true,
 'Welcome to {business_name}',
 E'Hi {first_name},\n\nWelcome to {business_name}, and thank you for choosing us. You''re booked in for:\n\n{visit_list}\n\nHow it works:\n• There''s no need for you to be in, as long as we can get to the property (side gates unlocked, cars off the drive if we''re working there).\n• We''ll send you a reminder the day before.\n• After the work we''ll email your invoice, which you can pay online by card or by bank transfer.\n\nIf you have any questions, just reply to this email or call us on {business_phone}.\n\n{sign_off}',
 null, 12),
('welcome_sms', 'Welcome by text', 'sms', true, null,
 'Hi {first_name}, welcome to {business_name}! You''re booked in for {service} on {date}. We''ll text the day before. Any questions call {business_phone}',
 null, 13),
('skipped_visit', 'Skipped visit', 'email', true,
 'Sorry we missed you: {service} on {date}',
 E'Hi {first_name},\n\nWe came to do your {service} today but weren''t able to, because {reason}. Sorry about that.\n\n{next_step}\n\nIf you''d like to talk about it, just reply to this email or call us on {business_phone}.\n\n{sign_off}',
 null, 14),
('skipped_visit_sms', 'Skipped visit by text', 'sms', true, null,
 'Hi {first_name}, {business_name} here. We couldn''t do your {service} today because {reason}. {next_step} Call {business_phone} with any questions.',
 null, 15),
('payment_received', 'Payment received (thank you)', 'email', true,
 'Thank you: payment received for invoice {invoice_no}',
 E'Hi {first_name},\n\nThank you, we''ve received your payment of {amount_paid} for invoice {invoice_no}.\n\n{balance_line}\n\nWe really appreciate your custom.\n\n{sign_off}',
 null, 16),
('payment_received_sms', 'Payment received by text', 'sms', true, null,
 'Hi {first_name}, thank you! {business_name} has received your payment of {amount_paid} for invoice {invoice_no}. {balance_line}',
 null, 17),
('invoice_sms', 'Invoice by text', 'sms', true, null,
 'Hi {first_name}, your {business_name} invoice {invoice_no} for {total} is ready. View and pay here: {pay_link} Thank you!',
 null, 18),
('invoice_email', 'Invoice email (wording)', 'email', true,
 'Your {business_name} invoice {invoice_no}',
 E'Hi {first_name},\n\nThank you for choosing {business_name}. Your invoice {invoice_no} for {total} is below{due_text}.\n\n{how_to_pay}\n\nIf you have any questions, give us a call on {business_phone}.\n\n{sign_off}',
 null, 19)
on conflict (key) do nothing;
