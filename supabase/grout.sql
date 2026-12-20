-- Purgō: patio re-grouting after a pressure wash. Like kiln sand: staff see the selling price per bag (groutBagSell),
-- never the cost or markup. Starting figures: £45 per 14 kg bag, covers 20 m², about 1 hour per 20 m² per worker,
-- 20% markup (Admin → Prices and costs → Grout). Safe to re-run: figures already saved are kept.

update public.settings set value = jsonb_build_object('groutBag', 45, 'groutCover', 20, 'groutRate', 20, 'groutMarkup', 20) || value where key = 'rates';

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
    'rates', (r - array['labourPaid','targetMargin','sandBag','sandMarkup','groutBag','groutMarkup','vanMpg','rigLph','waterCost'])
             || jsonb_build_object('sandBagSell', round(coalesce((r->>'sandBag')::numeric, 0) * (1 + coalesce((r->>'sandMarkup')::numeric, 0) / 100), 4),
                                   'groutBagSell', round(coalesce((r->>'groutBag')::numeric, 45) * (1 + coalesce((r->>'groutMarkup')::numeric, 20) / 100), 4)),
    'chems', ch);
end $function$;
