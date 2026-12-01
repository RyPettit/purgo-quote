/* =====================================================================
   Website enquiries: quote requests from purgo-clean.com (/quote and /lime)
   arrive through the website-quote function as draft quotes in Saved quotes,
   joined to the customer's account (or a new lead), with a bell alert.
   Admin → Website: the address the website sends to, the shared key (created
   here, shown once; only its hash is kept) and the latest enquiries.
   In the quote editor, a website quote shows the customer's answers and photos.
   Tables: website_link, website_enquiries, storage bucket enquiry-photos (supabase/website-enquiries.sql)
   Uses from purgo.js: $, esc, sb, CFG, ROLE, flash, isNetErr, fmtDay
   ===================================================================== */
const WEBSITE = (()=>{
  const SVC = {windows:'Window cleaning', roofs:'Roof cleaning', gutters:'Gutter clearing', patios:'Patio cleaning', driveways:'Driveway cleaning'};
  const endpoint = () => (CFG.url || '').replace(/\/$/, '') + '/functions/v1/website-quote';
  let tags = {};          // quote id -> {promotion}
  let shownFor = null;    // the quote whose answers are in the panel
  const when = d => d ? `${fmtDay(d)} ${new Date(d).toLocaleTimeString('en-GB',{hour:'2-digit',minute:'2-digit'})}` : '';

  /* ---------- Saved quotes: which ones came from the website ---------- */
  async function loadTags(){
    try{
      const {data, error} = await sb.from('website_enquiries').select('quote_id,promotion').not('quote_id','is',null).order('created_at',{ascending:false}).limit(500);
      if(error) return;
      tags = {}; (data||[]).forEach(r=>{ tags[r.quote_id] = {promotion:r.promotion}; });
    }catch(e){}
  }
  function tag(id){
    const t = tags[id]; if(!t) return '';
    return `<span class="web-tag">Website</span>${t.promotion ? `<span class="web-tag lime">${esc(t.promotion)}</span>` : ''}`;
  }

  /* ---------- the quote editor: the customer's answers and photos ---------- */
  async function showForQuote(id){
    const box = $('qEnq'); if(!box) return;
    if(!id){ shownFor = null; box.hidden = true; box.innerHTML = ''; return; }
    if(shownFor === id) return;
    shownFor = id; box.hidden = true; box.innerHTML = '';
    let e;
    try{
      const {data} = await sb.from('website_enquiries').select('payload,photos,promotion,reference,created_at,saved_at').eq('quote_id', id).order('created_at').limit(1).maybeSingle();
      e = data;
    }catch(err){ return; }
    if(!e || shownFor !== id) return;
    const p = e.payload || {}, det = p.details || {};
    const rows = [
      ['Services', (p.services||[]).map(s=> SVC[s] + (det[s] ? ` (${det[s]})` : '')).join(', ')],
      ['Property', [p.property, p.size].filter(Boolean).join(', ')],
      ['Access', p.access],
      ['Notes', p.notes],
      ['Timing', [p.timing === 'Choose a preferred date' && p.date ? new Date(p.date+'T12:00:00').toLocaleDateString('en-GB',{weekday:'short',day:'numeric',month:'short',year:'numeric'}) : p.timing, p.time && p.time!=='Any time' ? p.time.toLowerCase() : ''].filter(Boolean).join(', ')],
      ['Contact by', [p.contact, p.contact==='Phone' ? p.phone : p.email].filter(Boolean).join(': ')],
    ].filter(r=>r[1]);
    box.innerHTML = `<div class="enq-head"><b>Website enquiry</b>${e.promotion ? `<span class="web-tag lime">${esc(e.promotion)} · 25% off applied</span>` : ''}<small>${when(e.saved_at||e.created_at)}</small></div>
      <dl class="enq-dl">${rows.map(([k,v])=>`<dt>${esc(k)}</dt><dd>${esc(v)}</dd>`).join('')}</dl>
      ${(e.photos||[]).length ? `<div class="enq-photos" id="qEnqPh">${e.photos.map(()=>'<span class="ph-load"></span>').join('')}</div>` : ''}
      <small class="enq-note">Sizes and areas aren't on the website form: check them, price the quote, then send it.</small>`;
    box.hidden = false;
    if((e.photos||[]).length){
      try{
        const {data} = await sb.storage.from('enquiry-photos').createSignedUrls(e.photos.map(x=>x.path), 3600);
        if(shownFor !== id) return;
        const el = $('qEnqPh'); if(!el) return;
        el.innerHTML = (data||[]).map((s,i)=> s.signedUrl ? `<a href="${esc(s.signedUrl)}" target="_blank" rel="noopener" title="${esc(e.photos[i].name||'Photo')}"><img src="${esc(s.signedUrl)}" alt="Customer photo ${i+1}" loading="lazy"></a>` : '').join('');
      }catch(err){ const el = $('qEnqPh'); if(el) el.innerHTML = '<small>Photos could not be loaded.</small>'; }
    }
  }

  /* ---------- Admin → Website ---------- */
  async function renderAdmin(){
    const c = $('webCard'); if(!c) return;
    c.innerHTML = '<p class="hint">Loading…</p>';
    let link = null, recent = [];
    try{
      const [l, r] = await Promise.all([
        sb.from('website_link').select('token_hint,token_set_at,token_set_by').eq('id', 1).maybeSingle(),
        sb.from('website_enquiries').select('id,status,reference,quote_id,promotion,email,error,created_at,payload->>name').order('created_at',{ascending:false}).limit(15)]);
      if(l.error) throw l.error;
      link = l.data; recent = r.data || [];
    }catch(e){ c.innerHTML = `<p class="hint">Could not load: ${esc(isNetErr(e) ? 'no connection' : (e.message||e))}</p>`; return; }
    const has = link && link.token_set_at;
    c.innerHTML = `<h2>Website enquiries</h2>
      <p class="hint">Quote requests from purgo-clean.com (the quote form and the Lime Property page) arrive here as draft quotes in Saved quotes, on the customer's account or as a new lead, with an alert in the bell and an email to the connected mailbox. Photos stay private to staff.</p>
      <label class="f wide">Address the website sends to (QUOTE_WEBHOOK_URL)<span class="inrow"><input id="webUrl" readonly value="${esc(endpoint())}"><button class="btn sm" type="button" id="webUrlCopy">Copy</button></span></label>
      <div class="web-key">
        <p><b>Website key (QUOTE_WEBHOOK_TOKEN)</b><br>${has ? `Key ending <code>…${esc(link.token_hint)}</code>, made ${when(link.token_set_at)}${link.token_set_by ? ' by ' + esc(link.token_set_by) : ''}.` : 'No key yet: the website can\'t send enquiries until you make one.'}</p>
        <div id="webNew"></div>
        <button class="btn sm" type="button" id="webMake">${has ? 'Make a new key' : 'Make the key'}</button>
        <small class="hint">The key is shown once. Give it to whoever looks after the website privately (not by email or chat if you can avoid it); they paste it into the site's server settings. ${has ? 'Making a new key stops the old one working straight away, so website enquiries fail until the new key is in the website\'s settings.' : ''}</small>
      </div>
      <h3>Latest enquiries</h3>
      ${recent.length ? `<div class="web-list">${recent.map(x=>`<div class="web-row ${esc(x.status)}"><span><b>${esc(x.name||x.email||'')}</b><small>${when(x.created_at)}${x.promotion?' · '+esc(x.promotion):''}${x.status==='failed' ? ' · failed: ' + esc(x.error||'') : x.status==='saving' ? ' · saving' : ''}</small></span>${x.quote_id ? `<button class="btn sm" type="button" data-openq="${esc(x.quote_id)}">${esc(x.reference||'Open')}</button>` : ''}</div>`).join('')}</div>` : '<p class="hint">None yet.</p>'}`;
    $('webUrlCopy').onclick = async ()=>{ try{ await navigator.clipboard.writeText(endpoint()); flash('Copied'); }catch(e){ $('webUrl').select(); flash('Copy was blocked: select the text and copy it'); } };
    $('webMake').onclick = async ()=>{
      if(has && !confirm('Make a new website key?\n\nThe old key stops working straight away: website enquiries will fail until the new key is pasted into the website\'s settings.')) return;
      const b = $('webMake'); b.disabled = true;
      const {data, error} = await sb.rpc('website_new_key');
      b.disabled = false;
      if(error || !data){ flash('Could not make a key: ' + (error ? (isNetErr(error) ? 'no connection' : error.message) : 'no reply')); return; }
      b.hidden = true;
      $('webNew').innerHTML = `<label class="f wide">Your new key: copy it now, it won't be shown again<span class="inrow"><input id="webKey" readonly value="${esc(data)}" autocomplete="off" spellcheck="false"><button class="btn sm" type="button" id="webKeyCopy">Copy</button></span></label>`;
      $('webKeyCopy').onclick = async ()=>{ try{ await navigator.clipboard.writeText($('webKey').value); flash('Key copied'); }catch(e){ $('webKey').select(); flash('Copy was blocked: select the key and copy it'); } };
      setTimeout(()=>{ const k = $('webKey'); if(k) k.select(); }, 50);
    };
  }

  return {renderAdmin, showForQuote, loadTags, tag};
})();
