-- Purgō: intro letters (Marketing → Intro letters; wording in Admin → Intro letters). Run after messages.sql and growth.sql. Safe to re-run:
-- it never overwrites wording, people or signatures you've edited.
--
-- Staff type in a company, contact, email and industry; the Portal makes a one-page letter (PDF, on the letterhead,
-- signed by whoever it's from) and an email draft, sends both from the connected mailbox and logs it on the account.
-- Each industry's letter and email is an editable template with {placeholders}:
--   {company} {company_possessive} (e.g. "MyPad’s", or "your" when there's no company) {greeting} ("Hi Jack," / "Hello,")
--   {signer_name} {signer_first} {signer_phone} {signer_email} {referral} (email only: the referral sentence, or nothing)
--   {introduced_by} (email subject only: " – introduced by …", or nothing) {business_name} {business_phone} {business_email} {business_website}
-- Letter wording: a blank line starts a new paragraph, a line starting "- " is a bullet, and **words** are bold.

-- ============ Letterhead details the letter's footer needs ============
alter table public.business_profile add column if not exists company_no text;
alter table public.business_profile add column if not exists registered_office text;
alter table public.business_profile add column if not exists services_line text;   -- the services strip along the bottom of letters
update public.business_profile set
  company_no = coalesce(company_no, '17451681'),
  registered_office = coalesce(registered_office, '103 Southfield, Hessle, HU13 0ET'),
  services_line = coalesce(services_line, 'Gutter cleaning · Roof cleaning · Window cleaning · Pressure washing')
where id = 1;

-- ============ Who letters can come from ============
create table if not exists public.letter_signers (
  id uuid primary key default gen_random_uuid(),
  name text not null,
  title text,                      -- shown under the name, e.g. "Director" (optional)
  phone text,                      -- used for {signer_phone}; blank uses the business phone
  email text,                      -- used for {signer_email}; blank uses the business email
  signature_png text,              -- the handwritten signature as a PNG data URL (transparent background)
  active boolean not null default true,
  sort int not null default 0,
  updated_at timestamptz not null default now()
);
insert into public.letter_signers (name, sort)
select v.name, v.sort from (values ('Jamie Glasgow', 1), ('Benna Cawkwell', 2), ('Ryan Pettit', 3)) as v(name, sort)
where not exists (select 1 from public.letter_signers);
alter table public.letter_signers enable row level security;
drop policy if exists letter_signers_read on public.letter_signers;
create policy letter_signers_read on public.letter_signers for select to authenticated using (public.is_staff());
drop policy if exists letter_signers_write on public.letter_signers;
create policy letter_signers_write on public.letter_signers for all to authenticated using (public.is_admin()) with check (public.is_admin());

-- ============ Industries: each one's letter and email ============
create table if not exists public.letter_industries (
  key text primary key,
  name text not null,
  account_kind text not null default 'com' check (account_kind in ('res','com')),   -- the kind of account it opens
  letter_title text not null,
  letter_body text not null,
  email_subject text not null,
  email_body text not null,
  active boolean not null default true,
  sort int not null default 0,
  updated_at timestamptz not null default now(),
  updated_by_name text
);
alter table public.letter_industries enable row level security;
drop policy if exists letter_industries_read on public.letter_industries;
create policy letter_industries_read on public.letter_industries for select to authenticated using (public.is_staff());
drop policy if exists letter_industries_write on public.letter_industries;
create policy letter_industries_write on public.letter_industries for all to authenticated using (public.is_admin()) with check (public.is_admin());

insert into public.letter_industries (key, name, account_kind, letter_title, letter_body, email_subject, email_body, sort) values
('estate_agents', 'Estate agents (sales)', 'com',
 'Exterior cleaning for {company_possessive} sales properties',
 E'I am writing to introduce {business_name}, an exterior cleaning company serving Hull and East Yorkshire. We work with estate agents, landlords and homeowners to keep properties looking their best, and we would welcome the opportunity to support your team.\n\nWe can help your vendors at every stage of a sale:\n- **Ready for market** – a clean roof, gutters, windows and driveway before photographs and viewings, so properties make the best first impression online and on the doorstep\n- **Ahead of a relaunch** – a refresh for properties that have been on the market a while, ready for new photographs\n- **Before completion** – a final exterior clean so buyers receive a well-presented home on moving day\n\nOur services include window cleaning, gutter and downpipe clearing, roof cleaning and moss removal, pressure washing of driveways, patios and paths, and render, fascia and soffit cleaning. We can work to your marketing dates and invoice you or your vendor directly.\n\nLandlords, management companies and letting agents also get access to the **{business_name} Portal** at portal.purgo-clean.com. Their login shows their whole property portfolio in one place, where they can request a service on any property, view outstanding quotes, see booked jobs and download completed job reports with before-and-after photographs.\n\nI will be your direct contact and can be reached 24 hours a day for emergency work. All of our staff wear clearly branded {business_name} uniform and maintain a professional appearance on every property, and we hold £2 million public liability insurance.\n\nWe would be pleased to quote for your next instruction, or to clean one of your current listings so you can see the difference for yourself. Please contact me on {signer_phone} or at {signer_email}.',
 'Exterior cleaning for {company}{introduced_by}',
 E'{greeting}\n\n{referral}\n\nI''m {signer_first} from {business_name}, an exterior cleaning company serving Hull and East Yorkshire. I''ve attached a short letter explaining how we can help {company_possessive} vendors, from getting homes looking their best before photographs and viewings to a final exterior clean before completion.\n\nI''ll be your direct contact, so if you have any questions or a listing you''d like us to look at, just give me a call on {signer_phone} or reply to this email.\n\nKind regards,\n{signer_name}',
 1),
('letting_agents', 'Letting agents', 'com',
 'Exterior cleaning for {company_possessive} lettings properties',
 E'I am writing to introduce {business_name}, an exterior cleaning company serving Hull and East Yorkshire. We work with letting agents, landlords and homeowners to keep properties looking their best, and we would welcome the opportunity to support your team.\n\nWe can help across your lettings portfolio:\n- **Ready to let** – a clean roof, gutters, windows and frontage before photographs and viewings, so properties make the best first impression online and on the doorstep\n- **Between tenancies** – exterior cleans at check-out so homes are ready for the next tenant without delay\n- **Managed properties** – planned window, gutter and roof maintenance across houses, HMOs and blocks of flats on behalf of your landlords, scheduled around tenants\n\nOur services include window cleaning, gutter and downpipe clearing, roof cleaning and moss removal, pressure washing of driveways, yards, patios and paths, and render, fascia and soffit cleaning. We can work to your marketing dates and invoice you or the landlord directly.\n\nLandlords, management companies and letting agents also get access to the **{business_name} Portal** at portal.purgo-clean.com. Your login shows your whole property portfolio in one place, where you can request a service on any property, view outstanding quotes, see booked jobs and download completed job reports with before-and-after photographs.\n\nI will be your direct contact and can be reached 24 hours a day for emergency work. All of our staff wear clearly branded {business_name} uniform and maintain a professional appearance on every property, and we hold £2 million public liability insurance.\n\nWe would be pleased to quote for your next instruction, or to clean one of your current listings so you can see the difference for yourself. Please contact me on {signer_phone} or at {signer_email}.',
 'Exterior cleaning for {company}{introduced_by}',
 E'{greeting}\n\n{referral}\n\nI''m {signer_first} from {business_name}, an exterior cleaning company serving Hull and East Yorkshire. I''ve attached a short letter explaining how we can help with {company_possessive} lettings properties, from getting homes ready to let and turning them around between tenancies to planned window, gutter and roof maintenance for your landlords.\n\nI''ll be your direct contact, so if you have any questions or a property you''d like us to look at, just give me a call on {signer_phone} or reply to this email.\n\nKind regards,\n{signer_name}',
 2),
('block_management', 'Block and estate management', 'com',
 'Exterior cleaning for {company_possessive} managed developments',
 E'I am writing to introduce {business_name}, an exterior cleaning company serving Hull and East Yorkshire. We would welcome the opportunity to support your block and estate management work.\n\nWe can offer the following services, either as one-off works or as a planned programme for each development:\n- **Window cleaning** – communal glazing and upper-floor windows, using water-fed pole systems\n- **Gutter and downpipe clearing** – as one-off visits or annual and twice-yearly maintenance\n- **Roof cleaning and moss removal** – including low-pressure soft washing for older and listed buildings\n- **Pressure washing** – car parks, paths, steps, entrances and bin stores\n- **Graffiti and bird-fouling removal** – with a prompt response when needed\n- **Facade and cladding cleaning** – render, cladding, fascias and soffits\n\nFor each instruction we will provide a site-specific risk assessment, before-and-after photographs with a short visit report, and a separate invoice for each development to suit your service charge accounts.\n\nManagement companies also get access to the **{business_name} Portal** at portal.purgo-clean.com. Your login shows every development in one place, where you can request a service on any site, view outstanding quotes, see booked jobs and download completed job reports with before-and-after photographs.\n\nI will be your direct contact and can be reached 24 hours a day for emergency work. All of our staff wear clearly branded {business_name} uniform and maintain a professional appearance on every site, and we hold £2 million public liability insurance.\n\nWe would be pleased to quote for one or two of your developments as a trial. Please contact me on {signer_phone} or at {signer_email}.',
 'Exterior cleaning for {company}{introduced_by}',
 E'{greeting}\n\n{referral}\n\nI''m {signer_first} from {business_name}, an exterior cleaning company serving Hull and East Yorkshire. I''ve attached a short letter explaining how we can help with {company_possessive} managed developments, from communal window cleaning and gutter clearing to car parks, bin stores and graffiti removal.\n\nI''ll be your direct contact, so if you have any questions or a development you''d like us to look at, just give me a call on {signer_phone} or reply to this email.\n\nKind regards,\n{signer_name}',
 3),
('commercial', 'Commercial premises', 'com',
 'Exterior cleaning for {company_possessive} premises',
 E'I am writing to introduce {business_name}, an exterior cleaning company serving Hull and East Yorkshire. We work with shops, offices, industrial units and other commercial premises to keep them looking their best, and we would welcome the opportunity to support your business.\n\nWe can help keep your premises presentable for customers, staff and visitors:\n- **Shopfronts and signage** – glazing, frames, fascias and signs cleaned on a regular schedule\n- **Windows at every level** – ground-floor and high-level glazing, using water-fed pole systems\n- **Car parks and forecourts** – pressure washing of car parks, walkways, entrances and bin areas, plus chewing gum and graffiti removal\n- **The building itself** – cladding, render, roofs and gutters, cleaned and cleared to prevent damage and leaks\n\nWe can work early in the morning, in the evening or at weekends so there is no disruption to your trading, and we can invoice each site separately.\n\nBusinesses with more than one site also get access to the **{business_name} Portal** at portal.purgo-clean.com. Your login shows all of your premises in one place, where you can request a service on any site, view outstanding quotes, see booked jobs and download completed job reports with before-and-after photographs.\n\nI will be your direct contact and can be reached 24 hours a day for emergency work. All of our staff wear clearly branded {business_name} uniform and maintain a professional appearance on every site, and we hold £2 million public liability insurance.\n\nWe would be pleased to visit and quote for your premises. Please contact me on {signer_phone} or at {signer_email}.',
 'Exterior cleaning for {company}{introduced_by}',
 E'{greeting}\n\n{referral}\n\nI''m {signer_first} from {business_name}, an exterior cleaning company serving Hull and East Yorkshire. I''ve attached a short letter explaining how we can help keep {company_possessive} premises looking their best, from shopfronts and high-level windows to car parks, cladding and gutters.\n\nI''ll be your direct contact, so if you have any questions or a site you''d like us to look at, just give me a call on {signer_phone} or reply to this email.\n\nKind regards,\n{signer_name}',
 4),
('residential', 'Residential (homeowners and landlords)', 'res',
 'Exterior cleaning for {company_possessive} property',
 E'I am writing to introduce {business_name}, an exterior cleaning company serving Hull and East Yorkshire. We help homeowners and landlords keep their properties clean, cared for and protected all year round, and we would welcome the opportunity to look after yours.\n\nWe can take care of everything on the outside of the property:\n- **Windows** – regular window cleaning every four weeks, frames and sills included\n- **Gutters** – clearing and a survey of the guttering, with any small repairs carried out while we are there\n- **Roofs** – moss removal and treatment to protect the roof and keep it looking its best\n- **Driveways, patios and paths** – pressure washing to lift dirt, moss and weeds\n- **Render, fascias and soffits** – soft washing to remove algae and staining\n\nLandlords with more than one property also get access to the **{business_name} Portal** at portal.purgo-clean.com. Your login shows all of your properties in one place, where you can request a service on any property, view outstanding quotes, see booked jobs and download completed job reports with before-and-after photographs.\n\nI will be your direct contact and can be reached 24 hours a day for emergency work. All of our staff wear clearly branded {business_name} uniform and maintain a professional appearance on every property, and we hold £2 million public liability insurance.\n\nWe would be pleased to visit and quote for your property. Please contact me on {signer_phone} or at {signer_email}.',
 'Exterior cleaning for {company}{introduced_by}',
 E'{greeting}\n\n{referral}\n\nI''m {signer_first} from {business_name}, an exterior cleaning company serving Hull and East Yorkshire. I''ve attached a short letter explaining how we can help look after {company_possessive} property, from regular window cleaning to gutters, roofs and driveways.\n\nI''ll be your direct contact, so if you have any questions or would like a quote, just give me a call on {signer_phone} or reply to this email.\n\nKind regards,\n{signer_name}',
 5)
on conflict (key) do nothing;

-- ============ Letters sent ============
create table if not exists public.intro_letters (
  id uuid primary key default gen_random_uuid(),
  account_id uuid references public.accounts(id) on delete set null,
  company text,
  contact_name text,
  email text,
  industry_key text,
  referred_by text,
  signer_name text,
  subject text,
  via text,                          -- gmail / email app
  sent_at timestamptz not null default now(),
  created_by uuid default auth.uid(),
  created_by_name text
);
create index if not exists intro_letters_sent_idx on public.intro_letters (sent_at desc);
alter table public.intro_letters enable row level security;
drop policy if exists intro_letters_read on public.intro_letters;
create policy intro_letters_read on public.intro_letters for select to authenticated using (public.is_staff());
drop policy if exists intro_letters_insert on public.intro_letters;
create policy intro_letters_insert on public.intro_letters for insert to authenticated with check (public.is_staff());
drop policy if exists intro_letters_delete on public.intro_letters;
create policy intro_letters_delete on public.intro_letters for delete to authenticated using (public.is_admin());
