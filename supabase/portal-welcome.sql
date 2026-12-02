-- Purgō: customer portal logins are set up by email. Nobody at Purgō sees or sends a password.
--   customer_setup_tokens   one-time "set your password" links (only a hash is kept), valid for 7 days
--   portal_welcome          the welcome email (editable in Admin → Reminders)
--   portal_password         the "set a new password" email Purgō can send from the portfolio
-- Safe to re-run: never overwrites text you've edited.

create table if not exists public.customer_setup_tokens (
  token_hash text primary key,
  user_id uuid not null references auth.users(id) on delete cascade,
  portfolio_id uuid references public.portfolios(id) on delete set null,
  purpose text not null default 'welcome' check (purpose in ('welcome','reset')),
  expires_at timestamptz not null,
  used_at timestamptz,
  created_at timestamptz not null default now()
);
create index if not exists customer_setup_tokens_user on public.customer_setup_tokens (user_id, created_at desc);
alter table public.customer_setup_tokens enable row level security;   -- no policies: only the server reads it
revoke all on public.customer_setup_tokens from anon, authenticated;

insert into public.message_templates (key, name, enabled, subject, body, sort) values
('portal_welcome', 'Customer portal: welcome', true,
 'You''ve been invited to the {company} portal – {business_name}',
 E'Hi {first_name},\n\n{invited_by} has invited you to the {company} customer portal with {business_name}.\n\n{login_text}\n\nWhat you can do in the portal\n• See all of {company}''s properties in one place\n• Check where each job is up to: quoted, accepted, booked and completed, with dates\n• View the photos and reports from each visit, and the work history of every property\n• Read our quotes and accept them in full or property by property\n• Ask us to quote for more work on any property\n• Keep property, contact and billing details up to date, and give colleagues access\n\nAbout {business_name}\nWe''re exterior cleaning specialists serving Hull and East Yorkshire: gutter cleaning, roof cleaning, window cleaning and pressure washing for homes and businesses. You can find out more at {business_website}.\n\nIf you have any questions, call us on {business_phone} or just reply to this email.\n\n{sign_off}',
 40),
('portal_password', 'Customer portal: set a new password', true,
 'Set a new password for the {company} portal',
 E'Hi {first_name},\n\nHere''s a link to set a new password for the {company} customer portal. Use the button below: it works for 7 days.\n\nYour login email is {email}.\n\nIf you didn''t ask for this, you can ignore this email: your current password still works.\n\n{sign_off}',
 41)
on conflict (key) do nothing;
