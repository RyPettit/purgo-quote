
const DEF = {
  labour:30, labourPaid:20, targetMargin:35, fuFirst:3, fuAgain:7,
  pwRate:3, heavySoil:1.00, pwSetup:0, pwSetupTime:0.33, pwMin:90,
  sf_block:55, sf_concrete:70, sf_tarmac:55, sf_stone:40, sf_imprint:60, sf_porcelain:65, sf_deck:35,
  sandBag:5.49, sandCover:10, sandRate:80, sandMarkup:20,
  groutBag:45, groutCover:20, groutRate:20, groutMarkup:20,
  // render soft wash: measured jobs at swRate £/m² for the first swBand m², then swRate2 £/m² for the rest; standard properties at a
  // set price (swP_*), with the usual render area (swA_*) used to plan time and chemicals
  swRate:6.5, swBand:50, swRate2:3.4, swSpeed:25, swSetupTime:0.75, swChem:0.20,
  swP_T2:290, swP_T3:395, swP_S2:480, swP_S3:650, swP_D2:630, swP_D3:870, swP_B:410,
  swA_T2:45, swA_T3:70, swA_S2:95, swA_S3:145, swA_D2:140, swA_D3:210, swA_B:75,
  // solar panels: £ a panel (+ heavy soiling £ a panel, + three storey %), a minimum; time: set-up hours plus minutes a panel
  solarRate:8, solarMin:70, solarHeavy:3, solar3Up:25, solarSetup:0.25, solarMins:4, solarMins1:2.5, solarWater:4,
  chemLabour:0.50, chemApp:200,
  gutRate:3.00, gutRate3:4.00, gutMin:60, guard:8, fascia:4, gutSpeed:40, gutSpeed3:28, fasSpeed:25, gutSetup:0.25,
  perWin:1.5, priceT:13, priceS:15, priceD:20, stdT:8, stdS:10, stdD:14, sillT:5, sillS:8, sillD:12,
  firstClean:50, winMins:1.5, winSetup:8, waterPerWin:3, waterCost:0.07,
  scrape:6, lpw:5, steepUp:20, mossModUp:10, mossHeavyUp:25, scrapeRate:12, lpwRate:25, roofSetup:0.5,
  towerDay:50, towerErect:0.75, towerDismantle:0.5, dayHours:7.5,
  freeMiles:10, perMile:1.00, roadFactor:1.3, avgMph:28, vanMpg:32, rigLph:2.5,
  minRes:40, minCom:150, rams:40, ooh:25, vat:20,
  cx_hose:0.5, cx_water:0.5, cx_steps:0.25, cx_move:0.5, cx_weeds:0.75, cx_stain:0.5, cx_narrow:0.25, cx_parking:0.25,
  cx_gtCons:0.25, cx_gtHeavy:0.5, cx_ind:1, cx_bar:0.5,
  chems:[
    {id:'c1',name:'Patio pre-treat (TBC)',cost:0,cover:10,markup:0},
    {id:'c2',name:'Roof biocide (TBC)',cost:0,cover:10,markup:0},
    {id:'c3',name:'Post-treat / algae inhibitor (TBC)',cost:0,cover:10,markup:0}
  ]
};
// standard properties for render soft wash: [key, name]
const SW_TYPES = [['T2','Terrace, 2 storey'],['T3','Terrace, 3 storey'],['S2','Semi-detached, 2 storey'],['S3','Semi-detached, 3 storey'],['D2','Detached, 2 storey'],['D3','Detached, 3 storey'],['B','Bungalow']];
const RATE_GROUPS = [
  ['Follow-ups',[['fuFirst','First follow-up, days after sending'],['fuAgain','Then follow up again every (days)']]],
  ['Labour & margin',[['labour','Ancillary labour charged £/hr per worker'],['labourPaid','Labour paid £/hr per worker'],['targetMargin','Target margin %'],['dayHours','Working day (hours)'],['minRes','Minimum charge, residential £ (not windows-only jobs)'],['minCom','Minimum charge, commercial £'],['vat','VAT %']]],
  ['Travel & fuel',[['freeMiles','Free travel radius (miles)'],['perMile','Travel charge £/mile beyond radius'],['roadFactor','Road distance factor'],['avgMph','Average travel speed mph'],['vanMpg','Van mpg (Transit Custom)'],['rigLph','Pressure washer petrol L/hr']]],
  ['Pressure washing',[['pwRate','Wash & slurry £/m²'],['heavySoil','Heavy soiling uplift £/m²'],['pwMin','Pressure washing minimum £'],['pwSetupTime','Set-up & pack-down time (h, not billed)'],['sf_block','Block paving m²/hr'],['sf_concrete','Concrete m²/hr'],['sf_tarmac','Tarmac m²/hr'],['sf_stone','Natural stone m²/hr'],['sf_imprint','Imprinted concrete m²/hr'],['sf_porcelain','Porcelain m²/hr'],['sf_deck','Decking m²/hr']]],
  ['Sand',[['sandBag','Kiln sand 25kg bag £'],['sandCover','m² per bag (refill)'],['sandRate','Sand brushing m²/hr per worker'],['sandMarkup','Sand markup %']]],
  ['Patio grout',[['groutBag','Patio grout 14kg tub £'],['groutCover','m² per tub'],['groutRate','Grouting m²/hr per worker'],['groutMarkup','Grout markup %']]],
  ['Render soft wash',[['swRate','Measured £/m², first band'],['swBand','First band (m²)'],['swRate2','Measured £/m² over the first band'],
    ...SW_TYPES.map(([k,l])=>['swP_'+k, l+' £']), ...SW_TYPES.map(([k,l])=>['swA_'+k, l+': render m² (time & chemicals)']),
    ['swSpeed','Soft wash m²/hr per worker'],['swSetupTime','Set-up & pack-down (h, not billed)'],['swChem','Chemical cost £/m² (not charged on top)']]],
  ['Solar panels',[['solarRate','Per panel £'],['solarMin','Solar panel minimum £'],['solarHeavy','Heavy soiling £ per panel extra'],['solar3Up','Three storey uplift %'],['solarSetup','Set-up & pack-down (h, not billed)'],['solarMins','Minutes per panel (2 storey)'],['solarMins1','Minutes per panel (ground / single storey)'],['solarWater','Pure water per panel (L)']]],
  ['Gutters',[['gutRate','Survey & clear £/m (1–2 storey)'],['gutRate3','Survey & clear £/m (3 storey)'],['gutMin','Gutter minimum £'],['guard','Downpipe guard £ each'],['fascia','Fascia & soffit £/m'],['gutSetup','Set-up & pack-down (h, billed)'],['gutSpeed','Clear speed m/hr (1–2 storey)'],['gutSpeed3','Clear speed m/hr (3 storey)'],['fasSpeed','Fascia speed m/hr']]],
  ['Windows',[['perWin','Per window £'],['priceT','Terrace £'],['priceS','Semi £'],['priceD','Detached £'],['stdT','Windows in std terrace'],['stdS','Windows in std semi'],['stdD','Windows in std detached'],['sillT','Sills & doors, terrace £'],['sillS','Sills & doors, semi £'],['sillD','Sills & doors, detached £'],['firstClean','First clean uplift %'],['winMins','Minutes per window'],['winSetup','Set-up minutes (not billed)'],['waterPerWin','Litres per window'],['waterCost','Pure water £/litre']]],
  ['Roof',[['scrape','Scraping £/m²'],['lpw','Low pressure wash £/m²'],['steepUp','Steep pitch uplift %'],['mossModUp','Moderate moss uplift %'],['mossHeavyUp','Heavy moss uplift %'],['roofSetup','Set-up & pack-down (h, billed)'],['scrapeRate','Scraping m²/hr per worker'],['lpwRate','LP wash m²/hr'],['towerDay','Scaffold tower £/day'],['towerErect','Tower erect (h per position)'],['towerDismantle','Tower dismantle (h per position)']]],
  ['Ancillary time (hours)',[['cx_hose','Long hose/reel run'],['cx_water','No outside tap'],['cx_steps','Steps / slopes'],['cx_move','Moving cars / furniture'],['cx_weeds','Heavy weeds'],['cx_stain','Oil / rust / gum spots'],['cx_narrow','Narrow side access'],['cx_parking','Restricted parking'],['cx_gtCons','Gutters over conservatory'],['cx_gtHeavy','Heavy gutter blockage'],['cx_ind','Site induction'],['cx_bar','Barriers / pedestrians']]]
];
const SURF = {block:['Block paving','sf_block',1],concrete:['Concrete','sf_concrete',0],tarmac:['Tarmac','sf_tarmac',0],stone:['Natural stone / Indian sandstone','sf_stone',1],imprint:['Imprinted concrete','sf_imprint',0],porcelain:['Porcelain','sf_porcelain',1],deck:['Decking','sf_deck',0]};
// discount fields on each quote section: [field key, which quote group it comes off]
const DISC = [['Pw', n=>n==='Pressure washing'], ['Gt', n=>n==='Gutters'], ['Wn', n=>n.startsWith('Windows')], ['Rf', n=>n==='Roof cleaning'], ['Sw', n=>n==='Render soft wash'], ['Sp', n=>n==='Solar panels'], ['Cx', n=>n==='Access & site conditions']];
const CX = [
  ['cx_hose','Hose / reel run over 30 m from van'],['cx_parking','Restricted parking / unloading'],['cx_narrow','Narrow or gated side access'],['cx_steps','Steps, slopes or levels'],
  ['cx_move','Cars, furniture or pots to move'],['cx_weeds','Heavy weeds to remove first'],['cx_stain','Oil, rust or gum spot treatment'],['cx_water','No outside tap (bring water)']
];
const WIN_NAMES = {T:'Terrace',S:'Semi-detached',D:'Detached'};
const BASE = {name:'26 Anlaby Park Road South, HU4 7BJ', lat:53.726587, lng:-0.416505};
const $ = id => document.getElementById(id);
const gbp = n => (n<0?'-':'') + '£' + Math.abs(Math.round(n*100)/100).toLocaleString('en-GB',{minimumFractionDigits:2,maximumFractionDigits:2});
const num = id => { const v = parseFloat($(id).value); return isNaN(v) ? 0 : v; };
const esc = s => String(s??'').replace(/[&<>"]/g, c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;'}[c]));
const normPc = s => String(s||'').toUpperCase().replace(/[^A-Z0-9]/g,'');
const fmtPc = s => { const n = normPc(s); return n.length>=5 ? n.slice(0,-3)+' '+n.slice(-3) : n; };

const COST_KEYS = ['labourPaid','targetMargin','sandBag','sandMarkup','groutBag','groutMarkup','vanMpg','rigLph','waterCost','swChem'];
const clone = x => JSON.parse(JSON.stringify(x));
let R = clone(DEF), ROLE = null, ME = null, ratesDirty = false, removedChems = [];
// Price list changes save themselves a moment after you stop typing (and straight away if the app is closed or hidden).
// What the server last told us. Saves send only fields that differ from this, so a phone left open
// with an old price list can never put old values back over changes made on another device.
let baseline = {rates:{}, chems:{}}, pbOffline = false;
const CHEM_F = ['name','cost','cover','markup','app'];
const chemDb = r => { const o = Object.assign({}, r); if('app' in o){ o.app_rate = o.app; delete o.app; } return o; };
function chemRow(c, i){ return {id:c.id, name:c.name||'Chemical', cost:+c.cost||0, cover:+c.cover||1, markup:+c.markup||0, app:c.app>0?+c.app:null, sort:i}; }
function markBaseline(){
  baseline = {rates:{}, chems:{}};
  Object.keys(DEF).forEach(k=>{ if(k!=='chems') baseline.rates[k] = R[k]; });
  R.chems.forEach((c,i)=> baseline.chems[c.id] = chemRow(c,i));
}
let lastPBLoad = 0, saveTimer = null, saving = null, saveAgain = false;
function markRatesDirty(){
  ratesDirty = true; const b=$('saveRates'); if(b) b.disabled = false;
  rateStatus('Unsaved changes…', '');
  clearTimeout(saveTimer); saveTimer = setTimeout(()=>saveRatesNow(), 1500);
}

let ctype = 'res';
// RAMS starts unticked on window-only commercial quotes and ticked for other commercial work, until someone ticks/unticks it
let ramsTouched = false;
function autoRams(){
  if(ramsTouched) return;
  const on = id => $(id) && $(id).checked;
  const windowsOnly = on('on-wn') && !on('on-pw') && !on('on-gt') && !on('on-rf') && !on('on-sw') && !on('on-sp');
  $('coRams').checked = !windowsOnly;
}
let rfChems = null; // roof chemical treatments (null = not chosen yet, defaults to the usual roof biocide)
// Roof sections: each priced on its own line (name, roof area, pitch, covering, method)
const RF_PITCH = {flat:'Flat', low:'Low', std:'Standard', steep:'Steep'};
const RF_COVER = {concrete:'Concrete tile', clay:'Clay tile', slate:'Slate', flat:'Flat / felt / membrane', other:'Other'};
const RF_METHOD = {scrape:'Scrape & moss removal', lpw:'Low pressure wash', both:'Scrape + low pressure wash'};
const newRf = (n) => ({name: n===1 ? 'Main roof' : 'Roof section '+n, sqm:0, pitch:'std', cover:'concrete', method:'scrape'});
let rfRows = [Object.assign(newRf(1), {sqm:70})];
let pwRows = [{name:'Driveway',surf:'block',sqm:0,soil:'normal',sand:true,chems:[]}];
// Render soft wash measured areas: width × height × how many, less openings (windows, doors). In "standard property" mode they are extras
// on top of the set price (gate posts, garden walls); in "measured job" mode they are the whole job.
const newSw = n => ({name: n===1 ? 'Front elevation' : 'Area '+n, w:0, h:0, qty:1, less:0});
let swRows = [];
const swM2 = r => Math.max(0, round2((+r.w||0)*(+r.h||0)*Math.max(0, +r.qty||0) - (+r.less||0)));

/* ---------- postcode data ---------- */
let PC = null; const pcCache = {};
let loc = null; // {pc, lat, lng}
fetch('postcodes.json').then(r=>r.json()).then(d=>{ PC = d; resolvePc(); render(); }).catch(()=>{ $('locBox').innerHTML = '<span class="chip off">Postcode list did not load. Enter miles manually.</span>'; });
function outward(o){
  if(!PC || !PC.pc[o]) return null;
  if(pcCache[o]) return pcCache[o];
  const m = {}; PC.pc[o].split(';').forEach(e=>{ if(!e) return; const i=e.slice(0,3); const [a,b]=e.slice(3).split(','); m[i]=[PC.base[0]+(+a)/1e4, PC.base[1]+(+b)/1e4]; });
  return pcCache[o]=m;
}
function lookupPc(s){ const n = normPc(s); if(n.length<5) return null; const o=n.slice(0,-3), i=n.slice(-3); const m=outward(o); return m && m[i] ? {pc:o+' '+i, lat:m[i][0], lng:m[i][1]} : null; }
function resolvePc(){ loc = lookupPc($('pc').value); }
function haversine(a,b,c,d){ const p=Math.PI/180, R0=3958.8; const x=Math.sin((c-a)*p/2)**2+Math.cos(a*p)*Math.cos(c*p)*Math.sin((d-b)*p/2)**2; return 2*R0*Math.asin(Math.sqrt(x)); }
function travel(){
  const ov = num('milesOv');
  if(ov>0) return {miles:ov, src:'manual'};
  if(loc) return {miles: Math.round(haversine(BASE.lat,BASE.lng,loc.lat,loc.lng)*R.roadFactor*10)/10, src:'pc'};
  return {miles:0, src:'none'};
}

let addresses = [], quotes = [], staff = [];
let fuel = {diesel:1.992, petrol:1.741, date:'2026-10-26', source:'starting price'};
function showFuel(){
  if(!fuel || !fuel.date) return;
  const d = new Date(fuel.date).toLocaleDateString('en-GB',{day:'numeric',month:'short',year:'numeric'});
  const st = fuel.status;
  let t = fuel.auto ? `Updated automatically each morning: ${d}, ${fuel.source}. Anything you type here is replaced at the next morning update.`
                    : `Last set ${d} (${fuel.source||'admin'}). Updates automatically each morning once the daily fuel job is running.`;
  if(st && st.ok===false) t += ` Last automatic update failed (${new Date(st.at).toLocaleString('en-GB',{day:'numeric',month:'short',hour:'2-digit',minute:'2-digit'})}): ${st.message}`;
  $('fuelSrc').textContent = t;
  $('fuelSrc').className = (st && st.ok===false) ? 'note w' : 'hint';
}

/* suggestion dropdowns */
function suggest(input, box, itemsFn){
  let act = -1, items = [];
  const close = ()=>{ box.hidden = true; act = -1; };
  const draw = ()=>{
    items = itemsFn(input.value);
    if(!items.length || document.activeElement!==input){ close(); return; }
    box.innerHTML = items.map((it,i)=>`<button type="button" data-k="${i}" class="${i===act?'act':''}"><b>${esc(it.label)}</b>${it.sub?`<small>${esc(it.sub)}</small>`:''}</button>`).join('');
    box.hidden = false;
  };
  input.addEventListener('input', ()=>{ act=-1; draw(); });
  input.addEventListener('focus', draw);
  input.addEventListener('blur', ()=> setTimeout(close, 180));
  input.addEventListener('keydown', e=>{
    if(box.hidden) return;
    if(e.key==='ArrowDown'){ act=Math.min(items.length-1,act+1); draw(); e.preventDefault(); }
    else if(e.key==='ArrowUp'){ act=Math.max(0,act-1); draw(); e.preventDefault(); }
    else if(e.key==='Enter' && act>=0){ items[act].pick(); close(); e.preventDefault(); }
    else if(e.key==='Escape') close();
  });
  box.addEventListener('mousedown', e=>{ const b=e.target.closest('button'); if(!b) return; e.preventDefault(); items[+b.dataset.k].pick(); close(); });
}
function pickAddress(a){
  $('addr').value = a.line||''; $('pc').value = a.postcode||''; $('cust').value = a.customer||''; $('phone').value = a.phone||''; $('email').value = a.email||''; $('jobNotes').value = a.notes||'';
  resolvePc(); render();
}
const PC_LIKE = /^[A-Za-z]{1,2}\d[A-Za-z\d]?\s*(\d[A-Za-z]{0,2})?$/;
function setPostcode(c, fromAddr){
  $('pc').value = c; resolvePc();
  if(fromAddr){ $('addr').value = ''; $('addr').placeholder = `House number and street, ${c}`; $('addr').focus(); }
  render();
}
suggest($('addr'), $('addrSugg'), q=>{
  const t = q.trim(); if(t.length<2) return [];
  const tl = t.toLowerCase();
  const saved = addresses.filter(a=>[a.line,a.postcode,a.customer,a.email].join(' ').toLowerCase().includes(tl) || (PC_LIKE.test(t) && normPc(a.postcode).startsWith(normPc(t)))).slice(0,6)
    .map(a=>({label:a.line, sub:`${a.postcode||''}${a.customer?' · '+a.customer:''}${a.lastQuoted?' · last quoted '+new Date(a.lastQuoted).toLocaleDateString('en-GB'):''}`, pick:()=>pickAddress(a)}));
  if(!PC_LIKE.test(t)) return saved;
  return [...saved, ...pcItems(t, $('addr'), true)];
});
suggest($('pc'), $('pcSugg'), q=>{
  const n = normPc(q); if(n.length<2) return [];
  const saved = addresses.filter(a=>normPc(a.postcode).startsWith(n)).slice(0,4).map(a=>({label:a.line, sub:`Saved · ${a.postcode}${a.customer?' · '+a.customer:''}`, pick:()=>pickAddress(a)}));
  return [...saved, ...pcItems(q, $('pc'), false)];
});
function pcItems(q, input, fromAddr){
  const n = normPc(q); if(n.length<2 || !PC) return [];
  let codes = [];
  const outs = Object.keys(PC.pc);
  const exactOut = outs.filter(o=>n.startsWith(o) && n.length>o.length);
  if(exactOut.length){
    exactOut.forEach(o=>{ const inw = n.slice(o.length); const m = outward(o); Object.keys(m).filter(i=>i.startsWith(inw)).slice(0,8).forEach(i=>codes.push(o+' '+i)); });
  }
  if(!codes.length) codes = outs.filter(o=>o.startsWith(n)).sort((a,b)=>a.length-b.length||a.localeCompare(b,undefined,{numeric:true})).slice(0,8).map(o=>o+' …');
  return codes.slice(0,8).map(c=>{
    if(c.endsWith('…')) return {label:c.replace(' …',''), sub:'Postcode district · keep typing', pick:()=>{ input.value = c.replace(' …','')+' '; input.focus(); setTimeout(()=>input.dispatchEvent(new Event('input')),0); }};
    const l = lookupPc(c); const mi = l ? haversine(BASE.lat,BASE.lng,l.lat,l.lng)*R.roadFactor : 0;
    return {label:c, sub:`Postcode · approx ${mi.toFixed(1)} miles from base`, pick:()=>setPostcode(c, fromAddr)};
  });
}
// a full postcode typed at the end of the address moves into the postcode box
$('addr').addEventListener('blur', ()=>{
  const v = $('addr').value; const m = v.match(/[,\s]*([A-Za-z]{1,2}\d[A-Za-z\d]?\s*\d[A-Za-z]{2})\s*$/);
  if(m && lookupPc(m[1])){ $('addr').value = v.slice(0, m.index).trim(); setPostcode(fmtPc(m[1]), false); }
});

/* ---------- rendering of editable bits ---------- */
function renderRates(){
  if(ROLE!=='admin'){ document.querySelectorAll('[data-r]').forEach(el=> el.textContent = R[el.dataset.r] ?? ''); return; }
  const box = $('ratesBox'); box.innerHTML = '';
  RATE_GROUPS.forEach(([g, items])=>{
    const sec = document.createElement('section'); sec.className = 'card';
    sec.innerHTML = `<h2>${esc(g)}</h2><div class="svc-body"><div class="rgrid">${items.map(([k,l])=>`<label class="f">${l}<input type="number" step="any" id="r_${k}" data-rk="${k}" value="${R[k]}"></label>`).join('')}</div></div>`;
    box.appendChild(sec);
  });
  renderChems();
  document.querySelectorAll('[data-r]').forEach(el=> el.textContent = R[el.dataset.r]);
}
function renderChems(){
  const dA = $('r_chemApp'); if(dA && document.activeElement!==dA) dA.value = R.chemApp;
  $('chemBody').innerHTML = R.chems.map((c,i)=>`<tr>
    <td><input id="ch_n_${c.id}" data-ci="${i}" data-cf="name" value="${esc(c.name)}"></td>
    <td><input id="ch_c_${c.id}" type="number" step="any" data-ci="${i}" data-cf="cost" value="${c.cost}"></td>
    <td><input id="ch_v_${c.id}" type="number" step="any" data-ci="${i}" data-cf="cover" value="${c.cover}"></td>
    <td><input id="ch_m_${c.id}" type="number" step="any" data-ci="${i}" data-cf="markup" value="${c.markup}"></td>
    <td><input id="ch_a_${c.id}" type="number" step="any" min="1" data-ci="${i}" data-cf="app" value="${c.app>0?c.app:''}" placeholder="${R.chemApp}"></td>
    <td><button class="btn sm" type="button" data-delchem="${i}">Remove</button></td></tr>`).join('');
  refreshChemSelects();
}
// ---- chemical treatments: any number per area / roof ----
function normRow(r){ if(!Array.isArray(r.chems)) r.chems = r.chem ? [r.chem] : []; delete r.chem; return r; }
function chemList(key){
  if(key==='rf'){ if(rfChems===null) rfChems = R.chems.some(c=>c.id==='c2') ? ['c2'] : []; return rfChems; }
  const r = pwRows[+key.slice(3)]; return r ? normRow(r).chems : [];
}
function chemPicker(key, label){
  const list = chemList(key).filter(id=>R.chems.some(c=>c.id===id));
  const left = R.chems.filter(c=>!list.includes(c.id));
  const chips = list.map(id=>{ const c = R.chems.find(x=>x.id===id); return `<span class="chchip">${esc(c.name)}<button type="button" data-rmchem="${key}|${id}" aria-label="Remove ${esc(c.name)}">×</button></span>`; }).join('');
  const add = left.length ? `<select data-addchem="${key}" aria-label="Add a chemical treatment"><option value="">${list.length?'+ Add another':'+ Add treatment'}</option>${left.map(c=>`<option value="${c.id}">${esc(c.name)}</option>`).join('')}</select>` : '';
  return `<div class="f chemf"><span>${label}</span><div class="chpick">${chips}${add || (list.length?'':'<small class="hint">No chemicals set up yet.</small>')}</div></div>`;
}
function renderRfChem(){ const b = $('rfChemBox'); if(b) b.outerHTML = chemPicker('rf', 'Chemical treatments').replace('<div class="f chemf">', '<div class="f chemf" id="rfChemBox">'); }
function refreshChemSelects(){ renderPw(); }
function renderRf(){
  const box = $('rfRows'); if(!box) return;
  const opts = (map, cur) => Object.entries(map).map(([k,v])=>`<option value="${k}" ${k===cur?'selected':''}>${v}</option>`).join('');
  box.innerHTML = rfRows.map((r,i)=>`<div class="arow">
    <label class="f">Section<input id="rf_n_${i}" data-ri="${i}" data-rf="name" value="${esc(r.name)}"></label>
    <label class="f">Roof area (m²)<input id="rf_q_${i}" type="number" min="0" data-ri="${i}" data-rf="sqm" value="${r.sqm}"></label>
    <label class="f">Pitch<select id="rf_p_${i}" data-ri="${i}" data-rf="pitch">${opts(RF_PITCH, r.pitch)}</select></label>
    <label class="f">Covering<select id="rf_c_${i}" data-ri="${i}" data-rf="cover">${opts(RF_COVER, r.cover)}</select></label>
    <label class="f">Method<select id="rf_m_${i}" data-ri="${i}" data-rf="method">${opts(RF_METHOD, r.method)}</select></label>
    ${rfRows.length>1 ? `<button class="btn sm rm" type="button" data-rmrf="${i}">Remove</button>` : ''}</div>`).join('') || '<p class="hint">No roof sections yet.</p>';
}
function renderPw(){
  $('pwRows').innerHTML = pwRows.map((r,i)=>`<div class="arow">
    <label class="f">Area<input id="pw_n_${i}" data-i="${i}" data-f="name" value="${esc(r.name)}"></label>
    <label class="f">Surface<select id="pw_s_${i}" data-i="${i}" data-f="surf">${Object.entries(SURF).map(([k,v])=>`<option value="${k}" ${k===r.surf?'selected':''}>${v[0]}</option>`).join('')}</select></label>
    <label class="f">Size (m²)<span class="inrow"><input id="pw_q_${i}" type="number" min="0" data-i="${i}" data-f="sqm" value="${r.sqm}"><button class="btn sm measure-only" type="button" data-measure="pw:${i}">Measure</button></span></label>
    <label class="f">Soiling<select id="pw_o_${i}" data-i="${i}" data-f="soil">${['light','normal','heavy'].map(v=>`<option value="${v}" ${v===r.soil?'selected':''}>${v[0].toUpperCase()+v.slice(1)}</option>`).join('')}</select></label>
    ${chemPicker('pw:'+i, 'Chemical treatments')}
    <label class="ck" style="align-self:center"><input type="checkbox" id="pw_d_${i}" data-i="${i}" data-f="sand" ${r.sand?'checked':''}>Re-sand joints</label>
    <label class="ck" style="align-self:center"><input type="checkbox" id="pw_g_${i}" data-i="${i}" data-f="grout" ${r.grout?'checked':''}>Re-grout patio</label>
    <button class="btn sm rm" type="button" data-rmpw="${i}">Remove</button></div>`).join('') || '<p class="hint">No areas yet.</p>';
  renderRfChem();
}
function renderSw(){
  const box = $('swRows'); if(!box) return;
  const meas = $('swMode').value==='measured', ts = $('swType'), cur = ts.value || 'S2';
  ts.innerHTML = SW_TYPES.map(([k,l])=>`<option value="${k}" ${k===cur?'selected':''}>${l} · ${gbp(+R['swP_'+k]||0)}</option>`).join('');
  $('swStdBox').hidden = meas;
  $('swRowsHead').textContent = meas ? 'Areas to clean' : 'Extra areas (gate posts, garden walls, outbuildings)';
  $('addSw').textContent = meas ? '+ Add area' : '+ Add extra area';
  box.innerHTML = swRows.map((r,i)=>`<div class="arow">
    <label class="f">Area<input id="sw_n_${i}" data-si="${i}" data-sw="name" value="${esc(r.name)}"></label>
    <label class="f">Width (m)<input id="sw_w_${i}" type="number" min="0" step="0.1" inputmode="decimal" data-si="${i}" data-sw="w" value="${r.w}"></label>
    <label class="f">Height (m)<input id="sw_h_${i}" type="number" min="0" step="0.1" inputmode="decimal" data-si="${i}" data-sw="h" value="${r.h}"></label>
    <label class="f">How many<input id="sw_q_${i}" type="number" min="1" step="1" inputmode="numeric" data-si="${i}" data-sw="qty" value="${r.qty}"></label>
    <label class="f">Less openings (m²)<input id="sw_l_${i}" type="number" min="0" step="0.5" inputmode="decimal" data-si="${i}" data-sw="less" value="${r.less}"></label>
    <label class="f">Total (m²)<input id="sw_m_${i}" readonly tabindex="-1" value="${swM2(r)}"></label>
    <button class="btn sm rm" type="button" data-rmsw="${i}">Remove</button></div>`).join('') || `<p class="hint">${meas ? 'No areas yet.' : 'None. Add any extra render to clean, such as gate posts.'}</p>`;
}
function renderCx(){
  $('cxList').innerHTML = CX.map(([k,l])=>`<label class="ck"><input type="checkbox" id="${k}" data-cx="${k}">${l} <small>+<span data-r="${k}">${R[k]}</span>h</small></label>`).join('');
}
function syncSvc(){ document.querySelectorAll('.svc').forEach(s=>{ s.closest('section').querySelector('.svc-body').hidden = !s.checked; }); }

/* ---------- calculation ---------- */
const TASKW = {wSetup:'Set-up & pack-down', wCx:'Access extras', wTower:'Scaffold tower', wPw:'Pressure washing', wGt:'Gutters', wWn:'Windows', wRf:'Roof cleaning', wSw:'Render soft wash', wSp:'Solar panels'};
/* ---------- price lock ----------
   Every save remembers the selling prices used (state.pricedWith). Once a quote is no longer a draft
   (sent, accepted or declined) it keeps those selling prices; costs (wages, fuel, sand and chemical
   costs) always use today's figures, so only the profit moves. "Update to current prices" reprices it. */
let pricing = {status:'draft', snap:null, current:false};
function priceSnap(){
  const rates = {};
  Object.keys(R).forEach(k=>{ if(k!=='chems' && k!=='sandBagSell' && k!=='groutBagSell' && !COST_KEYS.includes(k)) rates[k] = R[k]; });
  return { at:new Date().toISOString(), rates,
    sandBagSell: R.sandBagSell!=null ? R.sandBagSell : (R.sandBag||0)*(1+(R.sandMarkup||0)/100),
    groutBagSell: groutSell(R),
    chems: R.chems.map(c=>({id:c.id, name:c.name, cover:c.cover, app:c.app, sell: c.sell!=null ? c.sell : (c.cost||0)*(1+(c.markup||0)/100)})) };
}
function groutSell(X){ return X.groutBagSell!=null ? X.groutBagSell : (X.groutBag!=null ? X.groutBag : DEF.groutBag)*(1+(X.groutMarkup!=null ? X.groutMarkup : DEF.groutMarkup)/100); }
const isLocked = () => !!pricing.snap && pricing.status!=='draft' && !pricing.current;
function lockedRates(){
  const s = pricing.snap, L = Object.assign({}, R, s.rates);
  L.sandBagSell = s.sandBagSell;
  L.groutBagSell = s.groutBagSell!=null ? s.groutBagSell : groutSell(R);   // quotes priced before grout existed use today's price
  L.chems = s.chems.map(c=>{ const now = R.chems.find(x=>x.id===c.id) || {}; return Object.assign({}, now, c, {cost: now.cost||0, markup: now.markup||0}); });
  R.chems.forEach(c=>{ if(!L.chems.some(x=>x.id===c.id)) L.chems.push(c); });
  return L;
}
function calc(){
  autoRams();
  if(!isLocked()) return calcNow();
  const keep = R; R = lockedRates();
  try{ return calcNow(); } finally { R = keep; }
}
function calcNow(){
  const crew = Math.max(1, Math.round(num('workers')));
  const L = R.labour;
  const o = {groups:[], tasks:[], rigH:0, setupT:0, crew, cost:{sand:0, grout:0, chem:0, water:0}, warn:[], notes:[], mats:[]};   // mats: materials and kit the job needs
  const want = (id, def) => {
    const raw = String($(id).value).trim(); const v = raw==='' ? def : Math.max(1, Math.round(+raw)||1);
    if(v>crew) o.warn.push(['w', id==='wTower' ? `The scaffold tower needs ${v} people to put up and take down (PASMA guidance) but the crew is ${crew}.` : `${TASKW[id]} is set to ${v} people but the crew is ${crew}. Planned with ${crew}.`]);
    return Math.min(v, crew);
  };
  const grp = name => { const g={name,lines:[]}; o.groups.push(g); return g; };
  const line = (g,label,amt,detail='') => { if(!amt) return null; const l = {label,amt,detail}; g.lines.push(l); return l; };
  // hide a line from the customer and spread its price over the given service lines (default: the group's first line)
  const hide = (l, targets, name) => { if(l){ l.fold = true; l.foldTo = (targets||[]).filter(Boolean); l.foldName = name || l.label.toLowerCase(); } return l; };
  const bill = (g,label,h,w,fold) => { if(!(h>0)) return null; const l = line(g,label,h*w*L,`${+h.toFixed(2)}h × ${w} worker${w>1?'s':''} × ${gbp(L)}`); if(fold) hide(l, null, 'set-up & pack-down'); return l; };
  const task = (id,label,dur,w,pri,after=[]) => { if(dur>0.0001) o.tasks.push({id,label,dur,w,pri,after}); };
  const chemCharge = (g, id, area, what) => {
    const c = R.chems.find(x=>x.id===id); if(!c || !area) return 0;
    const litres = area / (c.cover||1);
    const mat = litres * (c.cost||0);
    o.cost.chem += mat;
    o.mats.push({group:g.name, name:c.name, qty:Math.round(litres*10)/10, unit:'L', cost:round2(mat), use:what});
    const sell = c.sell!=null ? litres*c.sell : mat*(1+(c.markup||0)/100);
    const rate = c.app>0 ? c.app : R.chemApp, hrs = area / rate;
    line(g, `${c.name}: ${what}`, sell + hrs*R.labour, `${litres.toFixed(1)} L over ${area} m² + application ${hrs.toFixed(2)}h (${area} m² at ${rate} m²/hr) × ${gbp(R.labour)}`);
    if(!(c.sell||c.cost)) o.warn.push(['w', ROLE==='admin' ? `${c.name} has no price yet. Add it under Admin → Chemicals.` : `${c.name} has no price yet. Ask for it to be added before sending this quote.`]);
    return hrs; // worker-hours
  };
  const wSet = want('wSetup', crew), wCx = want('wCx', crew);

  // Pressure washing
  if($('on-pw').checked && pwRows.some(r=>+r.sqm>0)){
    const g = grp('Pressure washing');
    const w = want('wPw', crew);
    o.setupT += R.pwSetupTime;
    bill(g, 'Set-up & pack-down', R.pwSetup, wSet, true);
    let washSum = 0, rig = 0, wh = 0;
    pwRows.forEach(r=>{
      const s = SURF[r.surf]; const sqm = +r.sqm||0; if(!sqm) return;
      let t = sqm / R[s[1]];
      const wl = line(g, `${r.name}: ${s[0]} wash & slurry removal`, sqm*R.pwRate, `${sqm} m² × ${gbp(R.pwRate)}`); washSum += sqm*R.pwRate;
      if(r.soil==='heavy'){ t *= 1.35; hide(line(g, `${r.name}: heavy soiling`, sqm*R.heavySoil, `${sqm} m² × ${gbp(R.heavySoil)}`), [wl], 'heavy soiling'); washSum += sqm*R.heavySoil; }
      rig += t;
      if(r.sand){
        const bags = Math.ceil(sqm / R.sandCover); const matc = bags*(R.sandBag||0); const sellBag = R.sandBagSell!=null ? R.sandBagSell : (R.sandBag||0)*(1+(R.sandMarkup||0)/100); const sH = sqm/R.sandRate;
        o.cost.sand += matc; wh += sH;
        o.mats.push({group:g.name, name:'Kiln-dried sand (25 kg bags)', qty:bags, unit:'bags', cost:round2(matc), use:r.name});
        line(g, `${r.name}: kiln sand re-fill`, bags*sellBag + sH*L, `${bags} × 25kg bags at ${gbp(sellBag)} + ${sH.toFixed(1)}h brushing in`);
        if(!s[2]) o.warn.push(['w', `${r.name}: re-sanding is unusual on ${s[0].toLowerCase()}. Check it has sanded joints.`]);
      }
      if(r.grout){
        // brush-in patio grout after the wash: whole tubs (an opened tub doesn't keep), labour at the ancillary rate
        const cover = R.groutCover || DEF.groutCover, bags = Math.ceil(sqm / cover), costBag = R.groutBag!=null ? R.groutBag : DEF.groutBag;
        const matc = bags*costBag, sellBag = groutSell(R), gH = sqm/(R.groutRate || DEF.groutRate);
        o.cost.grout += matc; wh += gH;
        o.mats.push({group:g.name, name:'Patio grout (14 kg tubs)', qty:bags, unit:'tubs', cost:round2(matc), use:r.name});
        line(g, `${r.name}: re-grout joints`, bags*sellBag + gH*L, `${bags} × 14kg tub${bags>1?'s':''} at ${gbp(sellBag)} (${cover} m² each) + ${gH.toFixed(1)}h grouting`);
        if(!['stone','porcelain','concrete'].includes(r.surf)) o.warn.push(['w', `${r.name}: re-grouting is for patio slabs. ${s[0]} ${r.surf==='block' ? 'has sanded joints: use re-sand instead.' : 'doesn\'t usually have grouted joints.'}`]);
        if(r.sand) o.warn.push(['w', `${r.name}: both re-sand and re-grout are ticked. Joints are usually one or the other.`]);
      }
      normRow(r).chems.forEach(id=>{ wh += chemCharge(g, id, sqm, r.name); });
      if(r.surf==='tarmac') o.notes.push('Tarmac is washed at reduced pressure to avoid lifting the surface.');
      if(r.surf==='imprint') o.notes.push('Imprinted concrete may need resealing after cleaning; quoted separately on request.');
    });
    o.rigH += rig;
    task('pw', 'Pressure washing', rig + wh/w, w, 3);
    if(washSum>0 && washSum<R.pwMin) line(g, 'Minimum pressure washing charge', R.pwMin-washSum, `Wash total ${gbp(washSum)} topped up to ${gbp(R.pwMin)}`);
    if($('cx_water').checked) o.warn.push(['b','No outside tap: the rig uses about 21 L/min and the 240 L buffer tank lasts roughly 11 minutes. Arrange water before booking.']);
  }

  // Solar panels: £ a panel (heavy soiling and three storeys cost more), with a minimum; cleaned with the water-fed pole
  if($('on-sp').checked){
    const g = grp('Solar panels');
    const n = Math.max(0, Math.round(num('spN'))), st = +$('spSt').value || 2, heavy = $('spSoil').value==='heavy';
    const D = k => R[k]!=null ? +R[k] : DEF[k];
    if(n){
      const w = want('wSp', crew);
      const up = st>=3 ? 1 + D('solar3Up')/100 : 1, each = (D('solarRate') + (heavy ? D('solarHeavy') : 0)) * up, base = n*each, min = D('solarMin');
      const where = st>=3 ? '3 storey roof' : st===2 ? '2 storey roof' : 'ground / single storey';
      line(g, `Solar panel clean (${n} panel${n>1?'s':''}, ${where})`, Math.max(base, min),
        base < min ? `Minimum solar panel charge (${n} × ${gbp(each)} = ${gbp(base)})` : `${n} × ${gbp(each)}${heavy ? ` (incl. ${gbp(D('solarHeavy')*up)} heavy soiling)` : ''}${st>=3 ? ` (incl. ${D('solar3Up')}% three storey)` : ''}`);
      const mins = n * (st===1 ? D('solarMins1') : D('solarMins')) * (heavy ? 1.5 : 1) * (st>=3 ? 1.25 : 1);
      o.setupT += D('solarSetup');
      task('sp', 'Solar panels', mins/60/w, w, 3);
      o.cost.water += n * D('solarWater') * (heavy ? 1.5 : 1) * R.waterCost;
      o.notes.push('Solar panels are cleaned from the ground with a water-fed pole, purified water and a soft brush: no pressure washer and no detergents, so your panel warranty is not affected. Panels dry spot-free.');
      o.notes.push('In warm weather we clean panels early or late in the day: cold water on hot glass in full sun can damage it.');
      if(st>=3) o.warn.push(['w', 'Three storey solar panels: check the water-fed pole reaches the top row from the ground before booking.']);
    } else o.warn.push(['w', 'Solar panels: enter how many panels there are.']);
  }

  // Gutters
  if($('on-gt').checked){
    const g = grp('Gutters');
    const w = want('wGt', crew);
    const m = num('gtM'), st = +$('gtSt').value;
    const rate = st>=3 ? R.gutRate3 : R.gutRate;
    let d = 0;
    if(m){
      const base = m*rate;
      line(g, `Gutter survey & clear (${m} m, ${st>=4?'4+':st} storey)`, Math.max(base, R.gutMin), base<R.gutMin ? `Minimum gutter charge (${m} m × ${gbp(rate)} = ${gbp(base)})` : `${m} m × ${gbp(rate)}`);
      o.setupT += R.gutSetup;
      bill(g, 'Set-up & pack-down', R.gutSetup, wSet, true);
      d += m/(st>=3?R.gutSpeed3:R.gutSpeed);
      o.notes.push('Gutter price covers a camera survey and full clear only. We can make any necessary repairs that we find. However, these will be photographed and quoted for before work is carried out.');
    }
    const gq = num('gtGuard'); if(gq){ line(g, `Downpipe guards × ${gq}`, gq*R.guard, `${gq} × ${gbp(R.guard)}`); d += gq*0.05; o.mats.push({group:g.name, name:'Downpipe guards', qty:gq, unit:'', cost:null, use:''}); }
    const fm = num('gtFas'); if(fm){ line(g, `Fascia & soffit clean (${fm} m)`, fm*R.fascia, `${fm} m × ${gbp(R.fascia)}`); d += fm/R.fasSpeed; }
    const rep = num('gtRep'); if(rep) line(g, `Known repairs${$('gtRepD').value?': '+$('gtRepD').value:''}`, rep, 'Agreed before the visit');
    if($('gtCons').checked){ bill(g,'Working over conservatory / extension', R.cx_gtCons, w); d += R.cx_gtCons; }
    if($('gtHeavy').checked){ bill(g,'Heavy blockage / plant growth', R.cx_gtHeavy, w); d += R.cx_gtHeavy; }
    task('gt', 'Gutters', d, w, 3);
    if(st>=4) o.warn.push(['b','Gutters above 3 storeys are beyond the 12 m SkyVac pole. Needs a site visit and access equipment.']);
  }

  // Windows
  if($('on-wn').checked){
    const wf = +$('wnFreq').value || 0;
    const g = grp(wf ? `Windows – every ${wf} weeks` : 'Windows – one-off clean');
    o.notes.push(wf ? `Window cleaning is priced per clean and carried out every ${wf} weeks.` : 'Window cleaning is priced as a one-off clean.');
    const w = want('wWn', crew);
    const mode = $('wnMode').value, t = $('wnType').value, n = num('wnCount'), st = +$('wnSt').value;
    const own = $('wnPrice').value==='own';
    document.querySelectorAll('#sec-wn .wn-b').forEach(x=>x.hidden = own);
    document.querySelectorAll('#sec-wn .wn-o').forEach(x=>x.hidden = !own);
    let base; const wls = [];
    if(own){
      base = num('wnOwn');
      if(base>0) wls.push(line(g, 'Window clean', base, `Price entered by hand${n?` · ${n} windows`:''}`));
      $('wnHint').textContent = 'Your own price is used as it is. Add the number of windows so the job time and pure water are planned.';
    } else if(mode==='type'){
      const std = R['std'+t]; const extra = Math.max(0, n-std);
      base = R['price'+t] + extra*R.perWin;
      wls.push(line(g, `${WIN_NAMES[t]} window clean`, R['price'+t], `Standard ${WIN_NAMES[t].toLowerCase()} up to ${std} windows`));
      if(extra) wls.push(line(g, `Extra windows × ${extra}`, extra*R.perWin, `${extra} × ${gbp(R.perWin)} over standard`));
      $('wnHint').textContent = `Standard ${WIN_NAMES[t].toLowerCase()} covers up to ${std} windows; extras charged at ${gbp(R.perWin)} each.`;
    } else {
      base = n*R.perWin;
      wls.push(line(g, `Window clean, ${n} windows`, base, `${n} × ${gbp(R.perWin)}`));
      $('wnHint').textContent = 'Per-window pricing suits commercial frontages and non-standard properties. Property size sets the sills & doors price.';
    }
    if(!own && $('wnSills').checked) wls.push(line(g, 'Sills & doors', R['sill'+t], WIN_NAMES[t]));
    // regular cleans: the build-up is charged once as the First Clean Surcharge (the old uplift stays only on quotes that already use it)
    document.querySelectorAll('#sec-wn .wn-reg').forEach(x=>x.hidden = !wf);
    $('wnFirstWrap').hidden = own || (!!wf && !$('wnFirst').checked);
    $('wnFcV').disabled = $('wnFcT').disabled = !$('wnFcOn').checked;
    if(!own && $('wnFirst').checked) hide(line(g, 'First clean uplift', (base + ($('wnSills').checked?R['sill'+t]:0))*R.firstClean/100, `+${R.firstClean}% for build-up on first visit`), wls, 'first clean uplift');
    const cons = num('wnCons'); if(cons) line(g, 'Conservatory roof', cons);
    if(wf && $('wnFcOn').checked){
      const each = g.lines.reduce((s,l)=>s+l.amt,0), v = Math.max(0, num('wnFcV')), pct = $('wnFcT').value==='pct';
      line(g, FCS, round2(pct ? each*v/100 : v), pct ? `${+v}% of the ${gbp(each)} clean · first clean only` : 'First clean only');
    }
    const litres = n*R.waterPerWin*(!own && $('wnSills').checked?1.3:1)*(!own && $('wnFirst').checked?1.5:1);
    o.cost.water += litres*R.waterCost;
    if(n && litres) o.mats.push({group:g.name, name:'Pure water', qty:Math.round(litres), unit:'L', cost:round2(litres*R.waterCost), use:`${n} windows`});
    if(n){ o.setupT += R.winSetup/60; task('wn', 'Windows', n*R.winMins*(!own && $('wnFirst').checked?1.5:1)/60, w, 3); }
    if(litres > 350) o.warn.push(['w', `About ${Math.round(litres)} L of pure water needed, more than one 350 L tank. Plan a refill at Spotless.`]);
    if(st>=4) o.warn.push(['b','The 30 ft pole reaches 3 storeys. Windows above that need other access.']);
  }

  // Roof
  const rfW = [];
  if($('on-rf').checked){
    const g = grp('Roof cleaning');
    const st = +$('rfSt').value, moss = $('rfMoss').value;
    const secs = rfRows.filter(r=>+r.sqm>0), a = secs.reduce((x,r)=>x+(+r.sqm),0);
    const one = secs.length===1;
    if(a){
      const w = want('wRf', crew);
      let t = 0; const rls = [];
      secs.forEach(r=>{
        const sa = +r.sqm, m = r.method, pitch = r.pitch, solo = one && r.name==='Main roof', nm = solo ? 'Roof' : r.name;
        const lab = what => solo ? `Roof ${what}` : `${nm}: ${what}`;   // a single roof keeps its original wording
        let st0 = 0, price = 0; const own = [];
        if(m!=='lpw'){ own.push(line(g, lab(`scrape & moss removal (${sa} m²)`), sa*R.scrape, `${sa} m² × ${gbp(R.scrape)}`)); price += sa*R.scrape; st0 += sa/(R.scrapeRate*w); }
        if(m!=='scrape'){ own.push(line(g, lab(`low pressure wash (${sa} m²)`), sa*R.lpw, `${sa} m² × ${gbp(R.lpw)} · 8" surface cleaner`)); price += sa*R.lpw; const lt = sa/R.lpwRate; st0 += lt; o.rigH += lt; }
        const up = (pitch==='steep'?R.steepUp:0) + (moss==='moderate'?R.mossModUp:moss==='heavy'?R.mossHeavyUp:0);
        if(up) hide(line(g, `${solo?'':nm+': '}${pitch==='steep'?'steep pitch':''}${pitch==='steep'&&moss!=='light'?' + ':''}${moss!=='light'?moss+' moss':''} uplift`, price*up/100, `+${up}% on ${nm.toLowerCase()} price`), own, 'pitch/moss uplift');
        t += st0 * (pitch==='steep'?1.3:1) * ({light:1,moderate:1.2,heavy:1.45}[moss]);
        rls.push(...own);
        if((r.cover==='slate'||r.cover==='clay') && m!=='scrape') rfW.push(['w',`${nm}: low pressure washing is not advised on slate or clay. Consider hand scrape plus biocide soft wash.`]);
        if(r.cover==='flat' && m!=='lpw') rfW.push(['w',`${nm}: scraping is not suitable for felt or membrane roofs. Use a low pressure or soft wash.`]);
      });
      o.setupT += R.roofSetup;
      bill(g, 'Set-up & pack-down', R.roofSetup, wSet, true);
      chemList('rf').forEach(id=>{ t += chemCharge(g, id, a, 'roof treatment') / w; });
      const tw = $('rfTw').value; const towerUsed = tw==='yes' || (tw==='auto' && st>1);
      if(towerUsed){
        const wt = want('wTower', 2);
        const pos = Math.max(1, num('rfPos'));
        const eH = pos*R.towerErect, dH = pos*R.towerDismantle;
        hide(bill(g, `Scaffold tower erect & dismantle (${pos} position${pos>1?'s':''})`, eH+dH, wt), rls, 'scaffold tower');
        const days = Math.ceil((R.roofSetup + t + eH + dH) / R.dayHours);
        hide(line(g, `Scaffold tower use (${days} day${days>1?'s':''})`, days*R.towerDay, `${days} × ${gbp(R.towerDay)}`), rls, 'scaffold tower');
        o.mats.push({group:g.name, name:'Scaffold tower', qty:days, unit:days>1?'days':'day', cost:null, use:`${pos} position${pos>1?'s':''}`});
        task('te', 'Tower erect', eH, wt, 2);
        task('rf', 'Roof cleaning', t, w, 3, ['te']);
        task('td', 'Tower dismantle', dH, wt, 4, ['rf']);
      } else {
        task('rf', 'Roof cleaning', t, w, 3);
        if(st>1) rfW.push(['b','Roof is over one storey but the tower is switched off. Our rule is tower for anything above one storey.']);
      }
      if(st>=3) rfW.push(['w','Three storey roof: confirm tower height and ground conditions on site, or price for scaffold hire.']);
      o.notes.push('Roof cleaning creates debris in the gutters. Purgō will clean and survey gutters free of charge with all roof cleans.');
    }
  }
  $('rfWarn').innerHTML = rfW.map(([c,t])=>`<div class="note ${c}">${t}</div>`).join('');
  o.warn.push(...rfW);

  // Render soft wash: a standard property at its set price, or a measured job at £/m²; measured extras on either
  if($('on-sw').checked){
    const g = grp('Render soft wash');
    const meas = $('swMode').value==='measured', ty = $('swType').value, tn = (SW_TYPES.find(x=>x[0]===ty)||[])[1] || 'Standard property';
    let area = 0;
    if(!meas){
      const a = +R['swA_'+ty] || 0;
      line(g, `Render soft wash: ${tn.toLowerCase()}`, +R['swP_'+ty] || 0, `Standard ${tn.toLowerCase()} · about ${a} m² of render`);
      area += a;
    }
    // measured areas: the first band of m² at the full rate, the rest at the lower rate; each area is priced at the blended rate
    const mTot = swRows.reduce((t,r)=>t+swM2(r),0), band = Math.max(0, +R.swBand||0), r1 = +R.swRate||0, r2 = R.swRate2!=null ? +R.swRate2 : r1;
    const mPrice = Math.min(mTot, band)*r1 + Math.max(0, mTot-band)*r2, blend = mTot>0 ? mPrice/mTot : r1, tiered = mTot>band && r2!==r1;
    let left = round2(mPrice); const used = swRows.filter(r=>swM2(r)>0);
    used.forEach((r,i)=>{
      const m2 = swM2(r), amt = i===used.length-1 ? left : round2(m2*blend); left = round2(left-amt);
      line(g, `${r.name || 'Area'}: render soft wash (${m2} m²)`, amt, `${+r.w} × ${+r.h} m${+r.qty!==1?` × ${+r.qty}`:''}${+r.less?` less ${+r.less} m²`:''} = ${m2} m² × ${gbp(blend)}${tiered ? ` (${mTot} m² measured: first ${band} m² at ${gbp(r1)}, the rest at ${gbp(r2)})` : ''}`);
      area += m2;
    });
    swRows.forEach((r,i)=>{ const el = $('sw_m_'+i); if(el) el.value = swM2(r); });
    if(area>0){
      const w = want('wSw', crew);
      o.setupT += R.swSetupTime;
      task('sw', 'Render soft wash', area/((R.swSpeed||DEF.swSpeed)*w), w, 3);
      const cc = area*(R.swChem||0); o.cost.chem += cc;
      o.mats.push({group:g.name, name:'Soft wash chemicals (biocide + surfactant)', qty:area, unit:'m²', cost:round2(cc), use:'render'});
      o.notes.push('Render is cleaned by soft washing: a low-pressure biocide wash that kills algae, lichen and black spot without damaging the render. No high pressure is used.');
      o.notes.push('We protect plants, glass and frames, and rinse them down afterwards. Rust, paint and iron staining are not removed by soft washing and can be quoted separately.');
    } else if(meas) o.warn.push(['w', 'Render soft wash: add the measurements of each area to price the job.']);
    if(!meas && /3$/.test(ty) || swRows.some(r=>+r.h>7.5)) o.warn.push(['w', 'Three storey render: check the soft wash lance reaches the top from the ground. If not, it needs a scaffold tower or access equipment: add it as other job costs or an adjustment.']);
  }

  // Conditions
  const cg = grp('Access & site conditions');
  CX.forEach(([k,l])=>{ if($(k).checked){ bill(cg, l, R[k], wCx); task(k, l, R[k], wCx, 1); } });
  if(num('cxOther')){ const l = $('cxOtherD').value || 'Other ancillary time'; bill(cg, l, num('cxOther'), wCx); task('cxo', l, num('cxOther'), wCx, 1); }

  // Hidden lines (set-up, uplifts, scaffold tower) are built into the service lines the customer sees
  const spread = (amt, targets, name) => {
    const tot = targets.reduce((x,t)=>x+Math.max(0,t.amt),0);
    let left = Math.round(amt*100)/100;
    targets.forEach((t,i)=>{
      const part = i===targets.length-1 ? left : Math.round((tot>0 ? amt*Math.max(0,t.amt)/tot : amt/targets.length)*100)/100;
      left = Math.round((left-part)*100)/100;
      t.amt += part; t.extras = t.extras || {}; t.extras[name] = (t.extras[name]||0) + part;
    });
  };
  o.groups.forEach(g=>{
    const f = g.lines.filter(l=>l.fold); if(!f.length) return;
    g.lines = g.lines.filter(l=>!l.fold);
    f.forEach(l=>{
      let targets = (l.foldTo||[]).filter(t=>g.lines.includes(t));
      if(!targets.length && g.lines[0]) targets = [g.lines[0]];
      if(targets.length) spread(l.amt, targets, l.foldName);
      else g.lines.push({label:g.name, amt:l.amt, detail:l.foldName});
    });
  });
  const noteExtras = () => o.groups.forEach(g=>g.lines.forEach(l=>{ if(l.extras){ l.detail += Object.entries(l.extras).map(([k,v])=>` · incl. ${gbp(v)} ${k}`).join(''); delete l.extras; } }));

  // Commercial
  const servicesSub = o.groups.reduce((s,g)=>s+g.lines.reduce((a,b)=>a+b.amt,0),0);
  if(ctype==='com'){
    const g = grp('Commercial');
    if($('coInd').checked){ bill(g,'Site induction', R.cx_ind, crew); task('ind','Site induction', R.cx_ind, crew, 1); }
    if($('coBar').checked){ bill(g,'Barriers / pedestrian management', R.cx_bar, wCx); task('bar','Barriers', R.cx_bar, wCx, 1); }
    if($('coOoh').checked && servicesSub>0){ const svc = o.groups.filter(x=>x!==g).flatMap(x=>x.lines); spread(servicesSub*R.ooh/100, svc, `out-of-hours +${R.ooh}%`); }
    if($('coRams').checked) line(g, 'RAMS / method statement', R.rams);
    const p = num('coPerm'); if(p) line(g,'Permits / traffic management', p);
  }

  // Schedule: set-up first, pack-down last, everything else on the first free people
  task('su', 'Set-up', o.setupT/2, wSet, 0);
  task('pd', 'Pack-down', o.setupT/2, wSet, 5, o.tasks.map(t=>t.id));
  const free = Array(crew).fill(0), busy = Array(crew).fill(0), ends = {};
  o.tasks.sort((a,b)=>a.pri-b.pri).forEach(t=>{
    const earliest = Math.max(0, ...t.after.map(a=>ends[a]||0));
    const who = free.map((f,i)=>[f,i]).sort((a,b)=>Math.max(a[0],earliest)-Math.max(b[0],earliest) || a[1]-b[1]).slice(0, t.w).map(x=>x[1]).sort((a,b)=>a-b);
    t.start = Math.max(earliest, ...who.map(i=>free[i]));
    t.end = t.start + t.dur; t.who = who;
    who.forEach(i=>{ free[i] = t.end; busy[i] += t.dur; });
    ends[t.id] = t.end;
  });
  o.hours = Math.max(0, ...o.tasks.map(t=>t.end));
  o.busy = busy;
  o.idle = busy.map(b=>Math.max(0, o.hours-b));

  noteExtras();

  // Section discounts (% or £ off each service), taken off after set-up, uplifts and out-of-hours are built in
  o.discTotal = 0;
  DISC.forEach(([k, match])=>{
    const v = Math.max(0, num('ds'+k+'V')); if(!v) return;
    const g = o.groups.find(x=>x.lines.length && match(x.name)); if(!g) return;
    const base = g.lines.reduce((s,l)=>s+l.amt,0); if(!(base>0)) return;
    const pct = $('ds'+k+'T').value==='pct';
    if(pct && v>100) o.warn.push(['w', `${g.name}: a discount can't be more than 100%. Taken as 100%.`]);
    if(!pct && v>base) o.warn.push(['w', `${g.name}: the £${v} discount is more than the section price, so it's capped at ${gbp(base)}.`]);
    const off = Math.round((pct ? base*Math.min(v,100)/100 : Math.min(v, base))*100)/100;
    const why = $('ds'+k+'R').value.trim();
    g.lines.push({label:`${why || 'Discount'}${pct ? ` (${+v}% off)` : ''}`, amt:-off, detail:pct ? `${+v}% off ${gbp(base)}` : `${gbp(off)} off ${gbp(base)}`, disc:true});
    o.discTotal += off;
  });

  // the customer sees what the first clean costs and what each clean costs after it
  const wg = o.groups.find(g=>g.name.startsWith('Windows') && g.lines.some(l=>l.label===FCS));
  if(wg){
    const fc = fcSplit(wg.lines);
    o.notes.push(`The First Clean Surcharge of ${gbp(fc.once)} is added to the first clean only. After that, each clean is ${gbp(fc.each)}${$('vatOn').checked?' plus VAT':''}.`);
  }

  // Travel
  const tv = travel(); o.tv = tv;
  const tg = grp('Travel');
  const ex = Math.max(0, tv.miles - R.freeMiles);
  if(ex) line(tg, `Travel (${tv.miles} miles from base, ${R.freeMiles} free)`, ex*R.perMile, `${ex.toFixed(1)} miles × ${gbp(R.perMile)}`);
  if(tv.src==='none') o.warn.push(['w','No location yet. Enter a postcode from the list, or a miles override, so travel and diesel are counted.']);
  o.travelH = tv.miles / R.avgMph; // one way

  let sub = o.groups.reduce((s,g)=>s+g.lines.reduce((a,b)=>a+b.amt,0),0);
  const adj = num('adj');
  const ag = grp('Adjustments');
  if(adj) line(ag, adj<0?'Discount':'Adjustment', adj);
  sub += adj;
  // window cleaning has no minimum charge: commercial jobs with windows, and residential jobs that are windows only
  const winOnly = $('on-wn').checked && !$('on-pw').checked && !$('on-gt').checked && !$('on-rf').checked && !$('on-sw').checked && !$('on-sp').checked;
  const min = ctype==='com' ? ($('on-wn').checked ? 0 : R.minCom) : (winOnly ? 0 : R.minRes);
  // the minimum charge is judged before section discounts, so a discount always comes off the price
  const pre = sub + o.discTotal;
  if(pre>0 && pre<min){ line(ag, 'Minimum charge top-up', min-pre, `Minimum ${ctype==='com'?'commercial':'residential'} job ${gbp(min)}`); sub += min-pre; }
  if(o.discTotal>0 && sub<min && sub>0) o.warn.push(['w', `Discounts bring this job to ${gbp(sub)}, under the ${gbp(min)} minimum ${ctype==='com'?'commercial':'residential'} charge.`]);
  o.priced = o.groups.some(g=>g.lines.some(l=>l.amt>0));   // work is priced, even if a 100% discount takes it to £0
  o.sub = sub; o.min = min; o.vatRate = $('vatOn').checked ? R.vat : 0;
  o.vat = $('vatOn').checked ? sub*R.vat/100 : 0;
  o.total = sub + o.vat;
  o.W = crew;

  o.jobHours = o.hours + o.travelH*2;
  if(ROLE!=='admin'){ o.costs=[]; o.costTotal=0; o.profit=0; o.margin=0; return o; }
  // Costs
  const P = R.labourPaid;
  const wh = ids => o.tasks.filter(t=>ids.includes(t.id)).reduce((s,t)=>s+t.dur*t.w,0);
  const setWH = wh(['su','pd']);
  const workWH = o.tasks.filter(t=>t.id!=='su'&&t.id!=='pd').reduce((s,t)=>s+t.dur*t.w,0);
  const idleH = o.idle.reduce((s,x)=>s+x,0);
  const diesel = num('diesel'), petrol = num('petrol');
  const c = [];
  c.push(['Labour: set-up & pack-down', setWH*P, `${setWH.toFixed(2)} worker-hours × ${gbp(P)}`]);
  c.push(['Labour: cleaning & ancillary work', workWH*P, `${workWH.toFixed(1)} worker-hours × ${gbp(P)}`]);
  c.push(['Labour: idle on site', idleH*P, o.idle.map((x,i)=>x>0.01?`Worker ${i+1} ${fmtH(x)}`:'').filter(Boolean).join(' · ')]);
  c.push(['Labour travelling', o.travelH*2*crew*P, `${Math.round(o.travelH*120)} min return × ${crew} × ${gbp(P)}`]);
  const vanL = tv.miles*2 / R.vanMpg * 4.546;
  c.push(['Van diesel', vanL*diesel, `${(tv.miles*2).toFixed(1)} miles return · ${vanL.toFixed(1)} L at ${gbp(diesel)}`]);
  c.push(['Pressure washer petrol', o.rigH*R.rigLph*petrol, `${o.rigH.toFixed(1)}h × ${R.rigLph} L/h at ${gbp(petrol)}`]);
  c.push(['Kiln sand', o.cost.sand, '']);
  if(o.cost.grout) c.push(['Patio grout', o.cost.grout, '']);
  c.push(['Chemicals', o.cost.chem, '']);
  c.push(['Pure water', o.cost.water, `at ${gbp(R.waterCost)}/L`]);
  c.push(['Other job costs', num('otherCost'), '']);
  o.costs = c.filter(x=>x[1]>0.005);
  o.costTotal = o.costs.reduce((s,x)=>s+x[1],0);
  // what each service costs on its own (its labour, materials and petrol), so a job made from part of a quote gets its own
  // costs; set-up, travel, idle time and the van are shared between the jobs (supabase/job-from-quote.sql)
  const gname = id => ({pw:'Pressure washing', gt:'Gutters', rf:'Roof cleaning', te:'Roof cleaning', td:'Roof cleaning', sw:'Render soft wash', sp:'Solar panels'})[id] || (id==='wn' ? (o.groups.find(g=>/^Windows/.test(g.name))||{}).name : null);
  o.byGroup = {};
  o.tasks.forEach(t=>{ const n = gname(t.id); if(n) o.byGroup[n] = (o.byGroup[n]||0) + t.dur*t.w*P; });
  o.mats.forEach(m=>{ if(m.cost) o.byGroup[m.group] = (o.byGroup[m.group]||0) + m.cost; });
  if(o.rigH>0) o.byGroup['Pressure washing'] = (o.byGroup['Pressure washing']||0) + o.rigH*R.rigLph*petrol;
  Object.keys(o.byGroup).forEach(k=> o.byGroup[k] = round2(o.byGroup[k]));
  o.profit = sub - o.costTotal;
  o.margin = sub>0 ? o.profit/sub*100 : 0;
  o.jobHours = o.hours + o.travelH*2;
  return o;
}
function fmtH(h){ const m = Math.round(h*60); return `${Math.floor(m/60)}:${String(m%60).padStart(2,'0')}`; }

/* ---------- output ---------- */
let refStr = '';   // internal key for saving (made on the phone, never shown to customers)
let quoteNo = null; // running number given by the database when the quote is first saved
const noLabel = n => `${window.PURGO_DEV?'DEV-':''}PQ-${n}`;
function shortRef(){ return quoteNo ? noLabel(quoteNo) : 'New quote'; }
function fullRef(){ const c = $('cust').value.trim(); return c ? `${shortRef()} – ${c}` : shortRef(); }
function makeRef(){ pricing = {status:'draft', snap:null, current:false}; const d=new Date(); const p=n=>String(n).padStart(2,'0'); refStr = `${window.PURGO_DEV?'DEV-':''}PQ-${String(d.getFullYear()).slice(2)}${p(d.getMonth()+1)}${p(d.getDate())}-${p(d.getHours())}${p(d.getMinutes())}${p(d.getSeconds())}-${initials()}`; quoteNo = null; editing = null; syncEditing(); }
function initials(){ const n = (ME && ME.name) || 'X'; return n.split(/[\s._-]+/).filter(Boolean).map(w=>w[0]).join('').slice(0,3).toUpperCase() || 'X'; }
let last = null;
function render(){
  const today = (isLocked() && ROLE) ? calcNow() : null;   // what today's prices would charge (worked out first so the locked figures are what's left on screen)
  const o = calc(); last = o;
  renderLock(o, today);
  $('qref').textContent = `${fullRef()} · ${ctype==='com'?'Commercial':'Residential'}`; $('qrefTop').textContent = shortRef();
  $('tTotal').innerHTML = gbp(o.total) + `<small>${$('vatOn').checked?'inc VAT':'no VAT'}</small>`;
  $('tSub').textContent = $('vatOn').checked ? `${gbp(o.sub)} + VAT ${gbp(o.vat)}` : 'VAT not added';
  let rows = '';
  o.groups.forEach(g=>{ if(!g.lines.length) return;
    rows += `<tr class="grp"><td colspan="2">${g.name}</td></tr>`;
    g.lines.forEach(l=> rows += `<tr><td>${esc(l.label)}${l.detail?`<span class="d">${esc(l.detail)}</span>`:''}</td><td class="a">${gbp(l.amt)}</td></tr>`);
  });
  rows += `<tr class="sum"><td>Price ex VAT</td><td class="a">${gbp(o.sub)}</td></tr>`;
  if(o.vat) rows += `<tr><td>VAT ${R.vat}%</td><td class="a">${gbp(o.vat)}</td></tr>`;
  $('tLines').innerHTML = rows;
  if(ROLE==='admin'){
  $('cLines').innerHTML = o.costs.map(([l,v,d])=>`<tr class="neg"><td>${esc(l)}${d?`<span class="d">${esc(d)}</span>`:''}</td><td class="a">${gbp(-v)}</td></tr>`).join('')
    + `<tr class="sum"><td>Total costs</td><td class="a">${gbp(o.costTotal)}</td></tr>`;
  $('pAmt').textContent = gbp(o.profit);
  $('pPct').textContent = o.margin.toFixed(0)+'%';
  $('pBox').className = 'profit ' + (o.margin>=R.targetMargin?'ok':o.margin>=R.targetMargin*0.6?'mid':'lo');
  }
  $('tWarn').innerHTML = o.warn.map(([c,t])=>`<div class="note ${c}">${esc(t)}</div>`).join('');
  $('sHrs').textContent = o.hours.toFixed(1)+'h';
  $('sTrv').textContent = Math.round(o.travelH*120)+' min';
  if(ROLE==='admin') $('sPph').textContent = o.jobHours ? gbp(o.profit/o.jobHours) : '£0.00';
  $('sDays').textContent = o.hours ? (o.hours/R.dayHours).toFixed(1) : '0';
  $('planBox').innerHTML = o.tasks.length ? `<h3>Job plan</h3><table class="lines"><tbody>${o.tasks.slice().sort((a,b)=>a.start-b.start||a.pri-b.pri).map(t=>`<tr><td>${esc(t.label)}<span class="d">${t.who.map(i=>'Worker '+(i+1)).join(', ')}</span></td><td class="a">${fmtH(t.start)}–${fmtH(t.end)}</td></tr>`).join('')}</tbody></table>`
    + o.idle.map((x,i)=>x>0.05?`<div class="note w">Worker ${i+1} idle ${fmtH(x)}${ROLE==='admin'?` (${gbp(x*R.labourPaid)} paid with nothing assigned)`:''}. Drop them off, give them another task, or accept it.</div>`:'').join('') : '';
  // location chips
  const tv = o.tv;
  let lb = '';
  if(loc) lb += `<span class="chip">${esc(loc.pc)}</span>`;
  else if(normPc($('pc').value).length>=5 && PC) lb += `<span class="chip off">Postcode not in list</span>`;
  if(tv.miles) lb += `<span class="chip">${tv.miles} miles ${tv.src==='manual'?'(manual)':'by road, est.'}</span><span class="chip">${Math.round(o.travelH*60)} min each way</span>`;
  if(PC || tv.src==='manual') $('locBox').innerHTML = lb;
  renderCustomerQuote(o);
}
/* ---------- customer quote: table preview, rich copy and plain text ---------- */
// Notes on the customer quote: the standard ones, unless someone has edited them for this quote
let customNotes = null; // array of lines when edited, otherwise null
function standardNotes(o){
  const n = [...new Set(o.notes)];
  const has = name => o.groups.some(g=>(g.name===name || g.name.startsWith(name+' –')) && g.lines.length);
  const pw = has('Pressure washing'), roof = has('Roof cleaning'), render = has('Render soft wash');
  const rows = pw ? pwRows.filter(r=>+r.sqm>0) : [];
  const chem = rows.some(r=>normRow(r).chems.length) || (roof && chemList('rf').length>0) || render;
  if(pw){
    n.push('Cleaning can reveal damage already there, such as cracked slabs, loose blocks or failing joints. We will point out anything we find, but we cannot be responsible for it.');
    if(rows.some(r=>r.sand)) n.push('Joints are re-sanded with kiln-dried sand. A light top-up may be needed once it settles after rain.');
    if(rows.some(r=>r.grout)) n.push('After washing, the patio joints are re-filled with a brush-in jointing compound. It needs a dry spell to set: please keep off it for 24 hours afterwards, and we may move the date if heavy rain or frost is forecast.');
  }
  // water is needed for washing, gutter flushing and low pressure roof washing (not a scrape-only roof)
  if(pw || render || has('Gutters') || (roof && rfRows.some(r=>+r.sqm>0 && r.method!=='scrape'))) n.push('We will need access to an outside tap. Please tell us in advance if there is not one.');
  if(chem) n.push('Treatments keep working after we leave. Moss, algae and black spot can take 6 to 12 weeks to fade fully.');
  if(roof) n.push('We do not repair or replace tiles. Any broken or slipped tiles we find will be photographed and reported to you.');
  if(has('Windows')) n.push('We clean with purified water, so windows can look wet when we leave. They dry spot-free.');
  if(ctype==='com') n.push('Risk assessments and method statements (RAMS) are available on request.');
  n.push('Please move vehicles, plant pots and garden furniture from the areas being cleaned, and keep pets indoors while we work.');
  n.push('Work is weather dependent. We will rebook at no cost if rain or frost stops us.');
  n.push('Payment is due on completion by bank transfer.');
  n.push('Please give us 48 hours\' notice if you need to rebook.');
  n.push('Purgō has public liability insurance covering us for up to £2m.');
  n.push('Quote valid for 30 days.');
  return n;
}
function syncNotesBox(std){
  const box = $('qNotes'); if(!box) return;
  if(customNotes===null && document.activeElement!==box) box.value = std.map(x=>'• '+x).join('\n');
  $('qNotesState').textContent = customNotes===null ? 'Standard notes' : 'Edited for this quote';
  $('qNotesReset').hidden = customNotes===null;
}
const ACCEPT_TITLE = 'How to accept this quote';
const ACCEPT_TEXT = 'Just reply to the email you got this quote from and confirm any services you would like to book. Alternatively, if you would like to discuss any of the quoted work, please contact us on 07930 877034.';
const ACCEPT_ONLINE = 'Press the button to accept this quote online in a couple of clicks (you can choose just some of the services), or just reply to the email. If you would like to discuss any of the quoted work, please call us on 07930 877034.';
function quoteModel(o){
  const groups = o.groups.filter(g=>g.lines.length).map(g=>({name:g.name, lines:g.lines.map(l=>({label:l.label, amt:l.amt})), sub:g.lines.reduce((s,l)=>s+l.amt,0)}));
  const std = standardNotes(o); syncNotesBox(std);
  const notes = customNotes===null ? std : customNotes.slice();
  return {
    ref: quoteNo ? noLabel(quoteNo) : 'Draft', fileRef: fullRef(), date:new Date().toLocaleDateString('en-GB'),
    customer:$('cust').value.trim(), address:[$('addr').value.trim(), fmtPc($('pc').value)].filter(Boolean).join(', '),
    groups, sub:o.sub, vat:o.vat, vatRate:R.vat, total:o.total,
    annual: (ctype==='com' && num('coFreq')>1) ? {visits:num('coFreq'), total:o.total*num('coFreq')} : null,
    notes
  };
}
function quoteHTML(m, opts){
  opts = opts || {};
  // inline styles so the table survives being pasted into an email
  const F = "font-family:'Plus Jakarta Sans',Arial,Helvetica,sans-serif;";
  const td = 'padding:6px 10px;border-bottom:1px solid #d4e4ee;vertical-align:top;';
  const num = 'text-align:right;white-space:nowrap;font-variant-numeric:tabular-nums;';
  let h = `<div style="${F}color:#132f47;font-size:14px;line-height:1.45;max-width:640px">`;
  h += `<div style="font-size:18px;font-weight:800;letter-spacing:-.01em">Purgō</div>`;
  h += `<div style="color:#53708a;font-size:13px;margin:2px 0 12px">Quote ${esc(m.ref)} &nbsp;·&nbsp; ${esc(m.date)}</div>`;
  if(m.customer || m.address) h += `<div style="margin-bottom:12px">${m.customer?`<b>${esc(m.customer)}</b><br>`:''}${esc(m.address)}</div>`;
  h += `<table style="${F}border-collapse:collapse;width:100%;font-size:14px;color:#132f47">`;
  h += `<thead><tr><th style="${td}text-align:left;background:#132f47;color:#fff;font-weight:700">Item</th><th style="${td}${num}background:#132f47;color:#fff;font-weight:700">Price</th></tr></thead><tbody>`;
  m.groups.forEach(g=>{
    h += `<tr><td colspan="2" style="${td}background:#e2eff7;font-weight:700;font-size:12px;letter-spacing:.08em;text-transform:uppercase;color:#326986">${esc(g.name)}</td></tr>`;
    g.lines.forEach(l=>{ h += `<tr><td style="${td}">${esc(l.label)}</td><td style="${td}${num}">${gbp(l.amt)}</td></tr>`; });
    h += `<tr><td style="${td}text-align:right;font-weight:700">${esc(g.name)} subtotal</td><td style="${td}${num}font-weight:700">${gbp(g.sub)}</td></tr>`;
  });
  h += `</tbody><tfoot>`;
  h += `<tr><td style="${td}text-align:right">Subtotal</td><td style="${td}${num}">${gbp(m.sub)}</td></tr>`;
  if(m.vat) h += `<tr><td style="${td}text-align:right">VAT ${m.vatRate}%</td><td style="${td}${num}">${gbp(m.vat)}</td></tr>`;
  h += `<tr><td style="padding:10px;text-align:right;font-weight:800;background:#132f47;color:#fff">Total${m.vat?'':' (no VAT)'}</td><td style="padding:10px;${num}font-weight:800;font-size:16px;background:#132f47;color:#fff">${gbp(m.total)}</td></tr>`;
  h += `</tfoot></table>`;
  if(m.annual) h += `<p style="margin:10px 0 0">Price per visit. ${m.annual.visits} visits per year = <b>${gbp(m.annual.total)}</b> a year.</p>`;
  h += opts.acceptUrl
    ? `<div data-accept style="margin-top:12px;padding:12px 14px;background:#e2eff7;border-left:4px solid #326986;border-radius:4px"><div style="font-weight:800;margin-bottom:3px">${ACCEPT_TITLE}</div>${esc(ACCEPT_ONLINE)}<div style="margin-top:10px"><a href="${esc(opts.acceptUrl)}" style="display:inline-block;background:#132f47;color:#ffffff;text-decoration:none;font-weight:700;padding:10px 20px;border-radius:999px">View and accept your quote</a></div></div>`
    : `<div style="margin-top:12px;padding:10px 12px;background:#e2eff7;border-left:4px solid #326986;border-radius:4px"><div style="font-weight:800;margin-bottom:3px">${ACCEPT_TITLE}</div>${esc(ACCEPT_TEXT)}</div>`;
  // bullets drawn as a table so they line up in every email app
  h += `<div style="margin-top:14px;font-weight:700;font-size:12px;letter-spacing:.08em;text-transform:uppercase;color:#326986">Notes</div>`;
  h += `<table style="${F}border-collapse:collapse;margin-top:6px;font-size:14px;color:#132f47">${m.notes.map(n=>`<tr><td style="vertical-align:top;padding:2px 8px 4px 2px;color:#326986;font-weight:800">•</td><td style="vertical-align:top;padding:2px 0 4px">${esc(n)}</td></tr>`).join('')}</table>`;
  h += `<p style="margin:14px 0 0;color:#53708a">Purgō, family run exterior cleaning<br>Tel 07930 877034 · www.purgo-clean.com</p></div>`;
  return h;
}
function quoteText(m, opts){
  opts = opts || {};
  const W = 54, pad = (l,a) => { const s = gbp(a); const t = l.length > W-s.length-1 ? l.slice(0, W-s.length-2)+'…' : l; return t + ' '.repeat(Math.max(1, W - t.length - s.length)) + s; };
  const rule = '-'.repeat(W);
  const L = ['PURGŌ', `Quote ${m.ref} · ${m.date}`, ''];
  if(m.customer) L.push(m.customer); if(m.address) L.push(m.address); if(m.customer||m.address) L.push('');
  m.groups.forEach(g=>{ L.push(g.name.toUpperCase()); g.lines.forEach(l=>L.push(pad(l.label,l.amt))); L.push(pad(`${g.name} subtotal`, g.sub)); L.push(''); });
  L.push(rule, pad('Subtotal', m.sub)); if(m.vat) L.push(pad(`VAT ${m.vatRate}%`, m.vat)); L.push(pad(m.vat?'TOTAL':'TOTAL (no VAT)', m.total), rule, '');
  if(m.annual) L.push(`Price per visit. ${m.annual.visits} visits per year = ${gbp(m.annual.total)} a year.`, '');
  L.push(ACCEPT_TITLE.toUpperCase(), opts.acceptUrl ? ACCEPT_ONLINE + '\n' + opts.acceptUrl : ACCEPT_TEXT, '');
  L.push('NOTES'); m.notes.forEach(n=>L.push('• '+n));
  L.push('', 'Purgō, family run exterior cleaning', 'Tel 07930 877034 · www.purgo-clean.com');
  return L.join('\n');
}
let lastQuoteModel = null;

/* ---------- choosing part of a quote ----------
   Customers can accept some services and not others (e.g. windows and gutters but not the pressure washing),
   and staff can make a job from some sections only. Each service section keeps its own price; shared charges
   (travel, access, commercial) come with any choice, the minimum charge still applies, then VAT.
   The same sums run in the customer's online quote (q.html) and the quote-public function. */
const SECTION_RX = /^(Pressure washing|Gutters|Roof cleaning|Windows|Render soft wash|Solar panels)/;
const TOPUP = 'Minimum charge top-up';
// First Clean Surcharge: a regular window clean's one-off charge for the first visit (a line in the Windows section).
// Any section discount comes off it in proportion. Amounts are before VAT.
const FCS = 'First Clean Surcharge';
function fcSplit(lines){
  const amt = l => +l.amt||0;
  const pre = lines.reduce((s,l)=>s+(amt(l)>0?amt(l):0),0), sub = lines.reduce((s,l)=>s+amt(l),0);
  const raw = lines.filter(l=>l.label===FCS).reduce((s,l)=>s+amt(l),0);
  const once = pre>0 ? round2(raw*sub/pre) : 0;
  return {once, each:round2(sub-once)};
}
function quoteOptions(o){
  const r2 = round2, sections = [], fixed = []; let adj = 0;
  o.groups.filter(g=>g.lines.length).forEach(g=>{
    if(g.name==='Adjustments'){ g.lines.forEach(l=>{ if(l.label!==TOPUP) adj += l.amt; }); return; }
    const sub = g.lines.reduce((s,l)=>s+l.amt,0), pre = g.lines.reduce((s,l)=>s+(l.disc?0:l.amt),0);
    (SECTION_RX.test(g.name) ? sections : fixed).push({name:g.name, sub:r2(sub), pre:r2(pre)});
  });
  return {v:1, sections, fixed, adj:r2(adj), min:r2(o.min||0), vatRate:o.vatRate||0, sub:r2(o.sub), vat:r2(o.vat), total:r2(o.total)};
}
// options for a saved quote; quotes saved before this existed are worked out from their lines
function optionsOf(q){
  if(q && q.options && q.options.sections) return q.options;
  const r2 = round2, sections = [], fixed = []; let adj = 0;
  (q && q.lines || []).forEach(g=>{
    if(g.name==='Adjustments'){ (g.lines||[]).forEach(l=>{ if(l.label!==TOPUP) adj += +l.amt||0; }); return; }
    const sub = (g.lines||[]).reduce((s,l)=>s+(+l.amt||0),0);
    (SECTION_RX.test(g.name) ? sections : fixed).push({name:g.name, sub:r2(sub), pre:r2(sub)});
  });
  const total = +q.total||0, vat = +q.vat||0, sub = q.sub!=null ? +q.sub : total-vat;
  return {v:0, sections, fixed, adj:r2(adj), min:q.job_type==='com' ? 0 : (R.minRes||0), vatRate: vat>0 && sub>0 ? Math.round(vat/sub*1000)/10 : 0, sub:r2(sub), vat:r2(vat), total:r2(total)};
}
// price for some sections; withFixed false leaves out travel/access (already charged on another job from this quote)
function pickPrice(opt, names, withFixed){
  const ch = opt.sections.filter(s=>names.includes(s.name));
  if(ch.length===opt.sections.length && withFixed!==false) return {sub:opt.sub, vat:opt.vat, total:opt.total, all:true};
  const fx = withFixed===false ? [] : opt.fixed, sum = (a,k)=>a.reduce((t,x)=>t+(+x[k]||0),0);
  let sub = sum(ch,'sub') + sum(fx,'sub') + opt.adj; const pre = sum(ch,'pre') + sum(fx,'pre') + opt.adj;
  const min = ch.every(s=>/^Windows/.test(s.name)) ? 0 : opt.min;   // windows on their own have no minimum
  if(pre>0 && pre<min) sub += min - pre;
  sub = Math.max(0, round2(sub)); const vat = round2(sub*(opt.vatRate||0)/100);
  return {sub, vat, total:round2(sub+vat), all:false};
}
const acceptedNames = q => Array.isArray(q.accepted_sections) && q.accepted_sections.length ? q.accepted_sections : null;
const wonTotal = q => q.status==='accepted' ? (acceptedNames(q) && q.accepted_total!=null ? +q.accepted_total : +q.total||0) : 0;
// pick sections in a dialog. Resolves to the chosen names, or null if cancelled.
function pickSections(q, o){
  o = o || {};
  return new Promise(resolve=>{
    const opt = optionsOf(q), done = new Set(o.done||[]);
    const pre = new Set(o.preset || opt.sections.map(s=>s.name));
    const dlg = document.createElement('dialog'); dlg.className = 'ac-dlg';
    dlg.innerHTML = `<h2>${esc(o.title||'Choose the work')}</h2>${o.intro?`<p class="hint">${esc(o.intro)}</p>`:''}
      <div class="sec-pick">${opt.sections.map((s,i)=>`<label class="ck sec-row${done.has(s.name)?' off':''}"><input type="checkbox" data-sec="${i}" ${pre.has(s.name)&&!done.has(s.name)?'checked':''} ${done.has(s.name)?'disabled':''}><span>${esc(s.name)}${done.has(s.name)?' <small>(already a job)</small>':''}</span><b>${gbp(s.sub)}</b></label>`).join('')}</div>
      ${opt.fixed.length ? `<p class="hint" data-fx>${esc(opt.fixed.map(f=>f.name).join(', '))} (${gbp(opt.fixed.reduce((t,f)=>t+f.sub,0))}) ${o.fixedNote||'comes with any of the work.'}</p>` : ''}
      <div class="sec-tot"><span>Total${opt.vatRate?' inc VAT':''}</span><b data-tot></b></div>
      <p class="err" data-err hidden>Tick at least one.</p>
      <div class="vb-actions" style="margin-top:14px"><button class="btn" type="button" data-x>Cancel</button><button class="btn pri" type="button" data-ok>${esc(o.ok||'Save')}</button></div>`;
    document.body.appendChild(dlg);
    const names = ()=> [...dlg.querySelectorAll('[data-sec]:checked')].map(b=>opt.sections[+b.dataset.sec].name);
    const upd = ()=>{ const n = names(); dlg.querySelector('[data-tot]').textContent = n.length ? gbp(pickPrice(opt, n, o.withFixed).total) : '—'; dlg.querySelector('[data-err]').hidden = true; };
    dlg.querySelectorAll('[data-sec]').forEach(b=> b.onchange = upd); upd();
    const fin = v=>{ dlg.close(); dlg.remove(); resolve(v); };
    dlg.querySelector('[data-ok]').onclick = ()=>{ const n = names(); if(!n.length){ dlg.querySelector('[data-err]').hidden = false; return; } fin(n); };
    dlg.querySelector('[data-x]').onclick = ()=> fin(null);
    dlg.addEventListener('cancel', e=>{ e.preventDefault(); fin(null); });
    dlg.showModal();
  });
}
// staff record which parts the customer accepted (e.g. they replied by email). Returns true when saved.
async function setAcceptedWork(q){
  const opt = optionsOf(q);
  const names = await pickSections(q, {title:'Which work did they accept?', intro:'Untick anything the customer doesn\'t want. The quote stays as it was sent; this records what they said yes to.', preset:acceptedNames(q)||undefined, ok:'Mark as accepted'});
  if(!names) return false;
  const p = pickPrice(opt, names), all = names.length===opt.sections.length;
  const upd = {status:'accepted', follow_up_at:null, accepted_sections: all ? null : names, accepted_total: all ? null : p.total};
  if(!q.accepted_at) upd.accepted_at = new Date().toISOString();
  const {error} = await sb.from('quotes').update(upd).eq('id', q.id);
  if(error){ flash('Not saved: ' + (isNetErr(error)?'no connection':error.message)); return false; }
  Object.assign(q, upd);
  const l = quotes.find(x=>x.id===q.id); if(l){ Object.assign(l, upd); LS.set('purgoQuotes', quotes); }
  if(editing && editing.id===q.id){ pricing.status = 'accepted'; render(); }
  renderFollowUps(); renderQuoteList();
  flash(all ? 'Marked as accepted: all of the work' : `Marked as accepted: ${names.join(', ')} (${gbp(p.total)})`);
  return true;
}
function renderCustomerQuote(o){
  lastQuoteModel = quoteModel(o);
  $('qPreview').innerHTML = quoteHTML(lastQuoteModel);
}

/* ---------- save / load ---------- */
const FORM_SKIP = /^(r_|ch_|pw_|sw_)/;
function snapshot(){
  const f = {};
  document.querySelectorAll('.col input[id], .col select[id]').forEach(el=>{ if(FORM_SKIP.test(el.id)) return; f[el.id] = el.type==='checkbox' ? el.checked : el.value; });
  const out = {form:f, pwRows:JSON.parse(JSON.stringify(pwRows)), rfRows:JSON.parse(JSON.stringify(rfRows)), swRows:JSON.parse(JSON.stringify(swRows)), rfChems:chemList('rf').slice(), ctype, pricedWith: isLocked() ? pricing.snap : priceSnap()};
  if(customNotes!==null) out.notes = customNotes.slice();
  if(window.PURGO_MEASURE && typeof MEASURE!=='undefined'){ const m = MEASURE.snapshot(); if(m.length) out.measures = m; }
  return out;
}
function restore(s){
  // a website enquiry's draft only fills in what the customer told us: start it from a blank form
  if(s.source==='website' && !s.pricedWith){ const r = refStr, pr = pricing, n = quoteNo; $('newJob').click(); refStr = r; pricing = pr; quoteNo = n; }
  ctype = s.ctype||'res';
  document.querySelectorAll('#ctype button').forEach(x=>x.classList.toggle('on', x.dataset.v===ctype));
  $('comBox').hidden = ctype!=='com';
  pwRows = (s.pwRows||[]).map(normRow);
  // quotes saved before roof sections existed had one roof: turn it into a single section
  const f0 = s.form || {};
  rfRows = Array.isArray(s.rfRows) && s.rfRows.length ? s.rfRows.map(r=>Object.assign(newRf(1), r))
    : [Object.assign(newRf(1), {sqm: f0.rfA!=null ? +f0.rfA||0 : 70, pitch: f0.rfP||'std', cover: f0.rfT||'concrete', method: f0.rfM||'scrape'})];
  swRows = Array.isArray(s.swRows) ? s.swRows.map(r=>Object.assign(newSw(2), r)) : [];
  customNotes = Array.isArray(s.notes) ? s.notes.slice() : null;
  rfChems = Array.isArray(s.rfChems) ? s.rfChems.slice() : (s.form && s.form.rfChem ? [s.form.rfChem] : []);
  if(window.PURGO_MEASURE && typeof MEASURE!=='undefined') MEASURE.restore(s.measures||[]);
  renderPw(); renderRf(); renderRfChem();
  DISC.forEach(([k])=>{ $('ds'+k+'V').value=0; $('ds'+k+'T').value='pct'; $('ds'+k+'R').value=''; });   // quotes saved before discounts existed have none
  $('email').value = ''; $('wnPrice').value = 'builder'; $('wnOwn').value = 0; $('wnFreq').value = '4'; $('wnFcOn').checked = false; $('wnFcT').value = 'pct'; $('wnFcV').value = R.firstClean;   // quotes saved before own-price existed used the builder
  Object.entries(s.form||{}).forEach(([id,v])=>{ const el=$(id); if(!el) return; if(el.type==='checkbox') el.checked=!!v; else el.value=v; });
  ramsTouched = true;   // a saved quote keeps the RAMS choice it was saved with
  renderSw(); syncSvc(); resolvePc(); render();
}
$('qNotes').addEventListener('input', e=>{ e.stopPropagation(); customNotes = $('qNotes').value.split('\n').map(x=>x.replace(/^\s*[•\-*]\s*/, '').trim()).filter(Boolean); render(); });
// pressing Enter in the notes box starts the next note with a bullet
$('qNotes').addEventListener('keydown', e=>{ if(e.key!=='Enter' || e.shiftKey) return; e.preventDefault(); const b = e.target, a = b.selectionStart, z = b.selectionEnd;
  b.setRangeText('\n• ', a, z, 'end'); b.dispatchEvent(new Event('input', {bubbles:true})); });
$('qNotesReset').onclick = ()=>{ customNotes = null; render(); };

/* ---------- quote PDF ---------- */
function loadScript(src){ return new Promise((ok, bad)=>{ if(document.querySelector(`script[data-src="${src}"]`)) return ok(); const s = document.createElement('script'); s.src = src; s.dataset.src = src; s.onload = ok; s.onerror = ()=>bad(new Error('Could not load '+src+'. Check your connection.')); document.head.appendChild(s); }); }
async function imgData(src){ const b = await (await fetch(src)).blob(); return await new Promise(r=>{ const fr = new FileReader(); fr.onload = ()=>r(fr.result); fr.readAsDataURL(b); }); }
// Save before sending so the customer's copy carries its number (skipped with no signal; it then says Draft)
async function ensureNumber(){
  if(!navigator.onLine || !sb || !ME) return;
  const o = last || calc();
  if(!(o.sub>0 || o.priced) || (!$('addr').value.trim() && !normPc($('pc').value))) return;
  await saveQuote(false);
}
async function quotePdf(){
  await ensureNumber();
  const m = lastQuoteModel; if(!m || !m.groups.length){ flash('Add some work to the quote first'); return; }
  const btn = $('pdfQ'); btn.disabled = true; const label = btn.textContent; btn.textContent = 'Making PDF…';
  try{
    const doc = await buildQuotePdf(m);
    doc.save(pdfName(m));
    flash('Quote PDF saved');
  }catch(e){ flash('Could not make the PDF: ' + (e.message||e)); }
  btn.disabled = false; btn.textContent = label;
}
const pdfName = m => `${m.fileRef.replace(/–/g,'-').replace(/[\\/:*?"<>|]/g,'').slice(0,80)}.pdf`;
// the customer's PDF; with opts.acceptUrl the "how to accept" box links to the online quote
async function buildQuotePdf(m, opts){
  opts = opts || {};
  {
    await loadScript('vendor/jspdf-2.5.2.umd.min.js'); await loadScript('vendor/pdf-fonts.js?v=1');
    const { jsPDF } = window.jspdf;
    const doc = new jsPDF({unit:'mm', format:'a4'});
    doc.addFileToVFS('pjs-r.ttf', PURGO_PDF_FONTS.regular); doc.addFont('pjs-r.ttf', 'PJS', 'normal');
    doc.addFileToVFS('pjs-b.ttf', PURGO_PDF_FONTS.bold); doc.addFont('pjs-b.ttf', 'PJS', 'bold');
    const NAVY = [19,47,71], WATER = [50,105,134], SOFT = [226,239,247], LINE = [212,228,238], MUTED = [83,112,138];
    const PW = 210, L = 18, R = PW-18, W = R-L, BOTTOM = 272;
    let y = 18;
    const font = (w, size, col) => { doc.setFont('PJS', w); doc.setFontSize(size); doc.setTextColor(...(col||NAVY)); };
    const footer = () => { const n = doc.getNumberOfPages(); for(let i=1;i<=n;i++){ doc.setPage(i); doc.setDrawColor(...LINE); doc.line(L, 282, R, 282);
      font('normal', 8.5, MUTED); doc.text('Purgō, family run exterior cleaning  ·  Tel 07930 877034  ·  www.purgo-clean.com', L, 287); doc.text(`Page ${i} of ${n}`, R, 287, {align:'right'}); } };
    const room = h => { if(y + h > BOTTOM){ doc.addPage(); y = 18; return true; } return false; };
    // header: logo left, quote details right
    const logo = await imgData('brand/logo-navy.png');
    doc.addImage(logo, 'PNG', L, y-4, 22, 24);
    font('bold', 20); doc.text('Quote', R, y+4, {align:'right'});
    font('normal', 10, MUTED); doc.text(`Ref ${m.ref}`, R, y+10, {align:'right'}); doc.text(`Date ${m.date}`, R, y+15, {align:'right'}); doc.text('Valid for 30 days', R, y+20, {align:'right'});
    y += 32;
    if(m.customer || m.address){
      font('bold', 8.5, WATER); doc.text('PREPARED FOR', L, y); y += 5;
      if(m.customer){ font('bold', 11.5); doc.text(m.customer, L, y); y += 5.5; }
      if(m.address){ font('normal', 10.5); doc.splitTextToSize(m.address, W).forEach(t=>{ doc.text(t, L, y); y += 5; }); }
      y += 5;
    }
    // table
    const head = () => { doc.setFillColor(...NAVY); doc.rect(L, y, W, 8, 'F'); font('bold', 10, [255,255,255]); doc.text('Item', L+3, y+5.4); doc.text('Price', R-3, y+5.4, {align:'right'}); y += 8; };
    const row = (label, amt, opts={}) => {
      font(opts.bold?'bold':'normal', 10.5);
      const lines = doc.splitTextToSize(label, W-38); const h = Math.max(7.5, lines.length*4.8 + 3);
      if(room(h)) head();
      lines.forEach((t,i)=> doc.text(t, opts.right ? R-38 : L+3, y+5 + i*4.8, opts.right?{align:'right'}:undefined));
      if(amt!=null) doc.text(gbp(amt), R-3, y+5, {align:'right'});
      doc.setDrawColor(...LINE); doc.line(L, y+h, R, y+h); y += h;
    };
    head();
    m.groups.forEach(g=>{
      if(room(8 + 7.5*2)) head();
      doc.setFillColor(...SOFT); doc.rect(L, y, W, 7, 'F'); font('bold', 8.5, WATER); doc.text(g.name.toUpperCase(), L+3, y+4.8, {charSpace:.3}); y += 7;
      g.lines.forEach(l=> row(l.label, l.amt));
      row(`${g.name} subtotal`, g.sub, {bold:true, right:true});
    });
    if(room(30)) head();
    y += 1;
    row('Subtotal', m.sub, {right:true});
    if(m.vat) row(`VAT ${m.vatRate}%`, m.vat, {right:true});
    doc.setFillColor(...NAVY); doc.rect(L, y, W, 10, 'F'); font('bold', 12, [255,255,255]);
    doc.text(`Total${m.vat?'':' (no VAT)'}`, R-38, y+6.6, {align:'right'}); doc.text(gbp(m.total), R-3, y+6.6, {align:'right'}); y += 14;
    if(m.annual){ font('normal', 10.5); const t = doc.splitTextToSize(`Price per visit. ${m.annual.visits} visits per year = ${gbp(m.annual.total)} a year.`, W); room(t.length*5); t.forEach(s=>{ doc.text(s, L, y); y += 5; }); y += 3; }
    { font('normal', 10); const t = doc.splitTextToSize(opts.acceptUrl ? ACCEPT_ONLINE : ACCEPT_TEXT, W-10); const h = 9 + t.length*4.6 + 3 + (opts.acceptUrl ? 7 : 0); room(h);
      doc.setFillColor(...SOFT); doc.rect(L, y, W, h, 'F'); doc.setFillColor(...WATER); doc.rect(L, y, 1.4, h, 'F');
      font('bold', 11); doc.text(ACCEPT_TITLE, L+5, y+6.2); font('normal', 10); t.forEach((s,i)=> doc.text(s, L+5, y+11.5+i*4.6));
      if(opts.acceptUrl){ font('bold', 10, WATER); doc.textWithLink('Accept this quote online  ›', L+5, y+11.5+t.length*4.6+3, {url:opts.acceptUrl}); }
      y += h + 7; }
    if(m.notes.length){
      room(14); font('bold', 8.5, WATER); doc.text('NOTES', L, y, {charSpace:.3}); y += 5.5;
      font('normal', 10);
      m.notes.forEach(n=>{ const t = doc.splitTextToSize(n, W-5); if(room(t.length*4.6+1.5)){ font('normal', 10); }
        doc.text('•', L+0.5, y); t.forEach((s,i)=> doc.text(s, L+5, y + i*4.6)); y += t.length*4.6 + 1.5; });
    }
    footer();
    return doc;
  }
}
$('pdfQ').onclick = quotePdf;
function renderLock(o, today){
  const bar = $('lockBar'); if(!bar) return;
  if(!pricing.snap || pricing.status==='draft'){ bar.hidden = true; return; }
  bar.hidden = false;
  const when = new Date(pricing.snap.at).toLocaleDateString('en-GB');
  if(isLocked()){
    const diff = today && Math.abs(today.total - o.total) >= 0.01;
    bar.className = 'lockbar';
    bar.innerHTML = `<b>Prices locked</b> · ${pricing.status[0].toUpperCase()+pricing.status.slice(1)}, priced ${when}.${ROLE==='admin'?' Profit uses today\'s costs.':''} You can still add discounts or change the work; it stays at these prices.`
      + (diff ? ` Today's prices would be <b>${gbp(today.total)}</b>.` : ' Today\'s prices give the same total.')
      + ` <button class="linkbtn" type="button" id="lockUpdate">Update to current prices</button>`;
  } else {
    bar.className = 'lockbar cur';
    bar.innerHTML = `<b>Using today's prices.</b> Press Update quote to keep them, then send the customer the new version. <button class="linkbtn" type="button" id="lockUndo">Keep the ${when} prices</button>`;
  }
}
document.addEventListener('click', e=>{
  if(e.target.id==='lockUpdate'){ pricing.current = true; render(); flash('Repriced at today\'s prices. Update quote to keep it.'); }
  else if(e.target.id==='lockUndo'){ pricing.current = false; render(); }
});
function slug(s){ return (s||'').toLowerCase().replace(/[^a-z0-9]+/g,'-').replace(/^-|-$/g,'').slice(0,80) || 'x'; }
function flash(t){ const m=$('toast'); m.textContent=t; m.hidden=false; clearTimeout(flash.t); flash.t=setTimeout(()=>m.hidden=true,3500); }
/* ---------- events ---------- */
document.addEventListener('input', e=>{
  const t = e.target;
  if(t.dataset.rk){ const v=parseFloat(t.value); if(!isNaN(v)){ R[t.dataset.rk]=v; markRatesDirty(); document.querySelectorAll(`[data-r="${t.dataset.rk}"]`).forEach(el=>el.textContent=v); if(t.dataset.rk==='chemApp') renderChems(); if(/^swP_/.test(t.dataset.rk)) renderSw(); } }
  else if(t.dataset.cf){ const c=R.chems[+t.dataset.ci]; c[t.dataset.cf] = t.dataset.cf==='name' ? t.value : t.dataset.cf==='app' ? (parseFloat(t.value)>0 ? parseFloat(t.value) : null) : (parseFloat(t.value)||0); markRatesDirty(); if(t.dataset.cf==='name') refreshChemSelects(); }
  else if(t.dataset.f){ const r=pwRows[+t.dataset.i]; r[t.dataset.f] = t.type==='checkbox' ? t.checked : t.value; }
  else if(t.dataset.rf){ const r=rfRows[+t.dataset.ri]; if(r) r[t.dataset.rf] = t.value; }
  else if(t.dataset.sw){ const r=swRows[+t.dataset.si]; if(r) r[t.dataset.sw] = t.dataset.sw==='name' ? t.value : (parseFloat(t.value)||0); }
  if(t.id==='pc') resolvePc();
  if(t.id==='diesel'||t.id==='petrol') markRatesDirty();
  render();
});
document.addEventListener('change', e=>{ const rt = e.target;
  if(rt.id==='swMode'){ if(rt.value==='measured' && !swRows.length) swRows.push(newSw(1)); renderSw(); render(); return; }
  if(rt.dataset && rt.dataset.rf){ const r = rfRows[+rt.dataset.ri]; if(r){ r[rt.dataset.rf] = rt.value;
    // a felt / membrane section can't be scraped: switch it to low pressure wash
    if(rt.dataset.rf==='cover' && rt.value==='flat' && r.method!=='lpw'){ r.method = 'lpw'; renderRf(); } } render(); return; }
  if(e.target.dataset.addchem && e.target.value){ const l = chemList(e.target.dataset.addchem); if(!l.includes(e.target.value)) l.push(e.target.value); if(e.target.dataset.addchem==='rf') renderRfChem(); else renderPw(); render(); return; } if(e.target.dataset.f){ const i=+e.target.dataset.i; const r=pwRows[i]; r[e.target.dataset.f] = e.target.type==='checkbox'?e.target.checked:e.target.value; if(e.target.dataset.f==='surf' && r.surf==='block'){ r.sand = true; const cb=$('pw_d_'+i); if(cb) cb.checked = true; } } if(e.target.classList.contains('svc')) syncSvc(); render(); });
document.addEventListener('click', e=>{
  const t = e.target;
  if(t.dataset.rmchem!==undefined){ const [k, id] = t.dataset.rmchem.split('|'); const l = chemList(k); const j = l.indexOf(id); if(j>=0) l.splice(j,1); if(k==='rf') renderRfChem(); else renderPw(); render(); }
  if(t.dataset.rmpw!==undefined){ pwRows.splice(+t.dataset.rmpw,1); renderPw(); render(); }
  if(t.dataset.rmsw!==undefined){ swRows.splice(+t.dataset.rmsw,1); renderSw(); render(); }
  if(t.dataset.rmrf!==undefined){ rfRows.splice(+t.dataset.rmrf,1); if(!rfRows.length) rfRows=[newRf(1)]; renderRf(); render(); }
  if(t.dataset.delchem!==undefined){ const id=R.chems[+t.dataset.delchem].id; removedChems.push(id); R.chems.splice(+t.dataset.delchem,1); pwRows.forEach(r=>{ normRow(r); r.chems = r.chems.filter(x=>x!==id); }); if(rfChems) rfChems = rfChems.filter(x=>x!==id); markRatesDirty(); renderChems(); renderPw(); render(); }
});
$('pc').addEventListener('blur', ()=>{ const v=$('pc').value; if(normPc(v).length>=5){ $('pc').value = fmtPc(v); resolvePc(); render(); } });
$('addSw').onclick = ()=>{ swRows.push(newSw(swRows.length+1)); renderSw(); render(); };
$('addRf').onclick = ()=>{ rfRows.push(newRf(rfRows.length+1)); renderRf(); render(); };
$('addPw').onclick = ()=>{ pwRows.push({name:'Area '+(pwRows.length+1),surf:'block',sqm:0,soil:'normal',sand:true,chems:[]}); renderPw(); render(); };
$('addChem').onclick = ()=>{ R.chems.push({id:'c'+Date.now(),name:'New chemical',cost:0,cover:10,markup:0}); markRatesDirty(); renderChems(); render(); };
$('resetRates').onclick = ()=>{ const keep = R.chems; R = Object.assign(clone(DEF), {chems:keep}); markRatesDirty(); renderRates(); renderPw(); render(); };
document.querySelectorAll('#ctype button').forEach(b=> b.onclick = ()=>{
  ctype = b.dataset.v; document.querySelectorAll('#ctype button').forEach(x=>x.classList.toggle('on', x===b));
  $('comBox').hidden = ctype!=='com';
  if(ctype==='com'){ $('wnMode').value='count'; }
  render();
});
$('copyQ').onclick = async ()=>{
  // the save runs inside the copy so phones keep the tap permission while it finishes
  const ready = ensureNumber().catch(()=>{}).then(()=>{ const m = lastQuoteModel || quoteModel(last || calc()); return {html:quoteHTML(m), text:quoteText(m)}; });
  const done = msg => { $('copied').textContent = msg; $('copied').hidden = false; setTimeout(()=>$('copied').hidden = true, 2500); };
  let html, text;
  try{
    if(window.ClipboardItem && navigator.clipboard && navigator.clipboard.write){
      await navigator.clipboard.write([new ClipboardItem({'text/html': ready.then(r=>new Blob([r.html], {type:'text/html'})), 'text/plain': ready.then(r=>new Blob([r.text], {type:'text/plain'}))})]);
      return done('Copied. Paste into an email to keep the table.');
    }
    ({html, text} = await ready); await navigator.clipboard.writeText(text); done('Copied');
  }catch(e){
    try{ ({html, text} = await ready); await navigator.clipboard.writeText(text); done('Copied'); }
    catch(e2){ const r = document.createRange(); r.selectNodeContents($('qPreview')); const sel = getSelection(); sel.removeAllRanges(); sel.addRange(r); done('Selected. Press copy on your keyboard.'); }
  }
};
// Quotes tab: the saved list, with New quote (a blank form) and, while one's in progress, a way back to it
function quoteInProgress(){ const o = last || calc(); return !!(editing || o.sub>0 || o.priced || $('cust').value.trim() || $('addr').value.trim()); }
function syncQuoteBtns(){ const b = $('qCarry'); if(!b) return; const on = quoteInProgress(); b.hidden = !on; if(on){ const c = $('cust').value.trim(); b.textContent = editing ? `Back to ${fullRef()}` : `Back to unsaved quote${c ? ' – ' + c : ''}`; } }
$('qNew').onclick = ()=>{ $('newJob').click(); show('quote'); };
$('qCarry').onclick = ()=> show('quote');
$('qBackList').onclick = ()=> show('quotes');
$('newJob').onclick = ()=>{
  ['cust','addr','pc','phone','email','jobNotes','gtRepD','cxOtherD','milesOv'].forEach(id=>$(id).value='');
  ['adj','gtM','gtGuard','gtFas','gtRep','wnCount','wnCons','wnOwn','cxOther','coPerm','otherCost'].forEach(id=>$(id).value=0); DISC.forEach(([k])=>{ $('ds'+k+'V').value=0; $('ds'+k+'T').value='pct'; $('ds'+k+'R').value=''; }); $('wnPrice').value='builder'; $('wnFreq').value='4'; $('wnFcT').value='pct'; $('wnFcV').value=R.firstClean; ramsTouched = false;
  $('workers').value=1; ['wSetup','wCx','wPw','wGt','wWn','wRf','wSw','wSp','wTower'].forEach(id=>$(id).value=''); $('spN').value=0; $('spSt').value='2'; $('spSoil').value='normal'; $('swMode').value='standard'; $('swType').value='S2'; $('rfPos').value=1; $('coFreq').value=1;
  document.querySelectorAll('#cxList input, #gtCons, #gtHeavy, #wnFirst, #wnFcOn, #coOoh, #coInd, #coBar').forEach(c=>c.checked=false);
  pwRows=[{name:'Driveway',surf:'block',sqm:0,soil:'normal',sand:true,chems:[]}];
  rfRows=[newRf(1)]; renderRf();
  swRows=[]; renderSw();
  rfChems = null; customNotes = null; loc = null; makeRef(); renderPw(); renderRfChem(); render();
  if(typeof setQuoteAccount==='function') setQuoteAccount(null);
  setQuoteSite(null);
  if(window.PURGO_MEASURE && typeof MEASURE!=='undefined') MEASURE.restore([]);
};



/* =====================================================================
   Hosted app: sign-in, shared price list, saved quotes, admin, offline
   ===================================================================== */
const CFG = window.PURGO_CONFIG || {};
const sb = (CFG.url && CFG.key && window.supabase) ? window.supabase.createClient(CFG.url, CFG.key, {auth:{persistSession:true, autoRefreshToken:true, detectSessionInUrl:true}}) : null;
const LS = {
  get(k,d){ try{ const v = localStorage.getItem(k); return v ? JSON.parse(v) : d; }catch(e){ return d; } },
  set(k,v){ try{ localStorage.setItem(k, JSON.stringify(v)); }catch(e){} },
  del(k){ try{ localStorage.removeItem(k); }catch(e){} }
};
let editing = null; // {id, ref} of the saved quote currently open
const round2 = n => Math.round((+n||0)*100)/100;
// Christmas tree on the sign-in screen, 1 November to 6 January (Twelfth Night) every year
(function(){ const d = new Date(), m = d.getMonth(), day = d.getDate(); const t = document.getElementById('xmasTree');
  if(t && (m===10 || m===11 || (m===0 && day<=6))) t.removeAttribute('hidden'); })();
// Snow behind the sign-in box, same dates as the tree. Stops once signed in; off for reduced-motion settings.
(function(){
  const d = new Date(), m = d.getMonth(), day = d.getDate();
  if(!(m===10 || m===11 || (m===0 && day<=6))) return;
  if(window.matchMedia && matchMedia('(prefers-reduced-motion: reduce)').matches) return;
  const login = document.getElementById('view-login'); if(!login) return;
  const cv = document.createElement('canvas'); cv.className = 'snow'; cv.setAttribute('aria-hidden','true');
  document.body.appendChild(cv);
  const ctx = cv.getContext('2d');
  let W = 0, H = 0, dpr = 1, flakes = [], running = false, last = 0;
  function size(){
    dpr = Math.min(2, window.devicePixelRatio || 1); W = innerWidth; H = innerHeight;
    cv.width = W*dpr; cv.height = H*dpr; ctx.setTransform(dpr,0,0,dpr,0,0);
    const want = Math.round(Math.min(160, Math.max(50, W*H/9000)));
    while(flakes.length < want) flakes.push(make(true));
    flakes.length = want;
  }
  function make(anyY){ const r = 1 + Math.random()*2.6;
    return {x: Math.random()*W, y: anyY ? Math.random()*H : -10, r, vy: 18 + r*14 + Math.random()*10, sway: Math.random()*Math.PI*2, sw: .4 + Math.random()*1.1, a: .55 + Math.random()*.4}; }
  function colour(){ // pale blue on the light background, white on dark
    const bg = getComputedStyle(document.documentElement).getPropertyValue('--bg').trim();
    const n = parseInt(bg.replace('#',''),16); const lum = isNaN(n) ? 255 : ((n>>16)&255)*.3 + ((n>>8)&255)*.59 + (n&255)*.11;
    return lum > 128 ? '109,167,196' : '255,255,255';
  }
  function frame(t){
    if(login.hidden || document.hidden){ running = false; ctx.clearRect(0,0,W,H); cv.style.display = 'none'; return; }
    const dt = Math.min(.05, (t - (last||t))/1000); last = t;
    const c = colour(); ctx.clearRect(0,0,W,H);
    for(const f of flakes){
      f.y += f.vy*dt; f.sway += f.sw*dt; f.x += Math.sin(f.sway)*12*dt;
      if(f.y > H+10){ Object.assign(f, make(false)); }
      if(f.x < -10) f.x = W+10; else if(f.x > W+10) f.x = -10;
      ctx.beginPath(); ctx.arc(f.x, f.y, f.r, 0, Math.PI*2); ctx.fillStyle = `rgba(${c},${f.a})`; ctx.fill();
    }
    requestAnimationFrame(frame);
  }
  function start(){ if(running || login.hidden || document.hidden) return; running = true; last = 0; cv.style.display = ''; requestAnimationFrame(frame); }
  size(); addEventListener('resize', size);
  // start whenever the sign-in screen is showing
  new MutationObserver(start).observe(login, {attributes:true, attributeFilter:['hidden']});
  document.addEventListener('visibilitychange', start);
  start();
})();

/* ---------- property details (supabase/property-details.sql) ----------
   Kept on portfolio properties, account sites and residential addresses, typed in by hand, so future quotes start
   pre-filled: windows, roof sections, pressure washing areas, gutters & fascia, and anything else on site (solar panels…). */
const PD = (()=>{
  const blank = () => ({windows:{count:'', type:'S', storeys:'2', conservatory:false, sills:true, notes:''},
    roof:{storeys:'2', moss:'moderate', sections:[], notes:''}, pw:{areas:[], notes:''},
    gutters:{m:'', storeys:'2', guards:'', fascia:'', conservatory:false, notes:''}, other:[]});
  function norm(d){
    const b = blank(); d = d && typeof d==='object' ? d : {};
    ['windows','roof','pw','gutters'].forEach(k=> b[k] = Object.assign(b[k], d[k]||{}));
    b.roof.sections = Array.isArray(b.roof.sections) ? b.roof.sections : []; b.pw.areas = Array.isArray(b.pw.areas) ? b.pw.areas : [];
    b.other = Array.isArray(d.other) ? d.other : []; if(d.updated_at) b.updated_at = d.updated_at; if(d.updated_by) b.updated_by = d.updated_by;
    return b;
  }
  const o = (pairs, cur) => pairs.map(([k,l])=>`<option value="${k}" ${String(cur)===String(k)?'selected':''}>${l}</option>`).join('');
  const ST = [['1','1'],['2','2'],['3','3'],['4','4+']], WT = [['T','Terrace'],['S','Semi-detached'],['D','Detached']];
  const MOSS = [['light','Light'],['moderate','Moderate'],['heavy','Heavy']], SOIL = [['light','Light'],['normal','Normal'],['heavy','Heavy']];
  const inp = (path, v, attrs='') => `<input data-pd="${path}" value="${esc(v==null?'':v)}" ${attrs}>`;
  const chk = (path, v, label) => `<label class="ck"><input type="checkbox" data-pd="${path}" ${v?'checked':''}>${label}</label>`;
  const sel = (path, pairs, v) => `<select data-pd="${path}">${o(pairs, v)}</select>`;
  // opts.gutters === false: the gutters are kept elsewhere (a portfolio property's survey)
  function editor(d, opts={}){
    const w = d.windows, r = d.roof, p = d.pw, g = d.gutters;
    return `<div class="pd-ed">
      <h4 class="pf-h4">Windows</h4><div class="fields">
        <label class="f">Number of windows${inp('windows.count', w.count, 'type="number" min="0"')}</label>
        <label class="f">House type${sel('windows.type', WT, w.type)}</label>
        <label class="f">Storeys${sel('windows.storeys', ST, w.storeys)}</label>
        <div class="f">${chk('windows.sills', w.sills, 'Sills')}${chk('windows.conservatory', w.conservatory, 'Conservatory')}</div>
        <label class="f wide">Notes${inp('windows.notes', w.notes, 'placeholder="e.g. Velux on the rear, leaded front bay"')}</label></div>
      <h4 class="pf-h4">Roof</h4><div class="fields">
        <label class="f">Storeys${sel('roof.storeys', [['1','1 (bungalow)'],['2','2'],['3','3']], r.storeys)}</label>
        <label class="f">Moss${sel('roof.moss', MOSS, r.moss)}</label></div>
        ${r.sections.map((x,i)=>`<div class="fields pd-row"><label class="f">Section<input data-pdrow="roof.sections" data-i="${i}" data-k="name" value="${esc(x.name||'')}"></label><label class="f">Area (m²)<input type="number" min="0" data-pdrow="roof.sections" data-i="${i}" data-k="sqm" value="${esc(x.sqm||'')}"></label>
          <label class="f">Pitch<select data-pdrow="roof.sections" data-i="${i}" data-k="pitch">${o(Object.entries(RF_PITCH), x.pitch||'std')}</select></label><label class="f">Covering<select data-pdrow="roof.sections" data-i="${i}" data-k="cover">${o(Object.entries(RF_COVER), x.cover||'concrete')}</select></label><button class="btn sm rm" type="button" data-pdrm="roof.sections" data-i="${i}">Remove</button></div>`).join('')}
        <div class="pf-lenbar"><button class="btn sm" type="button" data-pdadd="roof.sections">+ Roof section</button></div>
        <label class="f">Roof notes${inp('roof.notes', r.notes, 'placeholder="e.g. flat garage roof, satellite dish"')}</label>
      <h4 class="pf-h4">Pressure washing</h4>
        ${p.areas.map((x,i)=>`<div class="fields pd-row"><label class="f">Area<input data-pdrow="pw.areas" data-i="${i}" data-k="name" value="${esc(x.name||'')}"></label><label class="f">Surface<select data-pdrow="pw.areas" data-i="${i}" data-k="surf">${o(Object.entries(SURF).map(([k,v])=>[k,v[0]]), x.surf||'block')}</select></label>
          <label class="f">m²<input type="number" min="0" data-pdrow="pw.areas" data-i="${i}" data-k="sqm" value="${esc(x.sqm||'')}"></label><label class="f">Soiling<select data-pdrow="pw.areas" data-i="${i}" data-k="soil">${o(SOIL, x.soil||'normal')}</select></label><button class="btn sm rm" type="button" data-pdrm="pw.areas" data-i="${i}">Remove</button></div>`).join('')}
        <div class="pf-lenbar"><button class="btn sm" type="button" data-pdadd="pw.areas">+ Area (driveway, patio, path…)</button></div>
        <label class="f">Notes${inp('pw.notes', p.notes, 'placeholder="e.g. tap at the side, drains by the garage"')}</label>
      ${opts.gutters===false ? '' : `<h4 class="pf-h4">Gutters &amp; fascia</h4><div class="fields">
        <label class="f">Gutter length (m)${inp('gutters.m', g.m, 'type="number" min="0"')}</label>
        <label class="f">Storeys${sel('gutters.storeys', ST, g.storeys)}</label>
        <label class="f">Downpipe guards${inp('gutters.guards', g.guards, 'type="number" min="0"')}</label>
        <label class="f">Fascia &amp; soffit (m)${inp('gutters.fascia', g.fascia, 'type="number" min="0"')}</label>
        <div class="f">${chk('gutters.conservatory', g.conservatory, 'Conservatory gutters')}</div>
        <label class="f wide">Notes${inp('gutters.notes', g.notes)}</label></div>`}
      <h4 class="pf-h4">Other</h4>
        ${d.other.map((x,i)=>`<div class="fields pd-row"><label class="f">Item<input data-pdrow="other" data-i="${i}" data-k="name" value="${esc(x.name||'')}" placeholder="e.g. Solar panels"></label><label class="f">How many / size<input data-pdrow="other" data-i="${i}" data-k="qty" value="${esc(x.qty||'')}" placeholder="e.g. 12"></label><label class="f wide">Notes<input data-pdrow="other" data-i="${i}" data-k="notes" value="${esc(x.notes||'')}"></label><button class="btn sm rm" type="button" data-pdrm="other" data-i="${i}">Remove</button></div>`).join('')}
        <div class="pf-lenbar"><button class="btn sm" type="button" data-pdadd="other">+ Something else (solar panels, cladding, signage…)</button></div>
    </div>`;
  }
  const get = (d, path) => path.split('.').reduce((a,k)=>a[k], d);
  // onChange(redraw): redraw is true when rows were added or removed
  function bind(box, d, onChange){
    box.querySelectorAll('[data-pd]').forEach(e=> e.addEventListener(e.type==='checkbox'||e.tagName==='SELECT'?'change':'input', ()=>{
      const ks = e.dataset.pd.split('.'), last = ks.pop(), obj = ks.reduce((a,k)=>a[k], d);
      obj[last] = e.type==='checkbox' ? e.checked : e.value; onChange(false); }));
    box.querySelectorAll('[data-pdrow]').forEach(e=> e.addEventListener(e.tagName==='SELECT'?'change':'input', ()=>{ get(d, e.dataset.pdrow)[+e.dataset.i][e.dataset.k] = e.value; onChange(false); }));
    box.querySelectorAll('[data-pdadd]').forEach(b=> b.onclick = ()=>{ const a = get(d, b.dataset.pdadd), k = b.dataset.pdadd;
      a.push(k==='roof.sections' ? {name: a.length ? 'Roof section '+(a.length+1) : 'Main roof', sqm:'', pitch:'std', cover:'concrete'} : k==='pw.areas' ? {name: a.length ? 'Area '+(a.length+1) : 'Driveway', surf:'block', sqm:'', soil:'normal'} : {name:'', qty:'', notes:''});
      onChange(true); });
    box.querySelectorAll('[data-pdrm]').forEach(b=> b.onclick = ()=>{ get(d, b.dataset.pdrm).splice(+b.dataset.i, 1); onChange(true); });
  }
  function summary(d){
    d = norm(d); const out = [], w = d.windows, r = d.roof, g = d.gutters;
    if(+w.count) out.push(`${w.count} windows (${(WT.find(x=>x[0]===w.type)||[])[1]||''}, ${w.storeys==='4'?'4+':w.storeys} storey${w.storeys==='1'?'':'s'}${w.conservatory?', conservatory':''})`);
    const rs = r.sections.filter(x=>+x.sqm); if(rs.length) out.push(`Roof ${rs.reduce((t,x)=>t+(+x.sqm||0),0)} m² in ${rs.length} section${rs.length===1?'':'s'}`);
    const pa = d.pw.areas.filter(x=>+x.sqm); if(pa.length) out.push(pa.map(x=>`${x.name||'Area'} ${x.sqm} m²`).join(', '));
    if(+g.m) out.push(`Gutters ${g.m} m${+g.fascia?`, fascia ${g.fascia} m`:''}`);
    d.other.filter(x=>x.name).forEach(x=> out.push(`${x.name}${x.qty?' ×'+x.qty:''}`));
    return out.join(' · ');
  }
  const empty = d => !summary(d) && !['windows','roof','pw','gutters'].some(k=>norm(d)[k].notes);
  // start the open quote from the details (gutters can be given separately, e.g. from a portfolio survey)
  function toQuote(d, gut){
    d = norm(d); const w = d.windows, r = d.roof, g = gut || d.gutters, set = (id, v)=>{ const el = $(id); if(!el || v==null || v==='') return; if(el.type==='checkbox') el.checked = !!v; else el.value = v; };
    const on = (id, v)=>{ const el = $(id); if(el) el.checked = !!v; };
    on('on-wn', +w.count>0); set('wnCount', w.count); set('wnType', w.type); set('wnSt', w.storeys); set('wnSills', w.sills);
    on('on-gt', +g.m>0); set('gtM', g.m); set('gtSt', g.storeys); set('gtGuard', g.guards); set('gtFas', g.fascia); set('gtCons', g.conservatory);
    const rs = r.sections.filter(x=>+x.sqm);
    on('on-rf', rs.length>0); if(rs.length){ rfRows = rs.map(x=>({name:x.name||'Roof', sqm:+x.sqm||0, pitch:x.pitch||'std', cover:x.cover||'concrete', method:'scrape'})); set('rfSt', r.storeys); set('rfMoss', r.moss); }
    const pa = d.pw.areas.filter(x=>+x.sqm);
    on('on-pw', pa.length>0); if(pa.length) pwRows = pa.map(x=>({name:x.name||'Area', surf:x.surf||'block', sqm:+x.sqm||0, soil:x.soil||'normal', sand:true, chems:[]}));
    const extra = [w.conservatory?'Conservatory':'', w.notes, r.notes, d.pw.notes, g.notes, ...d.other.filter(x=>x.name).map(x=>`${x.name}${x.qty?' ×'+x.qty:''}${x.notes?' ('+x.notes+')':''}`)].filter(Boolean);
    if(extra.length){ const n = $('jobNotes'); if(n) n.value = [n.value, 'On site: ' + extra.join('; ')].filter(Boolean).join(' · '); }
    renderPw(); renderRf(); syncSvc(); render();
  }
  return {blank, norm, editor, bind, summary, empty, toQuote};
})();

const VIEWS = ['login','home','today','accounts','jobs','invoices','quote','quotes','portfolio','portal','marketing','admin','measure'];
// the account the open quote belongs to (set when starting a quote from an account, or by the database on save)
let quoteAccount = null;
function setQuoteAccount(id, name, no){
  quoteAccount = id || null;
  const el = $('qAcc'); if(!el) return;
  el.hidden = !id;
  if(id) el.innerHTML = `Account: <button class="linkbtn" type="button" data-goacc="${esc(id)}">${esc(name||'View account')}${no?` · AC-${no}`:''}</button> <button class="linkbtn" type="button" data-unacc title="Save this quote to whichever account matches the customer details">change</button>`;
}
document.addEventListener('click', e=>{
  const g = e.target.closest('[data-goacc]'); if(g && typeof ACCOUNTS!=='undefined'){ ACCOUNTS.open(g.dataset.goacc); return; }
  if(e.target.closest('[data-unacc]')){ setQuoteAccount(null); flash('When you save, the quote will join the account matching the customer details'); }
});
// the portfolio property the open quote is for (started from a property page); saved as quotes.portfolio_site_id
let quoteSite = null;
function setQuoteSite(id, label){
  quoteSite = id || null;
  const el = $('qSite'); if(!el) return;
  el.hidden = !id;
  if(id) el.innerHTML = `Portfolio property: <b>${esc(label||'linked')}</b> <button class="linkbtn" type="button" data-unsite title="Don't link this quote to the portfolio property">unlink</button>`;
}
document.addEventListener('click', e=>{ if(e.target.closest('[data-unsite]')){ setQuoteSite(null); flash('This quote won\'t be linked to the portfolio property'); } });
async function showQuoteSite(id){
  if(!id){ setQuoteSite(null); return; }
  setQuoteSite(id);
  try{ const {data} = await sb.from('portfolio_sites').select('id,ref,name,address,portfolios(name)').eq('id', id).maybeSingle();
    if(data && quoteSite===id) setQuoteSite(id, `${data.ref}. ${data.name||data.address||''}${data.portfolios?' ('+data.portfolios.name+')':''}`); }catch(e){}
}
async function showQuoteAccount(id){
  if(!id){ setQuoteAccount(null); return; }
  setQuoteAccount(id);
  try{ const {data} = await sb.from('accounts').select('id,name,account_no').eq('id', id).maybeSingle(); if(data && quoteAccount===id) setQuoteAccount(data.id, data.name, data.account_no); }catch(e){}
}
const isNetErr = e => !navigator.onLine || /fetch|network|Failed to fetch|Load failed/i.test(String(e && (e.message||e)));

function syncEditing(){
  const b = $('saveCopy'); if(b) b.hidden = !editing;
  const mj = $('q2jobBtn'); if(mj){ mj.hidden = !editing; mj.textContent = 'Make job'; mj.dataset.acc = '';
    if(editing && editing.id && sb){ const id = editing.id;
      Promise.all([sb.from('quotes').select('id,status,account_id,lines,options,job_type,total,sub,vat,accepted_sections,accepted_total').eq('id', id).maybeSingle(),
        sb.from('jobs').select('id,quote_id,quote_sections,status,account_id,visits(status)').eq('quote_id', id)]).then(([q, j])=>{
        if(!editing || editing.id!==id || !q.data) return;
        const st = quoteJobState(q.data, (j.data||[]).map(x=>Object.assign(x, {booked:(x.visits||[]).some(v=>v.status==='booked'||v.status==='done')})));
        if(st && st.full){ mj.textContent = st.booked ? '✓ Job booked' : '✓ Job made – book it'; mj.dataset.acc = st.account_id||q.data.account_id||''; }
        else if(st) mj.textContent = 'Make another job';
      }).catch(()=>{}); } }
  const s = $('saveQ'); if(s) s.textContent = editing ? 'Update quote' : 'Save quote';
  if(typeof WEBSITE!=='undefined') WEBSITE.showForQuote(editing && editing.id);
}
/* ---------- Admin: a settings menu, each section opened on its own (#admin/<section>) ---------- */
const ADMIN_SECS = {business:'Your business', pricing:'Prices and costs', email:'Email', invoicing:'Invoicing and payments', reminders:'Customer messages', growth:'Reviews & repeat work', letters:'Intro letters', website:'Website enquiries', staff:'Staff', activity:'Activity log'};
let adminSec = '';
function adminOpen(sec){
  sec = ADMIN_SECS[sec] ? sec : '';
  adminSec = sec;
  $('admHome').hidden = !!sec;
  document.querySelectorAll('#view-admin .adm-sec').forEach(d=> d.hidden = d.dataset.sec !== sec);
  $('admBack').hidden = !sec;
  $('admTitle').textContent = sec ? ADMIN_SECS[sec] : 'Admin';
  $('admSub').hidden = !!sec;
  $('admRateBar').hidden = !(sec==='pricing' || sec==='staff');
  $('saveRates').hidden = sec !== 'pricing';
  if(sec==='pricing' && ratesDirty===false) renderRates();
  if(sec==='staff') loadStaff();
  if(sec==='email' && typeof MAIL!=='undefined') MAIL.renderAdmin();
  if(sec==='invoicing' && typeof INVOICES!=='undefined') INVOICES.renderAdmin();
  if(sec==='reminders' && typeof REMINDERS!=='undefined') REMINDERS.renderAdmin();
  if(sec==='business' && typeof REMINDERS!=='undefined') REMINDERS.renderBusiness();
  if(sec==='growth' && typeof GROWTH!=='undefined') GROWTH.renderAdmin();
  if(sec==='letters' && typeof LETTERS!=='undefined') LETTERS.renderAdmin();
  if(sec==='website' && typeof WEBSITE!=='undefined') WEBSITE.renderAdmin();
  if(sec==='activity') renderActivity();
}
document.querySelectorAll('#admHome [data-sec]').forEach(b=> b.onclick = ()=>{ location.hash = '#admin/' + b.dataset.sec; });
$('admBack').onclick = ()=>{ location.hash = '#admin'; };
// the logo goes to Home (customers to their portal); already there, it refreshes the dashboard
document.querySelector('.topbar .brand').onclick = e=>{ e.preventDefault(); if(!ME) return; if(location.hash==='#home' && typeof HOME!=='undefined'){ HOME.refresh(true); window.scrollTo(0,0); } else show('home'); };

function show(view, sub){
  if(ROLE==='customer' && view!=='login') view = 'portal';           // customers only ever see their portal
  if(view==='portal' && ROLE!=='customer' && !(typeof PORTAL!=='undefined' && PORTAL.isPreview())) view = 'portfolio';
  if(view==='admin' && ROLE!=='admin') view = 'quote';
  if(view==='measure' && !window.PURGO_MEASURE) view = 'quote';
  if(!ME && view!=='login') view = 'login';
  VIEWS.forEach(v=> $('view-'+v).hidden = v!==view);
  document.querySelectorAll('.nav button[data-view]').forEach(b=>b.classList.toggle('on', b.dataset.view===view || (view==='quote' && b.dataset.view==='quotes')));
  $('nav').hidden = !ME || ROLE==='customer'; $('tbUser').hidden = !ME;
  $('net').hidden = ROLE==='customer';
  const want = '#' + view + (view==='admin' && ADMIN_SECS[sub] ? '/' + sub : '');
  if(view!=='login' && location.hash!==want) history.replaceState(null,'',want);
  if(ME && view!=='login') logView(view==='admin' && sub ? 'admin/' + sub : view);
  if(view==='quotes'){ loadQuotes(); syncQuoteBtns(); }
  if(view==='portfolio' && typeof PORTFOLIO!=='undefined') PORTFOLIO.onShow();
  if(view==='portal' && typeof PORTAL!=='undefined') PORTAL.onShow();
  if(view==='accounts' && typeof ACCOUNTS!=='undefined') ACCOUNTS.onShow();
  if(view==='jobs' && typeof JOBS!=='undefined') JOBS.onShow();
  if(view==='invoices' && typeof INVOICES!=='undefined') INVOICES.onShow();
  if(view==='admin') adminOpen(sub);
  if(view==='home' && typeof HOME!=='undefined') HOME.onShow();
  if(view==='today' && typeof TODAY!=='undefined') TODAY.onShow();
  if(view==='marketing' && typeof LETTERS!=='undefined') LETTERS.onShow();
  window.scrollTo(0,0);
}
document.querySelectorAll('.nav button[data-view]').forEach(b=> b.onclick = ()=>{
  if(b.dataset.view==='admin' && ratesDirty===false) renderRates();
  if(b.dataset.view==='measure' && typeof MEASURE!=='undefined'){ MEASURE.open(null); return; }
  show(b.dataset.view);
});
window.addEventListener('hashchange', ()=>{ const [v, sub] = location.hash.slice(1).split('/'); if(!VIEWS.includes(v) || v==='login') return; if(v==='measure' && typeof MEASURE!=='undefined' && document.getElementById('view-measure').hidden){ MEASURE.open(null); return; } show(v, sub); });

/* ---------- network status & offline outbox ---------- */
function outbox(){ return LS.get('purgoOutbox:'+(ME&&ME.id), []); }
function setOutbox(a){ LS.set('purgoOutbox:'+(ME&&ME.id), a); updateNet(); }
function updateNet(){
  const n = $('net'); if(!n) return;
  const q = ME ? outbox().length : 0;
  n.classList.toggle('off', !navigator.onLine);
  n.textContent = navigator.onLine ? (q ? `${q} to upload` : 'Online') : (q ? `Offline · ${q} waiting` : 'Offline');
}
window.addEventListener('online', ()=>{ updateNet(); if(ROLE==='customer') return; flushOutbox(); if(ME) loadPriceBook().catch(()=>{}); });
window.addEventListener('offline', updateNet);
async function flushOutbox(){
  if(!sb || !ME || !navigator.onLine) return;
  let box = outbox(); if(!box.length) return;
  const left = []; let stop = false;
  for(const item of box){
    if(stop){ left.push(item); continue; }
    try{ const saved = await pushQuote(item.rec, item.addr, item.costs); if(item.rec.ref===refStr){ quoteNo = saved.quote_no; editing = {id:saved.id, ref:refStr}; syncEditing(); render(); } }
    catch(e){ left.push(item); if(isNetErr(e)) stop = true; }
  }
  setOutbox(left);
  if(left.length < box.length) flash(`Uploaded ${box.length-left.length} saved quote${box.length-left.length>1?'s':''}`);
}

/* ---------- sign-in ---------- */
function loginMsg(err, msg){ $('lgErr').hidden = !err; $('lgErr').textContent = err||''; $('lgMsg').hidden = !msg; $('lgMsg').textContent = msg||''; }
$('loginForm').addEventListener('submit', async e=>{
  e.preventDefault(); if(!sb) return;
  loginMsg(); $('lgBtn').disabled = true; $('lgBtn').textContent = 'Signing in…';
  const {data, error} = await sb.auth.signInWithPassword({email:$('lgEmail').value.trim(), password:$('lgPass').value});
  $('lgBtn').disabled = false; $('lgBtn').textContent = 'Sign in';
  if(error){ loginMsg(/invalid/i.test(error.message) ? 'That email and password do not match. Check them and try again.' : error.message); return; }
  $('lgPass').value = '';
  justSignedIn = true;
  await enter(data.user);
});
$('lgForgot').onclick = async ()=>{
  const email = $('lgEmail').value.trim();
  if(!email){ loginMsg('Enter your email address first, then press Forgotten your password.'); return; }
  const {error} = await sb.auth.resetPasswordForEmail(email, {redirectTo: location.origin + location.pathname});
  loginMsg(error ? error.message : '', error ? '' : 'Check your email for a link to set a new password.');
};
$('resetForm').addEventListener('submit', async e=>{
  e.preventDefault();
  const {error} = await sb.auth.updateUser({password:$('rsPass').value});
  if(error){ loginMsg(error.message); return; }
  $('resetForm').hidden = true; $('loginForm').hidden = false; loginMsg('', 'Password saved.');
  const {data:{session}} = await sb.auth.getSession(); if(session) await enter(session.user);
});
// the "set your password" link from a welcome or new-password email: /?setup=<token>
const SETUP = new URLSearchParams(location.search).get('setup');
async function setupFn(body){
  const {data, error} = await sb.functions.invoke('customer-accounts', {body});
  if(error){ let m = error.message; try{ const j = await error.context.json(); if(j && j.error) m = j.error; }catch(e){} throw new Error(m); }
  if(data && data.error) throw new Error(data.error);
  return data;
}
function setupDone(){ history.replaceState(null, '', location.pathname + location.hash); }
async function startSetup(){
  show('login'); $('loginForm').hidden = true; $('resetForm').hidden = true; loginMsg();
  try{
    const r = await setupFn({action:'checkSetup', token:SETUP});
    const first = String(r.name||'').trim().split(/\s+/)[0];
    $('suTitle').textContent = r.purpose==='reset' ? 'Set a new password' : `Welcome${first?', '+first:''}`;
    $('suHint').textContent = `${r.purpose==='reset' ? 'Choose a new password' : 'Choose a password'} for ${r.email}. You'll use it with your email address to sign in from now on.`;
    $('suEmail').value = r.email; $('lgEmail').value = r.email;
    $('setupForm').hidden = false; $('suPass').focus();
  }catch(e){ setupDone(); $('loginForm').hidden = false; loginMsg(e.message); }
}
$('setupForm').addEventListener('submit', async e=>{
  e.preventDefault();
  const a = $('suPass').value, b = $('suPass2').value;
  if(a.length < 8){ loginMsg('Use at least 8 characters.'); return; }
  if(a !== b){ loginMsg('The two passwords are different.'); return; }
  loginMsg(); $('suBtn').disabled = true; $('suBtn').textContent = 'Saving…';
  try{
    const r = await setupFn({action:'setPassword', token:SETUP, password:a});
    setupDone();
    const {data, error} = await sb.auth.signInWithPassword({email:r.email, password:a});
    $('setupForm').hidden = true; $('suPass').value = ''; $('suPass2').value = '';
    if(error){ $('loginForm').hidden = false; loginMsg('', 'Password saved. Sign in with it below.'); return; }
    await enter(data.user);
  }catch(err){ loginMsg(err.message); }
  $('suBtn').disabled = false; $('suBtn').textContent = 'Save password and sign in';
});
$('signOut').onclick = async ()=>{
  if(outbox().length && !confirmInline('signOut', 'Quotes are still waiting to upload. Tap Sign out again to sign out anyway.')) return;
  if(ME) LS.del('purgoPB:'+ME.id);
  LS.del('purgoAddr'); LS.del('purgoQuotes'); quotes = []; addresses = []; quotesLoaded = false;
  if(typeof PORTFOLIO!=='undefined') PORTFOLIO.reset();
  if(typeof PORTAL!=='undefined') PORTAL.reset();
  if(typeof ACCOUNTS!=='undefined') ACCOUNTS.reset();
  if(typeof HOME!=='undefined') HOME.reset();
  if(typeof TODAY!=='undefined') TODAY.reset();
  if(typeof JOBS!=='undefined') JOBS.reset();
  if(typeof MAIL!=='undefined') MAIL.stop();
  $('newJob').click(); $('on-gt').checked = false; $('on-wn').checked = false; $('on-rf').checked = false; $('on-pw').checked = true; syncSvc();
  await sb.auth.signOut().catch(()=>{});
  ME = null; ROLE = null; document.body.classList.remove('is-admin','is-customer');
  show('login');
};
const _confirm = {};
function confirmInline(key, msg){ if(_confirm[key] && Date.now()-_confirm[key] < 6000){ delete _confirm[key]; return true; } _confirm[key] = Date.now(); flash(msg); return false; }

async function enter(user){
  ME = {id:user.id, email:user.email, name:user.email.split('@')[0]};
  let prof = null;
  try{
    const {data, error} = await sb.rpc('my_profile');
    if(error) throw error; prof = data; if(prof) LS.set('purgoMe:'+user.id, prof);
  }catch(e){ prof = LS.get('purgoMe:'+user.id, null); }
  if(prof && !prof.active){ await sb.auth.signOut(); ME = null; show('login'); loginMsg('Your account is switched off. Ask Purgō to switch it back on.'); return; }
  if(prof && prof.name) ME.name = prof.name;
  $('who').textContent = ME.name;
  if(prof && prof.role==='customer'){                 // customer login: their portal only, no prices or staff data
    ROLE = 'customer'; document.body.classList.add('is-customer'); document.body.classList.remove('is-admin');
    sb.rpc('portal_event', {p_kind:'portal_open'}).then(()=>{}, ()=>{});   // Purgō sees when they last came in
    show('portal'); return;
  }
  document.body.classList.remove('is-customer');
  try{ await loadPriceBook(); }
  catch(e){
    // a customer login that slipped past the check above (e.g. no saved details offline): send it to the portal
    try{ const {data:me} = await sb.rpc('my_profile'); if(me && me.role==='customer' && me.active){ LS.set('purgoMe:'+user.id, me); return enter(user); } }catch(x){}
    ME = null; show('login'); loginMsg(e.message || 'Could not load the price list.'); return;
  }
  loadAddresses();
  updateNet(); flushOutbox();
  makeRef();
  setTimeout(()=>checkFollowUps(true), 1500);
  const [v, sub] = location.hash.slice(1).split('/');
  logView(justSignedIn ? 'signin' : 'open'); justSignedIn = false;
  show(VIEWS.includes(v) && v!=='login' ? v : 'home', sub);
  render();
  if(typeof MAIL!=='undefined') MAIL.start();
}

/* ---------- price list ---------- */
async function loadPriceBook(){
  let pb;
  try{
    const {data, error} = await sb.rpc('price_book');
    if(error) throw error;
    pb = data; LS.set('purgoPB:'+ME.id, pb);
  }catch(e){
    pb = LS.get('purgoPB:'+ME.id, null); if(pb) pb = Object.assign({}, pb, {offline:true});
    if(!pb) throw new Error(isNetErr(e) ? 'You need a connection the first time you sign in on this device.' : (e.message||'Could not load the price list.'));
  }
  applyPB(pb);
}
function applyPB(pb){
  ROLE = pb.role;
  document.body.classList.toggle('is-admin', ROLE==='admin');
  const base = clone(DEF); delete base.chems;
  if(ROLE!=='admin') COST_KEYS.forEach(k=>delete base[k]);
  R = Object.assign(base, pb.rates||{});
  R.chems = (pb.chems||[]).map(c=>Object.assign({}, c));
  if(ROLE==='admin' && pb.fuel){ fuel = pb.fuel; $('diesel').value = fuel.diesel; $('petrol').value = fuel.petrol; showFuel(); }
  ratesDirty = false; removedChems = []; $('saveRates').disabled = true; lastPBLoad = Date.now();
  pbOffline = !!pb.offline; markBaseline();
  if(ROLE==='admin' && pbOffline) rateStatus('Showing the offline copy of the price list. Changes you make here save once you are back online, but only the fields you change.', '');
  renderRates(); refreshChemSelects(); renderPw(); renderSw(); render();
}
async function saveRatesNow(){
  clearTimeout(saveTimer);
  if(ROLE!=='admin' || !ratesDirty) return;
  if(saving){ saveAgain = true; return saving; }
  const btn = $('saveRates');
  saving = (async ()=>{
    ratesDirty = false; const removing = removedChems.slice();
    btn.disabled = true; rateStatus('Saving…', '');
    try{
      // rates: send only the ones changed here, merged into what is on the server now
      const changed = {}; Object.keys(DEF).forEach(k=>{ if(k!=='chems' && R[k]!==baseline.rates[k]) changed[k] = R[k]; });
      let r, rates = null;
      if(Object.keys(changed).length){
        r = await sb.from('settings').select('value').eq('key','rates').maybeSingle(); if(r.error) throw r.error;
        rates = Object.assign({}, (r.data && r.data.value) || {}, changed);
        r = await sb.from('settings').upsert({key:'rates', value:rates, updated_at:new Date().toISOString()}); if(r.error) throw r.error;
        Object.assign(baseline.rates, changed);
      }
      const d = num('diesel'), p = num('petrol');
      if(d!==fuel.diesel || p!==fuel.petrol){
        const nf = {diesel:d, petrol:p, date:new Date().toISOString().slice(0,10), source:'set by '+ME.name};
        r = await sb.from('settings').upsert({key:'fuel', value:nf, updated_at:new Date().toISOString()}); if(r.error) throw r.error;
        fuel = Object.assign({}, fuel, nf); showFuel();
      }
      // chemicals: only new rows and the fields changed on this device
      for(const [i, c] of R.chems.entries()){
        const now = chemRow(c, i), was = baseline.chems[c.id];
        if(!was){ r = await sb.from('chemicals').insert(chemDb(Object.assign({}, now, {active:true}))); if(r.error) throw r.error; baseline.chems[c.id] = chemRow(c,i); continue; }
        const diff = {}; CHEM_F.concat('sort').forEach(f=>{ if(now[f]!==was[f]) diff[f] = now[f]; });
        if(Object.keys(diff).length){ r = await sb.from('chemicals').update(chemDb(diff)).eq('id', c.id); if(r.error) throw r.error; Object.assign(was, diff); }
      }
      if(removing.length){ r = await sb.from('chemicals').update({active:false}).in('id', removing); if(r.error) throw r.error; removing.forEach(id=> delete baseline.chems[id]); }
      removedChems = removedChems.filter(id=>!removing.includes(id));
      // keep this device's offline copy in step (no re-draw, so typing isn't interrupted)
      if(!rates){ rates = {}; Object.keys(DEF).forEach(k=>{ if(k!=='chems') rates[k] = R[k]; }); }
      LS.set('purgoPB:'+ME.id, {role:'admin', rates, chems:R.chems.map(c=>({id:c.id, name:c.name, cost:+c.cost||0, cover:+c.cover||1, markup:+c.markup||0, app:c.app>0?+c.app:null})), fuel});
      lastPBLoad = Date.now();
      if(!ratesDirty) rateStatus('Saved ' + new Date().toLocaleTimeString('en-GB',{hour:'2-digit',minute:'2-digit'}) + '. Staff get it next time they open the app.', 'ok');
    }catch(e){
      ratesDirty = true; btn.disabled = false;
      rateStatus('NOT SAVED: ' + (isNetErr(e) ? 'no connection. It will try again when you are back online, or press Save now.' : (e.message||String(e))), 'bad');
    }
  })();
  await saving; saving = null;
  if(saveAgain){ saveAgain = false; if(ratesDirty) return saveRatesNow(); }
}
$('saveRates').onclick = ()=> saveRatesNow();
function rateStatus(t, cls){ const m=$('rateMsg'); clearTimeout(rateFlash.t); m.textContent=t; m.className = 'hint rate-status ' + (cls||''); m.hidden = !t; }
window.addEventListener('online', ()=>{ if(ratesDirty) saveRatesNow(); else if(pbOffline && ME) loadPriceBook().catch(()=>{}); });
document.addEventListener('visibilitychange', ()=>{
  if(document.visibilityState==='hidden'){ if(ratesDirty) saveRatesNow(); return; }
  // coming back to the app: pick up any price changes made on another device
  if(ME && !ratesDirty && !saving && Date.now()-lastPBLoad > 60000 && navigator.onLine){ lastPBLoad = Date.now(); loadPriceBook().catch(()=>{}); }
});
window.addEventListener('pagehide', ()=>{ if(ratesDirty) saveRatesNow(); });
function rateFlash(t){ const m=$('rateMsg'); m.textContent=t; m.hidden=false; clearTimeout(rateFlash.t); rateFlash.t=setTimeout(()=>m.hidden=true,5000); }
window.addEventListener('beforeunload', e=>{ if(ratesDirty && ROLE==='admin'){ e.preventDefault(); e.returnValue=''; } });

/* ---------- address library ---------- */
async function loadAddresses(){
  addresses = LS.get('purgoAddr', []);
  try{
    const {data, error} = await sb.from('addresses').select('line,postcode,customer,phone,email,notes,last_quoted').order('last_quoted', {ascending:false, nullsFirst:false}).limit(3000);
    if(error) throw error;
    addresses = data.map(a=>({line:a.line, postcode:a.postcode, customer:a.customer, phone:a.phone, email:a.email, notes:a.notes, lastQuoted:a.last_quoted}));
    LS.set('purgoAddr', addresses);
  }catch(e){}
}

/* ---------- save quote ---------- */
function buildRecord(o, ref){
  const line = $('addr').value.trim(), pc = fmtPc($('pc').value);
  const now = new Date().toISOString();
  const rec = {ref, customer:$('cust').value.trim(), address:line, postcode:pc, phone:$('phone').value.trim(), email:$('email').value.trim(), job_type:ctype,
    sub:round2(o.sub), vat:round2(o.vat), total:round2(o.total),
    lines:o.groups.filter(g=>g.lines.length).map(g=>({name:g.name, lines:g.lines.map(l=>({label:l.label, amt:round2(l.amt)}))})),
    options:quoteOptions(o), state:snapshot(), worksheet:worksheet(o), created_by_name:ME.name};
  if(quoteAccount) rec.account_id = quoteAccount;
  rec.portfolio_site_id = quoteSite || null;
  const addr = {key:slug(normPc(pc)+'-'+line), line, postcode:pc, customer:rec.customer, phone:rec.phone, email:rec.email, notes:$('jobNotes').value.trim(), lat:loc?loc.lat:null, lng:loc?loc.lng:null, last_quoted:now};
  if(quoteAccount) addr.account_id = quoteAccount;
  const costs = ROLE==='admin' ? costRecord(o) : null;
  return {rec, addr, costs};
}
// the job sheet saved with every quote and carried onto jobs made from it: the work line by line (with how each price was
// worked out), what was measured, time and crew, materials and kit, method notes and job notes. Costs stay admin-only (quote_costs).
function worksheet(o){
  const v = id => { const e = $(id); return e ? (e.type==='checkbox' ? e.checked : e.value) : null; }, on = id => !!v('on-'+id);
  const inputs = {};
  if(on('wn')) inputs.windows = {count:+v('wnCount')||0, type:v('wnType'), storeys:v('wnSt'), sills:v('wnSills'), first_clean:v('wnFirst'), how_often_weeks:+v('wnFreq')||null};
  if(on('gt')) inputs.gutters = {metres:+v('gtM')||0, storeys:v('gtSt'), guards:+v('gtGuard')||0, fascia_m:+v('gtFas')||0, conservatory:v('gtCons'), heavy:v('gtHeavy'), repairs:v('gtRepD')||''};
  if(on('rf')) inputs.roof = {storeys:v('rfSt'), moss:v('rfMoss'), tower:v('rfTw'), positions:+v('rfPos')||0, sections:rfRows.map(r=>({name:r.name, sqm:+r.sqm||0, pitch:RF_PITCH[r.pitch]||r.pitch, cover:RF_COVER[r.cover]||r.cover, method:RF_METHOD[r.method]||r.method}))};
  if(on('sp')) inputs.solar = {panels:+v('spN')||0, where:({1:'Ground / single storey', 2:'2 storey roof', 3:'3 storey roof'})[v('spSt')]||v('spSt'), soiling:v('spSoil')};
  if(on('sw')) inputs.render = {pricing:v('swMode')==='measured' ? 'Measured job' : 'Standard property', property:v('swMode')==='measured' ? null : (SW_TYPES.find(x=>x[0]===v('swType'))||[])[1],
    areas:swRows.filter(r=>swM2(r)>0).map(r=>({name:r.name, width_m:+r.w||0, height_m:+r.h||0, qty:+r.qty||0, less_m2:+r.less||0, sqm:swM2(r)}))};
  if(on('pw')) inputs.pressure = pwRows.filter(r=>+r.sqm>0).map(r=>({name:r.name, surface:(SURF[r.surf]||[r.surf])[0], sqm:+r.sqm||0, soiling:r.soil, sand:!!r.sand, grout:!!r.grout, chemicals:(r.chems||[]).map(id=>(R.chems.find(c=>c.id===id)||{}).name||id)}));
  return {v:1, made:new Date().toISOString(), crew:o.crew, onsite_h:Math.round(o.hours*100)/100, travel_h:Math.round(o.travelH*2*100)/100,
    tasks:o.tasks.map(t=>({label:t.label, hours:Math.round(t.dur*100)/100, workers:t.w})),
    groups:o.groups.filter(g=>g.lines.length).map(g=>({name:g.name, lines:g.lines.map(l=>({label:l.label, amt:round2(l.amt), detail:l.detail||'', hidden:!!l.fold, discount:!!l.disc}))})),
    materials:o.mats.map(m=>Object.assign({}, m)), inputs, method:o.notes.slice(), warnings:o.warn.map(w=>w[1]), job_notes:($('jobNotes')||{}).value||'',
    sub:round2(o.sub), vat:round2(o.vat), total:round2(o.total)};
}
function costRecord(o){ return {cost_total:round2(o.costTotal), profit:round2(o.profit), margin:Math.round(o.margin*10)/10, costs:{lines:o.costs.map(([l,v,d])=>({label:l, amt:round2(v), detail:d})), by_group:o.byGroup||{}, diesel:num('diesel'), petrol:num('petrol'), crew:o.crew, hours:Math.round(o.hours*100)/100}, computed_at:new Date().toISOString()}; }
async function pushQuote(rec, addr, costs){
  const {data, error} = await sb.from('quotes').upsert(rec, {onConflict:'ref'}).select('id,quote_no,account_id').single();
  if(error) throw error;
  // portfolio properties live on the portfolio, so they're kept out of the account's site list
  if((addr.line || addr.postcode) && !rec.portfolio_site_id) await sb.from('addresses').upsert(data.account_id ? Object.assign({}, addr, {account_id:addr.account_id||data.account_id}) : addr, {onConflict:'key'});
  if(costs){ const r = await sb.from('quote_costs').upsert(Object.assign({quote_id:data.id}, costs)); if(r.error) throw r.error; }
  return data;
}
async function saveQuote(asNew){
  const o = last || calc();
  if(!$('addr').value.trim() && !normPc($('pc').value)){ flash('Add an address or postcode first'); return; }
  if(!(o.sub>0 || o.priced)){ flash('Nothing priced yet'); return; }
  // a quote with no account yet: warn if the customer may already have one, before a duplicate is made
  if(!quoteAccount && navigator.onLine && sb && typeof ACCOUNTS!=='undefined'){
    const d = {name:$('cust').value.trim(), email:$('email').value.trim(), phone:$('phone').value.trim(), postcode:fmtPc($('pc').value), line:$('addr').value.trim()};
    $('saveQ').disabled = true;
    const pick = await ACCOUNTS.pickForQuote(d);
    $('saveQ').disabled = false;
    if(pick===null) return;
    if(pick && pick.id) setQuoteAccount(pick.id, pick.name, pick.account_no);
    else if(pick==='new'){
      const {data, error} = await sb.from('accounts').insert({name:d.name||d.line||'New customer', kind:ctype==='com'?'com':'res', phone:d.phone||null, email:d.email.toLowerCase()||null, billing_line:d.line||null, billing_postcode:d.postcode||null, created_by_name:ME.name}).select('id,name,account_no').single();
      if(error){ flash('Could not open the new account: ' + error.message); return; }
      setQuoteAccount(data.id, data.name, data.account_no);
    }
  }
  if(asNew) makeRef();
  const item = buildRecord(o, refStr); item.queuedAt = new Date().toISOString();
  const btn = $('saveQ'); btn.disabled = true;
  try{
    if(!navigator.onLine) throw new Error('offline');
    const saved = await pushQuote(item.rec, item.addr, item.costs);
    editing = {id:saved.id, ref:refStr}; quoteNo = saved.quote_no; pricing.snap = item.rec.state.pricedWith; pricing.current = false; syncEditing(); render();
    if(saved.account_id && saved.account_id!==quoteAccount) showQuoteAccount(saved.account_id);
    const relinked = await refreshCustomerCopy(saved.id);
    flash(relinked ? `Updated. The customer's online quote now shows ${gbp(last.total)}. Press Email quote to send them the new version.` : `Saved ${fullRef()}`);
    loadAddresses();
  }catch(e){
    if(isNetErr(e) || e.message==='offline'){
      setOutbox(outbox().filter(x=>x.rec.ref!==item.rec.ref).concat([item]));
      flash('Saved on this device. It will upload when you are back online.');
    } else flash('Could not save: ' + e.message);
  }
  btn.disabled = false;
}
// a sent quote that's been changed (e.g. a discount added): keep the customer's online quote in step,
// so their View and accept link shows the new price. Accepted / declined quotes keep what the customer answered.
async function refreshCustomerCopy(id){
  try{
    if(pricing.status!=='sent' || !lastQuoteModel) return false;
    const {data:q} = await sb.from('quotes').select('share_token,customer_html').eq('id', id).maybeSingle();
    if(!q || !q.share_token || !q.customer_html) return false;
    const html = quoteHTML(lastQuoteModel, {acceptUrl:`${location.origin}/q?t=${q.share_token}`});
    const undated = h => h.replace(/\d{1,2}\/\d{1,2}\/\d{4}/g, '');
    if(undated(html)===undated(q.customer_html)) return false;   // nothing changed but the date
    const {error} = await sb.rpc('share_quote', {p_quote:id, p_html:html});
    return !error;
  }catch(e){ return false; }
}
$('saveQ').onclick = ()=> saveQuote(false);
$('saveCopy').onclick = ()=> saveQuote(true);
$('q2jobBtn').onclick = ()=>{ const b = $('q2jobBtn');
  if(b.dataset.acc){ try{ sessionStorage.setItem('acTab', JSON.stringify({id:b.dataset.acc, tab:'jobs'})); }catch(e){} ACCOUNTS.open(b.dataset.acc); return; }
  if(editing && editing.id) quoteToJob(editing.id); };

/* ---------- saved quotes list ---------- */
let quotesLoaded = false;
let quotesLoading = false, quotesErr = '';
async function loadQuotes(){
  quotesLoading = true; renderQuoteList();
  if(!sb || !navigator.onLine){ if(!quotesLoaded) quotes = LS.get('purgoQuotes', []); renderQuoteList(); return; }
  try{
    const sel = 'id,ref,quote_no,status,customer,address,postcode,phone,email,total,created_at,created_by,created_by_name,sent_at,follow_up_at,follow_up_count,last_follow_up,viewed_at,last_viewed_at,view_count,accepted_at,accepted_name,accepted_sections,accepted_total,lines,options,sub,vat,job_type,valid_until,requote_at,updated_at,declined_at,status_by_name' + (ROLE==='admin' ? ',quote_costs(profit,margin)' : '');
    const {data, error} = await sb.from('quotes').select(sel).order('created_at', {ascending:false}).limit(500);
    if(error) throw error;
    quotes = data; quotesLoaded = true; LS.set('purgoQuotes', quotes);
    try{ const jq = await sb.from('jobs').select('id,quote_id,quote_sections,status,account_id,visits(status)').not('quote_id', 'is', null).limit(2000);
      quoteJobs = (jq.data||[]).map(j=>Object.assign(j, {booked:(j.visits||[]).some(v=>v.status==='booked'||v.status==='done')})); }catch(e){}
    if(typeof WEBSITE!=='undefined') await WEBSITE.loadTags();
    quotesErr = '';
  }catch(e){ if(!quotesLoaded) quotes = LS.get('purgoQuotes', []); quotesErr = isNetErr(e) ? 'Could not reach the server, so this is the copy saved on this device.' : ('Could not load saved quotes: ' + (e.message||e)); }
  quotesLoading = false;
  renderFollowUps();
  const by = $('qBy'), cur = by.value;
  const names = [...new Set(quotes.map(q=>q.created_by_name).filter(Boolean))].sort();
  by.innerHTML = '<option value="">Anyone</option>' + names.map(n=>`<option ${n===cur?'selected':''}>${esc(n)}</option>`).join('');
  renderQuoteList();
}
// Quotes page sort (remembered on this device). Ties go newest first.
const fmtDT = d => d ? new Date(d).toLocaleString('en-GB', {day:'numeric', month:'short', year:'numeric', hour:'2-digit', minute:'2-digit', timeZone:'Europe/London'}) : '';
const decidedAt = x => x.status==='accepted' ? (x.accepted_at || x.updated_at) : x.status==='declined' ? (x.declined_at || x.updated_at) : null;
const Q_ST_ORDER = {draft:0, sent:1, accepted:2, declined:3};
function sortQuotes(list, by){
  const t = d => d ? new Date(d).getTime() : 0, newest = (a,b)=> t(b.created_at) - t(a.created_at);
  const cmp = {
    added: newest,
    added_old: (a,b)=> t(a.created_at) - t(b.created_at),
    decided: (a,b)=> (t(decidedAt(b)) - t(decidedAt(a))) || newest(a,b),            // undecided quotes go last
    modified: (a,b)=> (t(b.updated_at||b.created_at) - t(a.updated_at||a.created_at)) || newest(a,b),
    status: (a,b)=> ((Q_ST_ORDER[a.status] ?? 9) - (Q_ST_ORDER[b.status] ?? 9)) || newest(a,b),
    creator: (a,b)=> String(a.created_by_name||'~').localeCompare(String(b.created_by_name||'~')) || newest(a,b)
  }[by] || newest;
  return list.sort(cmp);
}
// the accepted / declined line on a quote, with the date and time
function decidedLine(x){
  if(x.status==='accepted'){
    const when = x.accepted_at ? ' · ' + fmtDT(x.accepted_at) : '';
    const who = x.accepted_name && !x.status_by_name ? `online by ${esc(x.accepted_name)}` : x.status_by_name ? `by ${esc(x.status_by_name)}` : '';
    if(acceptedNames(x)) return `<small class="fu-next ok">Accepted only: ${esc(acceptedNames(x).join(', '))} · ${gbp(x.accepted_total)}${who ? ` (${who})` : ''}${when}</small>`;
    return who || when ? `<small class="fu-next ok">Accepted${who ? ' ' + who : ''}${when}</small>` : '';
  }
  if(x.status==='declined' && (x.declined_at || x.status_by_name)) return `<small class="fu-next">Declined${x.status_by_name ? ' by ' + esc(x.status_by_name) : ''}${x.declined_at ? ' · ' + fmtDT(x.declined_at) : ''}</small>`;
  return '';
}
function renderQuoteList(){
  const q = $('qSearch').value.trim().toLowerCase(), st = $('qStatus').value, by = $('qBy').value;
  const queued = ME ? outbox().map(x=>Object.assign({queued:true, status:'draft', created_at:x.queuedAt}, x.rec)) : [];
  const list = queued.concat(quotes).filter(x=>
    (!q || [x.customer,x.address,x.postcode,x.quote_no?noLabel(x.quote_no):'',x.quote_no||''].join(' ').toLowerCase().includes(q)) &&
    (!st || x.status===st) && (!by || x.created_by_name===by));
  sortQuotes(list, $('qSort').value);
  $('qSub').textContent = quotesLoading && !quotes.length ? 'Loading…' : `${quotes.length} saved${queued.length?` · ${queued.length} waiting to upload`:''}`;
  $('qList').innerHTML = list.length ? list.slice(0,200).map(x=>{
    const qc = Array.isArray(x.quote_costs) ? x.quote_costs[0] : x.quote_costs;
    const prof = ROLE==='admin' ? (qc ? `<small style="display:block;color:var(--muted);font-size:.72rem">${gbp(qc.profit)} · ${qc.margin}%</small>` : `<small style="display:block;color:var(--muted);font-size:.72rem">open for profit</small>`) : '';
    const status = x.queued ? '<span class="pill queued">Waiting</span>' :
      `<select data-status="${x.id}" aria-label="Status">${['draft','sent','accepted','declined'].map(s=>`<option value="${s}" ${s===x.status?'selected':''}>${s[0].toUpperCase()+s.slice(1)}</option>`).join('')}</select>`;
    return `<div class="qitem"><div class="m"><b>${esc(x.customer||x.address||x.ref)}</b>${!x.queued && typeof WEBSITE!=='undefined' ? WEBSITE.tag(x.id) : ''}<small>${esc(x.address||'')}${x.postcode?' · '+esc(x.postcode):''}</small>${quoteExpLine(x)}${x.status==='sent' && x.follow_up_at ? `<small class="fu-next">${new Date(x.follow_up_at)<=new Date() ? 'Follow-up due' : 'Follow up '+fmtDay(x.follow_up_at)}${x.follow_up_count?` · followed up ${x.follow_up_count}×`:''}</small>` : ''}${decidedLine(x) || (x.viewed_at && x.status==='sent' ? `<small class="fu-next">Customer opened it ${+x.view_count>1 ? `${x.view_count} times · last ${fmtDay(x.last_viewed_at||x.viewed_at)}` : fmtDay(x.viewed_at)}</small>` : '')}<small>${x.quote_no ? noLabel(x.quote_no) : 'Number given on upload'} · ${x.created_at?new Date(x.created_at).toLocaleDateString('en-GB'):''} · ${esc(x.created_by_name||'')}${$('qSort').value==='modified' && x.updated_at ? ' · last changed ' + fmtDT(x.updated_at) : ''}</small></div>${status}<div class="v">${gbp(x.total||0)}${prof}</div><div class="qacts">${!x.queued && x.status!=='declined' ? ((st=>st && st.full ? jobDoneBtn(x, st) : `<button class="btn sm ${x.status==='accepted'?'pri':''}" type="button" data-q2job="${x.id}">${st?'Make another job':'Make job'}</button>`)(quoteJobState(x, quoteJobs))) : ''}${!x.queued && (x.status==='sent'||x.status==='accepted') && optionsOf(x).sections.length>1 ? `<button class="btn sm" type="button" data-accwork="${x.id}">${x.status==='accepted'?'Accepted work':'Part accept'}</button>` : ''}<button class="btn sm" type="button" ${x.queued?`data-openq-local="${esc(x.ref)}"`:`data-openq="${x.id}"`}>Open</button>${x.queued ? `<button class="btn sm del" type="button" data-delq-local="${esc(x.ref)}">Delete</button>` : (ROLE==='admin' ? `<button class="btn sm del" type="button" data-delq="${x.id}">Delete</button>` : '')}</div></div>`;
  }).join('') : `<p class="hint">${quotesLoading && !quotes.length ? 'Loading saved quotes…' : quotes.length ? 'No quotes match the search or filters above.' : quotesErr ? '' : 'No saved quotes yet. Quotes appear here once someone saves one.'}</p>`;
  if(quotesErr) $('qList').insertAdjacentHTML('afterbegin', `<p class="note w">${esc(quotesErr)} <button class="btn sm" type="button" onclick="loadQuotes()">Try again</button></p>`);
}
['qSearch','qStatus','qBy'].forEach(id=> $(id).addEventListener('input', renderQuoteList));
$('qSort').value = LS.get('purgoQuoteSort', 'added') || 'added';
$('qSort').addEventListener('change', ()=>{ LS.set('purgoQuoteSort', $('qSort').value); renderQuoteList(); });
$('qRefresh').onclick = loadQuotes;
// a sent quote past its valid-until date (supabase/quote-expiry.sql): the customer can't accept it online any more.
// Emailing it again gives them a fresh 30 days.
const ukToday = () => new Date().toLocaleDateString('en-CA', {timeZone:'Europe/London'});
const quoteExpired = x => x.status==='sent' && !!x.valid_until && x.valid_until < ukToday();
const quoteExpLine = x => !quoteExpired(x) ? '' : x.requote_at
  ? `<small class="fu-next due">Customer asked for an updated quote ${fmtDay(x.requote_at)} – check the prices and email it again</small>`
  : `<small class="fu-next">Expired ${fmtDay(x.valid_until)} – email it again for a fresh 30 days</small>`;
// change a saved quote's status (Saved quotes list, emailing a quote). Returns false if it failed.
async function setQuoteStatus(id, st, quiet){
  const fresh = await sb.from('quotes').select('status,sent_at,follow_up_at,state').eq('id', id).maybeSingle();
  const q0 = fresh.data || quotes.find(x=>x.id===id) || {}, upd = {status:st};
  if(st==='sent'){ if(!q0.sent_at) upd.sent_at = new Date().toISOString(); if(!q0.follow_up_at || q0.status!=='sent') upd.follow_up_at = q0.follow_up_at && q0.status==='sent' ? q0.follow_up_at : addDays(R.fuFirst||3); }
  else upd.follow_up_at = null;   // accepted, declined or back to draft: no more reminders
  if(st!=='accepted'){ upd.accepted_sections = null; upd.accepted_total = null; }
  // a quote sent before prices were remembered: remember today's prices now so it stays fixed from here on
  if(st!=='draft' && q0.state && !q0.state.pricedWith) upd.state = Object.assign({}, q0.state, {pricedWith:priceSnap()});
  const {error} = await sb.from('quotes').update(upd).eq('id', id);
  if(error){ flash('Status not changed: ' + (isNetErr(error)?'no connection':error.message)); loadQuotes(); return false; }
  const q = quotes.find(x=>x.id===id); if(q){ Object.assign(q, upd); delete q.state; LS.set('purgoQuotes', quotes); }
  renderFollowUps(); renderQuoteList();
  if(!quiet && st==='sent' && upd.follow_up_at) flash(`Follow-up reminder set for ${fmtDay(upd.follow_up_at)}`);
  if(editing && editing.id===id){ pricing.status = st; if(upd.state) pricing.snap = upd.state.pricedWith; render(); }
  return true;
}
document.addEventListener('change', async e=>{
  const id = e.target.dataset && e.target.dataset.status; if(!id) return;
  const q = quotes.find(x=>x.id===id);
  // accepting a quote with more than one service: ask which parts (all ticked to start)
  if(e.target.value==='accepted' && q && optionsOf(q).sections.length>1){ if(!(await setAcceptedWork(q))) renderQuoteList(); return; }
  await setQuoteStatus(id, e.target.value);
});
// has the quote already been made into jobs? jobs: [{quote_id, quote_sections, booked}] for it.
// null = not yet; {full} = every part the customer took is on a job; {booked} = one of them has a visit booked or done
function quoteJobState(q, jobs){
  const js = (jobs||[]).filter(j=>j.quote_id===q.id && j.status!=='cancelled');
  if(!js.length) return null;
  const all = optionsOf(q).sections.map(x=>x.name), want = acceptedNames(q) || all;
  const done = js.flatMap(j=> Array.isArray(j.quote_sections) && j.quote_sections.length ? j.quote_sections : all);
  return {full: all.length<=1 || want.every(n=>done.includes(n)), booked: js.some(j=>j.booked), account_id: js[0].account_id};
}
const jobDoneBtn = (q, st) => `<button class="btn sm" type="button" data-q2acc="${esc(st.account_id||q.account_id||'')}" title="Open the customer's jobs">${st.booked ? '✓ Job booked' : '✓ Job made – book it'}</button>`;
let quoteJobs = [];   // jobs made from quotes, for the Quotes list
document.addEventListener('click', e=>{ const b = e.target.closest('[data-q2acc]'); if(!b || !b.dataset.q2acc) return; e.preventDefault();
  try{ sessionStorage.setItem('acTab', JSON.stringify({id:b.dataset.q2acc, tab:'jobs'})); }catch(x){} if(typeof ACCOUNTS!=='undefined') ACCOUNTS.open(b.dataset.q2acc); });
// make a quote into a job (Quotes list, or the open quote): accepted if it wasn't already, then the account's job form
async function quoteToJob(id){
  if(typeof ACCOUNTS==='undefined' || !ACCOUNTS.makeJob){ flash('Open the customer\'s account to make the job'); return; }
  const {data:q, error} = await sb.from('quotes').select('id,status,account_id,lines,options,job_type,total,sub,vat,accepted_sections,accepted_total').eq('id', id).maybeSingle();
  if(error || !q){ flash('Save the quote first'); return; }
  if(q.status==='declined'){ flash('This quote was declined – set it back to Sent or Accepted first'); return; }
  if(!q.account_id){ flash('This quote isn\'t linked to a customer account yet – open it and pick the account first'); return; }
  if(q.status!=='accepted'){
    if(!confirmInline('q2j'+id, 'Press Make job again to mark this quote as accepted and make a job from it')) return;
    const ok = optionsOf(q).sections.length>1 ? await setAcceptedWork(q) : await setQuoteStatus(id, 'accepted', true);
    if(!ok) return;
  }
  try{ sessionStorage.setItem('acTab', JSON.stringify({id:q.account_id, tab:'jobs'})); }catch(e){}
  ACCOUNTS.makeJob(id, q.account_id);
}
document.addEventListener('click', e=>{ const b = e.target.closest('[data-q2job]'); if(b){ e.preventDefault(); quoteToJob(b.dataset.q2job); } });
document.addEventListener('click', async e=>{
  const b = e.target.closest('[data-accwork]'); if(!b) return;
  const q = quotes.find(x=>x.id===b.dataset.accwork); if(q) await setAcceptedWork(q);
});
document.addEventListener('click', async e=>{
  const b = e.target.closest('[data-openq],[data-openq-local]'); if(!b) return;
  if(b.dataset.openqLocal){
    const it = outbox().find(x=>x.rec.ref===b.dataset.openqLocal); if(!it) return;
    refStr = it.rec.ref; quoteNo = null; pricing = {status:'draft', snap:it.rec.state.pricedWith||null, current:false}; restore(it.rec.state); editing = null; syncEditing(); showQuoteAccount(it.rec.account_id||null); showQuoteSite(it.rec.portfolio_site_id||null); show('quote'); return;
  }
  b.disabled = true;
  const {data, error} = await sb.from('quotes').select('id,ref,quote_no,status,state,account_id,portfolio_site_id,quote_costs(quote_id)').eq('id', b.dataset.openq).maybeSingle();
  b.disabled = false;
  if(error || !data){ flash('Could not open: ' + (error ? (isNetErr(error)?'no connection':error.message) : 'quote not found')); return; }
  refStr = data.ref; quoteNo = data.quote_no; pricing = {status:data.status||'draft', snap:(data.state&&data.state.pricedWith)||null, current:false}; restore(data.state); editing = {id:data.id, ref:data.ref}; syncEditing(); showQuoteAccount(data.account_id); showQuoteSite(data.portfolio_site_id);
  show('quote'); flash(`Opened ${fullRef()}`); logView('quote', `${fullRef()} ${data.customer||''}`.trim(), data.id);
  // admin: refresh the profit with today's costs (a locked quote's price doesn't change)
  if(ROLE==='admin' && (isLocked() || !(data.quote_costs && (Array.isArray(data.quote_costs) ? data.quote_costs.length : true)))){
    sb.from('quote_costs').upsert(Object.assign({quote_id:data.id}, costRecord(last||calc()))).then(()=>{});
  }
});

/* ---------- follow-up reminders ----------
   Marking a quote Sent sets a follow-up date. Due quotes show at the top of Saved quotes and as a
   count on the menu; "Followed up" sets the next date, Snooze moves it on, Stop ends the reminders. */
const DAY = 864e5;
function addDays(n, from){ return new Date((from ? new Date(from).getTime() : Date.now()) + (+n||0)*DAY).toISOString(); }
function fmtDay(iso){ const d = new Date(iso), t = new Date(); t.setHours(0,0,0,0); const dd = new Date(d); dd.setHours(0,0,0,0);
  const diff = Math.round((dd - t)/DAY);
  return diff===0 ? 'today' : diff===1 ? 'tomorrow' : diff===-1 ? 'yesterday' : diff<0 ? `${-diff} days ago` : d.toLocaleDateString('en-GB', {weekday:'short', day:'numeric', month:'short'}); }
const dueQuotes = () => quotes.filter(q=>q.status==='sent' && q.follow_up_at && new Date(q.follow_up_at) <= new Date()).sort((a,b)=>new Date(a.follow_up_at)-new Date(b.follow_up_at));
function renderFollowUps(){
  const due = dueQuotes();
  const nav = document.querySelector('.nav button[data-view="quotes"]');
  if(nav) nav.innerHTML = 'Quotes' + (due.length ? ` <span class="fu-badge" title="${due.length} to follow up">${due.length}</span>` : '');
  const card = $('fuCard'); if(!card) return;
  card.hidden = !due.length;
  if(!due.length) return;
  $('fuList').innerHTML = due.map(q=>{
    const sent = q.sent_at ? `sent ${fmtDay(q.sent_at)}` : 'sent';
    const done = q.follow_up_count ? ` · followed up ${q.follow_up_count}× (last ${fmtDay(q.last_follow_up)})` : '';
    const subj = encodeURIComponent(`Your Purgō quote ${q.quote_no ? noLabel(q.quote_no) : ''}`.trim());
    return `<div class="fu-item"><div class="m"><b>${esc(q.customer||q.address||'Customer')}</b><small>${q.quote_no?noLabel(q.quote_no)+' · ':''}${gbp(q.total||0)} · ${sent}${done} · due ${fmtDay(q.follow_up_at)}</small></div>
      <div class="fu-acts">${q.phone?`<a class="btn sm" href="tel:${esc(q.phone.replace(/[^\d+]/g,''))}">Call</a>`:''}${q.email?`<a class="btn sm" href="mailto:${esc(q.email)}?subject=${subj}">Email</a>`:''}
      <button class="btn sm pri" type="button" data-fu="done" data-id="${q.id}">Followed up</button><button class="btn sm" type="button" data-fu="snooze" data-id="${q.id}">Snooze 2 days</button><button class="btn sm" type="button" data-fu="stop" data-id="${q.id}">Stop</button></div></div>`;
  }).join('');
}
document.addEventListener('click', async e=>{
  const b = e.target.closest('[data-fu]'); if(!b) return;
  const q = quotes.find(x=>x.id===b.dataset.id); if(!q) return;
  const now = new Date().toISOString(), act = b.dataset.fu;
  const upd = act==='done' ? {follow_up_count:(q.follow_up_count||0)+1, last_follow_up:now, follow_up_at:addDays(R.fuAgain||7)}
            : act==='snooze' ? {follow_up_at:addDays(2)} : {follow_up_at:null};
  b.disabled = true;
  const {error} = await sb.from('quotes').update(upd).eq('id', q.id);
  if(error){ b.disabled = false; flash('Not saved: ' + (isNetErr(error)?'no connection':error.message)); return; }
  Object.assign(q, upd); LS.set('purgoQuotes', quotes);
  renderFollowUps(); renderQuoteList();
  flash(act==='done' ? `Next follow-up ${fmtDay(upd.follow_up_at)}` : act==='snooze' ? `Snoozed until ${fmtDay(upd.follow_up_at)}` : 'Reminders stopped for this quote');
});
// check on sign-in and whenever the app comes back to the front
async function checkFollowUps(announce){
  if(!sb || !ME || !navigator.onLine) return;
  await loadQuotes();
  const n = dueQuotes().length;
  if(announce && n) flash(`${n} quote${n>1?'s':''} to follow up. See Quotes.`);
}
document.addEventListener('visibilitychange', ()=>{ if(document.visibilityState==='visible' && ME) checkFollowUps(false); });

/* ---------- deleting quotes (admin; anyone can discard their own not-yet-uploaded quote) ---------- */
// first tap arms the button, second tap within 4 seconds deletes
document.addEventListener('click', async e=>{
  const b = e.target.closest('[data-delq],[data-delq-local]'); if(!b) return;
  if(!b.classList.contains('arm')){
    document.querySelectorAll('.del.arm').forEach(x=>{ x.classList.remove('arm'); x.textContent = 'Delete'; });
    b.classList.add('arm'); b.textContent = 'Tap again to delete';
    clearTimeout(b._t); b._t = setTimeout(()=>{ b.classList.remove('arm'); b.textContent = 'Delete'; }, 4000);
    return;
  }
  clearTimeout(b._t);
  if(b.dataset.delqLocal){
    const ref = b.dataset.delqLocal;
    setOutbox(outbox().filter(x=>x.rec.ref!==ref));
    if(refStr===ref){ editing = null; syncEditing(); }
    renderQuoteList(); flash('Quote deleted from this device'); return;
  }
  const id = b.dataset.delq, q = quotes.find(x=>x.id===id);
  b.disabled = true; b.textContent = 'Deleting…';
  const {error} = await sb.from('quotes').delete().eq('id', id);
  if(error){ b.disabled = false; b.classList.remove('arm'); b.textContent = 'Delete'; flash('Not deleted: ' + (isNetErr(error)?'no connection':error.message)); return; }
  quotes = quotes.filter(x=>x.id!==id); LS.set('purgoQuotes', quotes);
  if(editing && editing.id===id){ editing = null; quoteNo = null; syncEditing(); render(); } // the open quote becomes a new, unsaved one
  renderQuoteList();
  flash(`Deleted ${q && q.quote_no ? noLabel(q.quote_no) : 'quote'}${q && q.customer ? ' – '+q.customer : ''}`);
});

/* ---------- staff admin ---------- */
async function loadStaff(){
  if(ROLE!=='admin') return;
  const {data, error} = await sb.from('profiles').select('id,email,name,role,active,created_at').neq('role','customer').order('created_at');
  if(error){ $('staffList').innerHTML = `<p class="note w">Could not load staff: ${esc(error.message)}</p>`; return; }
  staff = data;
  $('staffList').innerHTML = data.map(p=>{
    const me = p.id===ME.id;
    return `<div class="qitem"><div class="m"><input data-sname="${p.id}" value="${esc(p.name||'')}" aria-label="Name" style="max-width:220px"><small>${esc(p.email)}${me?' · you':''}</small></div>
      <select data-srole="${p.id}" ${me?'disabled':''} aria-label="Role"><option value="staff" ${p.role==='staff'?'selected':''}>Staff</option><option value="admin" ${p.role==='admin'?'selected':''}>Admin</option></select>
      <label class="switch">${p.active?'On':'Off'}<input type="checkbox" data-sactive="${p.id}" ${p.active?'checked':''} ${me?'disabled':''}></label><span></span></div>`;
  }).join('');
}
document.addEventListener('change', async e=>{
  const t = e.target, d = t.dataset || {};
  let id, patch;
  if(d.srole){ id = d.srole; patch = {role:t.value}; }
  else if(d.sactive){ id = d.sactive; patch = {active:t.checked}; }
  else if(d.sname){ id = d.sname; patch = {name:t.value.trim()}; }
  else return;
  const {error} = await sb.from('profiles').update(patch).eq('id', id);
  if(error) rateFlash('Not saved: ' + error.message); else { rateFlash('Staff updated'); if(d.sactive) loadStaff(); }
});

/* ---------- service worker (offline + updates) ---------- */
if('serviceWorker' in navigator && location.protocol!=='file:'){
  navigator.serviceWorker.register('sw.js').then(reg=>{ setInterval(()=>reg.update().catch(()=>{}), 60*60*1000); }).catch(()=>{});
}

/* ---------- start ---------- */
async function boot(){
  renderCx(); renderRates(); renderPw(); renderRf(); syncSvc(); render(); updateNet();
  if(!sb){ show('login'); $('loginForm').hidden = true; loginMsg('This app is not connected to its database yet. Add the Supabase details to config.js.'); return; }
  sb.auth.onAuthStateChange((ev, session)=>{
    if(ev==='PASSWORD_RECOVERY'){ show('login'); $('loginForm').hidden = true; $('resetForm').hidden = false; loginMsg(); }
    if(ev==='SIGNED_OUT' && ME){ ME = null; ROLE = null; document.body.classList.remove('is-admin','is-customer'); if(typeof PORTAL!=='undefined') PORTAL.reset(); show('login'); }
  });
  if(SETUP){ await startSetup(); return; }
  const {data:{session}} = await sb.auth.getSession();
  if(session && !/type=recovery/.test(location.hash)) await enter(session.user);
  else if(!/type=recovery/.test(location.hash)) show('login');
}
boot();

['input','click','change'].forEach(ev=> $('coRams').addEventListener(ev, ()=>{ ramsTouched = true; }, true));

/* ---------- Activity log: what each person did (Admin → Activity log) ---------- */
// screens opened are recorded through log_view (the server skips a repeat of the same screen within 2 minutes)
let justSignedIn = false, lastViewLog = {k:'', t:0}, actState = {day:'', who:'', views:true};
const VIEW_NAMES = {home:'Home', today:'Today', quotes:'Quotes', quote:'Quote tool', accounts:'Accounts', jobs:'Jobs', invoices:'Invoices', portfolio:'Portfolios',
  marketing:'Marketing', measure:'Measure', admin:'Admin', portal:'Customer view', signin:'Signed in', open:'Opened the Portal', account:'Account'};
function logView(screen, detail, rec){
  if(!sb || !ME || ROLE==='customer') return;
  const k = screen + '|' + (rec||''); if(lastViewLog.k===k && Date.now() - lastViewLog.t < 60e3) return;
  lastViewLog = {k, t:Date.now()};
  try{ sb.rpc('log_view', {p_screen:screen, p_detail:detail || VIEW_NAMES[screen] || (/^admin\//.test(screen) ? 'Admin → ' + (ADMIN_SECS[screen.slice(6)]||screen.slice(6)) : screen), p_record:rec||null}).then(()=>{}, ()=>{}); }catch(e){}
}
const ACT_NOUN = {quotes:'quote', jobs:'job', visits:'visit', accounts:'account', account_contacts:'contact', addresses:'address', account_comms:'message', invoices:'invoice',
  invoice_lines:'invoice line', payments:'payment', portfolios:'portfolio', portfolio_sites:'portfolio property', portfolio_visits:'portfolio visit', portfolio_requests:'portfolio request',
  visit_photos:'photo or file', job_reports:'job report', diary_blocks:'time off', rounds:'round', round_dates:'round date', staff_calendars:'calendar', intro_letters:'intro letter',
  letter_signers:'letter signer', letter_industries:'letter wording', marketing_sends:'marketing send', marketing_settings:'marketing settings', message_templates:'customer message wording',
  business_profile:'business details', invoice_settings:'invoice settings', chemicals:'chemical', settings:'prices and costs', profiles:'staff member', website_enquiries:'website enquiry',
  website_link:'website link', mail_connection:'email connection', accounting_connection:'Sage connection'};
const ACT_SKIP_FIELDS = ['state','lines','options','worksheet','quote_detail','search','meta','data','html','body'];
function actWhat(e){
  const c = e.changes || {}, nw = k => Array.isArray(c[k]) ? c[k][1] : undefined, noun = ACT_NOUN[e.tbl] || (e.tbl||'').replace(/_/g,' ');
  if(e.action==='view') return {verb:'Opened', what:e.label || VIEW_NAMES[e.tbl] || e.tbl, kind:'view'};
  if(e.tbl==='account_comms' && e.action==='insert'){
    const k = c.kind, out = c.direction!=='in';
    return {verb: k==='email' ? (out ? 'Sent email' : 'Logged email') : k==='sms' ? (out ? 'Sent text' : 'Logged text') : k==='call' ? 'Logged call' : k==='note' ? 'Added note' : 'Logged ' + (k||'message'), what:e.label, kind:'send'};
  }
  if(e.tbl==='visits' && e.action==='update'){
    const s = nw('status');
    if(s==='done') return {verb:'Marked visit done', what:e.label, kind:'work'};
    if(s==='skipped') return {verb:'Skipped visit', what:e.label, kind:'work'};
    if(s==='booked') return {verb:'Re-opened visit', what:e.label, kind:'work'};
    if(c.date || c.start_time) return {verb:'Moved visit', what:e.label, kind:'work'};
  }
  if(e.tbl==='quotes' && e.action==='update' && nw('status')) return {verb:'Marked quote ' + nw('status'), what:e.label, kind:'quote'};
  if(e.tbl==='invoices' && e.action==='update' && nw('status')==='void') return {verb:'Voided invoice', what:e.label, kind:'money'};
  const kind = e.tbl==='quotes' ? 'quote' : ['jobs','visits','job_reports','visit_photos','diary_blocks','rounds','round_dates'].includes(e.tbl) ? 'work' : ['invoices','payments','invoice_lines'].includes(e.tbl) ? 'money' : 'other';
  const verb = e.action==='insert' ? ({visits:'Booked', payments:'Recorded', visit_photos:'Added', account_contacts:'Added', addresses:'Added', job_reports:'Filed'}[e.tbl] || 'Made') + ' ' + noun
    : e.action==='delete' ? 'Deleted ' + noun : 'Edited ' + noun;
  return {verb, what:e.label, kind};
}
function actChanges(e){
  if(e.action!=='update' || !e.changes) return '';
  const fmt = v => v===null || v===undefined || v==='' ? '–' : typeof v==='boolean' ? (v?'yes':'no') : String(v);
  const parts = Object.keys(e.changes).filter(k=>!ACT_SKIP_FIELDS.includes(k)).map(k=>{
    const v = e.changes[k], name = k.replace(/_/g,' ');
    return Array.isArray(v) ? `${name}: ${fmt(v[0])} → ${fmt(v[1])}` : name;
  });
  const hidden = Object.keys(e.changes).filter(k=>ACT_SKIP_FIELDS.includes(k));
  if(hidden.includes('state') || hidden.includes('lines') || hidden.includes('options')) parts.push(e.tbl==='quotes' ? 'the quote\'s work or prices' : 'details');
  return parts.join(' · ');
}
async function renderActivity(){
  const box = $('actCard'); if(!box || ROLE!=='admin') return;
  const ukToday = new Date().toLocaleDateString('en-CA', {timeZone:'Europe/London'});
  if(!actState.day) actState.day = ukToday;
  if(!box.dataset.wired){
    box.dataset.wired = '1';
    box.innerHTML = `<h2>Activity log</h2>
      <p class="hint">Everything people do in the Portal: what they make, change, delete and send, and the screens and records they open. Automatic work (reminders, Sage, card payments) isn't listed. Several saves to the same thing within 10 minutes show as one line. Kept for 13 months.</p>
      <div class="fields" style="align-items:end">
        <label class="f">Day<input type="date" id="actDay"></label>
        <label class="f">Person<select id="actWho"><option value="">Everyone</option></select></label>
        <label class="ck" style="margin-bottom:8px"><input type="checkbox" id="actViews" checked> Screens opened</label>
        <button class="btn" type="button" id="actPrev">← Day before</button><button class="btn" type="button" id="actNext">Next day →</button>
      </div>
      <div id="actSum"></div><div id="actList" class="qlist"></div>`;
    const {data:ppl} = await sb.from('profiles').select('id,name,role').neq('role','customer').order('name');
    (ppl||[]).forEach(p=> $('actWho').insertAdjacentHTML('beforeend', `<option value="${p.id}">${esc(p.name||'')}</option>`));
    const shift = d => { const t = new Date(actState.day + 'T12:00:00Z'); t.setUTCDate(t.getUTCDate() + d); actState.day = t.toISOString().slice(0,10); renderActivity(); };
    $('actDay').onchange = ()=>{ actState.day = $('actDay').value || ukToday; renderActivity(); };
    $('actWho').onchange = ()=>{ actState.who = $('actWho').value; renderActivity(); };
    $('actViews').onchange = ()=>{ actState.views = $('actViews').checked; renderActivity(); };
    $('actPrev').onclick = ()=> shift(-1); $('actNext').onclick = ()=> shift(1);
  }
  $('actDay').value = actState.day; $('actWho').value = actState.who; $('actViews').checked = actState.views;
  $('actNext').disabled = actState.day >= ukToday;
  $('actList').innerHTML = '<p class="hint">Loading…</p>'; $('actSum').innerHTML = '';
  // the UK day, as UTC times (handles summer time)
  const ukOffset = d => { const s = new Date(d + 'T12:00:00Z').toLocaleString('en-GB', {timeZone:'Europe/London', hour:'2-digit', hourCycle:'h23'}); return +s - 12; };
  const from = new Date(Date.parse(actState.day + 'T00:00:00Z') - ukOffset(actState.day) * 36e5).toISOString();
  const to = new Date(Date.parse(from) + 864e5).toISOString();
  let q = sb.from('activity_log').select('at,first_at,actor_id,actor_name,actor_role,action,tbl,record_id,account_id,label,changes,n').gte('at', from).lt('at', to).neq('actor_role','customer').order('at', {ascending:false}).limit(2000);
  if(actState.who) q = q.eq('actor_id', actState.who);
  const {data, error} = await q;
  if(error){ $('actList').innerHTML = `<p class="note w">Couldn't load the log: ${esc(error.message)}</p>`; return; }
  const all = data || [], rows = all.filter(e=> actState.views || e.action!=='view');
  const tm = t => new Date(t).toLocaleTimeString('en-GB', {hour:'2-digit', minute:'2-digit', timeZone:'Europe/London'});
  // a summary for each person: first and last activity, and what they did
  const by = {};
  all.forEach(e=>{
    const p = by[e.actor_id] || (by[e.actor_id] = {name:e.actor_name, first:e.first_at||e.at, last:e.at, views:0, quote:0, work:0, send:0, money:0, other:0, done:0});
    if((e.first_at||e.at) < p.first) p.first = e.first_at||e.at; if(e.at > p.last) p.last = e.at;
    const w = actWhat(e); if(w.kind==='view') p.views++; else p[w.kind]++; if(/done/.test(w.verb)) p.done++;
  });
  const people = Object.values(by).sort((a,b)=> a.name.localeCompare(b.name));
  const dayWords = new Date(actState.day + 'T12:00:00Z').toLocaleDateString('en-GB', {weekday:'long', day:'numeric', month:'long', timeZone:'UTC'});
  $('actSum').innerHTML = `<h3 style="margin:16px 0 6px">${esc(dayWords)}</h3>` + (people.length ? `<div class="act-sum">${people.map(p=>`<div class="act-p"><b>${esc(p.name)}</b>
      <small>${tm(p.first)} – ${tm(p.last)}</small>
      <span>${[p.quote && `${p.quote} quote change${p.quote>1?'s':''}`, p.work && `${p.work} job & visit change${p.work>1?'s':''}${p.done?` (${p.done} done)`:''}`, p.send && `${p.send} message${p.send>1?'s':''} sent or logged`,
        p.money && `${p.money} invoice & payment change${p.money>1?'s':''}`, p.other && `${p.other} other change${p.other>1?'s':''}`, p.views && `${p.views} screen${p.views>1?'s':''} opened`].filter(Boolean).join(' · ') || 'Nothing'}</span></div>`).join('')}</div>`
    : `<p class="hint">No activity${actState.who ? ' for this person' : ''} on this day.</p>`);
  $('actList').innerHTML = rows.map(e=>{
    const w = actWhat(e), ch = actChanges(e);
    const span = e.first_at && tm(e.first_at)!==tm(e.at) ? `${tm(e.first_at)}–${tm(e.at)}` : tm(e.at);
    return `<div class="qitem act-row act-${w.kind}"><div class="m"><b>${esc(w.verb)}</b>${w.what ? ' · ' + esc(w.what) : ''}${e.n>1 ? ` <span class="chip">${e.n} saves</span>` : ''}
      ${ch ? `<small>${esc(ch)}</small>` : ''}</div><span class="v">${span}</span><span class="act-who">${actState.who ? '' : esc(e.actor_name||'')}</span></div>`;
  }).join('') || (all.length ? '<p class="hint">Only screens opened on this day. Tick "Screens opened" to see them.</p>' : '');
}
