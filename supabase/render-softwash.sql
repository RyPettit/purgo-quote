-- Purgō: render soft wash. Measured jobs at £6.50/m² (width × height × how many, less openings); standard properties at a set
-- price each, with the usual render area used to plan time and chemicals. The chemical cost per m² (swChem) is a cost, so staff
-- never see it. Change any figure in Admin → Prices and costs → Render soft wash. Safe to re-run: figures already saved are kept.

update public.settings set value = jsonb_build_object(
  'swRate', 6.5, 'swSpeed', 25, 'swSetupTime', 0.75, 'swChem', 0.20,
  'swP_T2', 295, 'swP_T3', 455, 'swP_S2', 620, 'swP_S3', 945, 'swP_D2', 910, 'swP_D3', 1365, 'swP_B', 490,
  'swA_T2', 45, 'swA_T3', 70, 'swA_S2', 95, 'swA_S3', 145, 'swA_D2', 140, 'swA_D3', 210, 'swA_B', 75) || value, updated_at = now()
where key = 'rates';

create or replace function public.price_book() returns jsonb
language plpgsql stable security definer set search_path = public as $function$
declare
  r jsonb; f jsonb; ch jsonb;
begin
  if not public.is_staff() then
    if exists (select 1 from profiles where id = auth.uid() and role = 'customer') then
      raise exception 'This is a customer login. Refresh the page to open your customer view.' using errcode = '42501';
    end if;
    raise exception 'Your account is not active. Ask Purgō to switch it on.' using errcode = '42501';
  end if;
  select value into r from settings where key = 'rates';
  r := coalesce(r, '{}'::jsonb);
  if public.is_admin() then
    select value || jsonb_build_object('status', (select value from settings where key = 'fuel_status')) into f from settings where key = 'fuel';
    select coalesce(jsonb_agg(jsonb_build_object('id', id, 'name', name, 'cost', cost, 'cover', cover, 'markup', markup, 'app', app_rate) order by sort, name), '[]'::jsonb)
      into ch from chemicals where active;
    return jsonb_build_object('role', 'admin', 'rates', r, 'chems', ch, 'fuel', f);
  end if;
  select coalesce(jsonb_agg(jsonb_build_object('id', id, 'name', name, 'cover', cover, 'sell', round(cost * (1 + markup / 100), 4), 'app', app_rate) order by sort, name), '[]'::jsonb)
    into ch from chemicals where active;
  return jsonb_build_object(
    'role', 'staff',
    'rates', (r - array['labourPaid','targetMargin','sandBag','sandMarkup','groutBag','groutMarkup','vanMpg','rigLph','waterCost','swChem'])
             || jsonb_build_object('sandBagSell', round(coalesce((r->>'sandBag')::numeric, 0) * (1 + coalesce((r->>'sandMarkup')::numeric, 0) / 100), 4),
                                   'groutBagSell', round(coalesce((r->>'groutBag')::numeric, 45) * (1 + coalesce((r->>'groutMarkup')::numeric, 20) / 100), 4)),
    'chems', ch);
end $function$;
