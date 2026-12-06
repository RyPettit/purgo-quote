-- Purgō: what's at a property, typed in by hand so future quotes start pre-filled: windows, roof sections, pressure
-- washing areas, gutters & fascia, and anything else on site (solar panels, cladding…). See PD in purgo.js.
--   addresses.details          account sites and residential addresses
--   portfolio_sites.data.details  portfolio properties (their gutters stay in the existing gutter survey)
-- Safe to re-run.
alter table public.addresses add column if not exists details jsonb not null default '{}'::jsonb;
