-- Purgō: enquiries from the public website (purgo-clean.com /quote and /lime) land in the Portal.
-- The website's server calls the website-quote function with a shared key; each enquiry becomes a lead account
-- (or joins the customer's existing account) and a draft quote filled in from the answers, with the photos kept private.
-- Safe to re-run.

-- the shared key: only its SHA-256 hash is stored; the admin creates it in Admin → Website and sees it once
create table if not exists public.website_link (
  id int primary key default 1 check (id = 1),
  token_hash text,
  token_hint text,                 -- last 4 characters, to tell keys apart
  token_set_at timestamptz,
  token_set_by text,
  updated_at timestamptz not null default now()
);
insert into public.website_link (id) values (1) on conflict (id) do nothing;
alter table public.website_link enable row level security;
drop policy if exists website_link_read on public.website_link;
create policy website_link_read on public.website_link for select using (is_admin());
-- the hash itself never reaches the browser: only these columns can be read
revoke all on public.website_link from anon, authenticated;
grant select (id, token_hint, token_set_at, token_set_by, updated_at) on public.website_link to authenticated;

create or replace function public.website_new_key() returns text
language plpgsql security definer set search_path = public, extensions as $$
declare k text;
begin
  if not is_admin() then raise exception 'Only the admin can do this'; end if;
  k := 'pwk_' || translate(encode(gen_random_bytes(30), 'base64'), '+/=', '-_');
  update website_link set token_hash = encode(digest(k, 'sha256'), 'hex'), token_hint = right(k, 4), token_set_at = now(),
    token_set_by = (select name from profiles where id = auth.uid()), updated_at = now() where id = 1;
  return k;
end $$;
revoke all on function public.website_new_key() from public, anon;
grant execute on function public.website_new_key() to authenticated;

-- each website submission, keyed by the form's Idempotency-Key so a retry never makes a second quote
create table if not exists public.website_enquiries (
  id uuid primary key default gen_random_uuid(),
  idem_key text not null unique,
  status text not null default 'saving' check (status in ('saving','saved','failed')),
  reference text,
  quote_id uuid references public.quotes(id) on delete set null,
  account_id uuid references public.accounts(id) on delete set null,
  promotion text,
  email text,
  payload jsonb not null default '{}'::jsonb,
  photos jsonb not null default '[]'::jsonb,       -- [{path,name,type,size}] in the private enquiry-photos bucket
  error text,
  created_at timestamptz not null default now(),
  saved_at timestamptz
);
create index if not exists website_enquiries_quote on public.website_enquiries (quote_id);
create index if not exists website_enquiries_created on public.website_enquiries (created_at desc);
alter table public.website_enquiries enable row level security;
drop policy if exists website_enquiries_read on public.website_enquiries;
create policy website_enquiries_read on public.website_enquiries for select using (is_staff());
revoke all on public.website_enquiries from anon;

-- photos: private bucket, staff can view (signed links), only the server writes
insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('enquiry-photos', 'enquiry-photos', false, 5242880, array['image/jpeg','image/png','image/webp'])
on conflict (id) do update set public = false, file_size_limit = 5242880, allowed_mime_types = array['image/jpeg','image/png','image/webp'];
drop policy if exists enquiry_photos_read on storage.objects;
create policy enquiry_photos_read on storage.objects for select using (bucket_id = 'enquiry-photos' and is_staff());
drop policy if exists enquiry_photos_delete on storage.objects;
create policy enquiry_photos_delete on storage.objects for delete using (bucket_id = 'enquiry-photos' and is_admin());
