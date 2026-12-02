/* =====================================================================
   Purgō customer portal: what a customer (e.g. a block manager) sees
   when they sign in. Read-only. Everything comes from the database
   function customer_portfolio(), which only returns what staff have
   chosen to share: job progress, ticked reports, photos and files, and
   the published quote. Staff can open the same view as a preview.
   The customer can accept the quote online: all of it or property by property
   (portfolio_accept(), supabase/portfolio-accept.sql).
   Uses from purgo.js: $, esc, sb, ME, ROLE, show, flash, isNetErr
   ===================================================================== */
const PORTAL = (()=>{
  const BUCKET = 'portfolio-photos';
  const JOB = {booked:['Booked','booked'], done:['Completed','done'], noaccess:["Couldn't access",'bad']};
  // a property with no visit on: where it stands with the quote
  const STAGE = {toquote:['Waiting for a quote','todo'], quoted:['Quoted – to accept','warn'], accepted:['Accepted – to be booked','todo']};
  function stageOf(s){
    if(JOB[js(s)]) return JOB[js(s)];
    if((P.accepted||[]).some(a=>a.id===s.id)) return STAGE.accepted;
    if(P.quote && Array.isArray(P.quote.items) && P.quote.items.some(i=>i.id===s.id)) return STAGE.quoted;
    return STAGE.toquote;
  }
  const COND = {light:'Light – routine debris', moderate:'Moderate – full in places', heavy:'Heavy – blocked / overflowing', veg:'Vegetation growing'};
  let list = null, P = null, tab = 'overview', siteId = null, previewOf = null, filter = null, q = '', keepTab = false;
  const urls = {};
  const root = () => $('view-portal');
  const fmtD = v => { if(!v) return ''; const d = new Date(v); return isNaN(d) ? '' : d.toLocaleDateString('en-GB', {day:'numeric', month:'long', year:'numeric'}); };
  const js = s => (s.job && s.job.status) || '';
  const src = p => urls[p.path] || '';
  const rf = s => s.sub ? `${s.ref}.${s.sub}` : String(s.ref ?? '');   // subsections show as 9.1, 9.2 …

  async function onShow(){
    if(previewOf){ if(!P) return open(previewOf); return render(); }
    if(P) return render();
    root().innerHTML = `<section class="card"><p class="hint">Loading…</p></section>`;
    try{
      const {data, error} = await sb.rpc('customer_portfolios'); if(error) throw error;
      list = data || [];
    }catch(e){ root().innerHTML = `<section class="card"><p class="note b">${isNetErr(e) ? 'No connection. Check your internet and try again.' : 'Could not load your account: ' + esc(e.message||e)}</p><div style="margin-top:10px"><button class="btn" type="button" id="ptRetry">Try again</button></div></section>`; $('ptRetry').onclick = onShow; return; }
    if(list.length===1) return open(list[0].id);
    renderList();
  }
  function renderList(){
    P = null;
    root().innerHTML = `<div class="viewbar"><div><h2 class="vtitle">Welcome${ME && ME.name ? ', ' + esc(ME.name.split(' ')[0]) : ''}</h2><p class="sub">Your work with Purgō</p></div></div>
      <section class="card">${list.length ? `<div class="qlist">${list.map(p=>`<div class="qitem pt-li" data-id="${p.id}"><div class="m"><b>${esc(p.name)}</b><small>${esc(p.client||'')}</small></div>${bar(p.done, p.total)}<button class="btn sm" type="button">Open</button></div>`).join('')}</div>` : '<p class="hint">Nothing has been shared with your login yet. Please contact Purgō on 07930 877034.</p>'}</section>
      ${pwBox()}`;
    root().querySelectorAll('.pt-li').forEach(r=> r.onclick = ()=> open(r.dataset.id));
    bindPw();
  }
  const bar = (done, total) => `<div class="pt-bar" title="${done} of ${total} completed"><i style="width:${total ? Math.round(done/total*100) : 0}%"></i><span>${done} of ${total} done</span></div>`;

  async function open(id){
    if(!P || P.id!==id){ team = null; newLogin = null; editAcc = false; }
    root().innerHTML = `<section class="card"><p class="hint">Loading…</p></section>`;
    try{
      const {data, error} = await sb.rpc('customer_portfolio', {pid:id}); if(error) throw error;
      if(!data){ throw new Error('Not found'); }
      P = data; P.sites = P.sites || []; P.files = P.files || [];
      const paths = [...P.files, ...P.sites.flatMap(s=>[...(s.photos||[]), ...(s.files||[]), ...(s.history||[]).flatMap(v=>v.photos||[])])].map(x=>x.path).filter(Boolean);
      for(let i=0;i<paths.length;i+=100){
        const {data:sd} = await sb.storage.from(BUCKET).createSignedUrls(paths.slice(i,i+100), 60*60*6);
        (sd||[]).forEach(r=>{ if(r.signedUrl) urls[r.path] = r.signedUrl; });
      }
      P.loadedAt = Date.now();
    }catch(e){ root().innerHTML = `<section class="card"><p class="note b">${isNetErr(e) ? 'No connection. Check your internet and try again.' : 'Could not open this: ' + esc(e.message||e)}</p></section>`; return; }
    if(!previewOf && !keepTab){ tab = 'overview'; siteId = null; }
    keepTab = false;
    render();
  }

  function render(){
    if(!P) return renderList();
    if(Date.now() - P.loadedAt > 5*3600e3) return open(P.id);   // photo links last 6 hours
    const S = P.sites, n = k => S.filter(s=>js(s)===k).length;
    const done = n('done');
    const tabs = [['overview','Overview'],['sites','Properties'],['history','Work history'],...(P.quote?[['quote','Quote']]:[]),['account','Account']];
    root().innerHTML = `
      ${previewOf ? `<div class="pt-preview pf-noprint"><b>Preview</b> – this is exactly what the customer sees. <button class="btn sm" type="button" id="ptBackStaff">← Back to the portfolio</button></div>` : ''}
      <div class="viewbar pf-noprint"><div>${!previewOf && list && list.length>1 ? `<p class="hint" style="margin:0"><a href="#" id="ptAll">← All</a></p>` : ''}<h2 class="vtitle">${esc(P.name)}</h2><p class="sub">${esc(P.client||'')} · ${S.length} properties</p></div>
        <div class="vb-actions"><div class="seg" id="ptTabs">${tabs.map(([k,l])=>`<button type="button" data-t="${k}" class="${tab===k?'on':''}">${l}</button>`).join('')}</div></div></div>
      <div id="ptBody"></div>`;
    const back = $('ptBackStaff'); if(back) back.onclick = ()=>{ previewOf = null; P = null; show('portfolio'); };
    const all = $('ptAll'); if(all) all.onclick = e=>{ e.preventDefault(); renderList(); };
    root().querySelectorAll('#ptTabs button').forEach(b=> b.onclick = ()=>{ tab = b.dataset.t; siteId = null; render(); window.scrollTo(0,0); });
    const box = $('ptBody');
    if(siteId) return renderSite(box);
    if(tab==='sites') return renderSites(box);
    if(tab==='quote' && P.quote) return renderQuote(box);
    if(tab==='history') return renderHistory(box);
    if(tab==='account') return renderAccount(box);
    renderOverview(box, done, n);
  }

  // where everything stands: waiting for a quote, quoted (waiting for their decision), accepted, booked, completed.
  // "Up to date" = of the work they've asked for, how much is done (new work lowers it until it's done).
  const isInstructed = (s, acc) => acc.has(s.id) || ['booked','done','noaccess'].includes(js(s));
  function stages(){
    const S = P.sites.filter(s=>!s.is_group), acc = acceptedMap(), waiting = toAccept(), onQuote = new Set(items().map(i=>i.id));
    const toQuote = S.filter(s=>!onQuote.has(s.id) && !isInstructed(s, acc));   // asked for, not quoted yet
    const quoted = waiting;                                                      // quoted, waiting for their decision
    const instructed = S.filter(s=>isInstructed(s, acc));
    const done = instructed.filter(s=>js(s)==='done');
    const toBook = instructed.filter(s=>!['booked','done','noaccess'].includes(js(s)));
    const openReq = (P.requests||[]).filter(q=>q.status==='open');
    return {toQuote, openReq, quoted, instructed, toBook, booked:S.filter(s=>js(s)==='booked'), done, noaccess:S.filter(s=>js(s)==='noaccess'),
      pct: instructed.length ? Math.round(done.length/instructed.length*100) : null};
  }
  function renderOverview(box, done, n){
    const S = P.sites, G = stages(), pct = G.pct ?? 0;
    const recent = S.filter(s=>js(s)==='done').sort((a,b)=>String(b.job.done||'').localeCompare(String(a.job.done||''))).slice(0,6);
    const next = S.filter(s=>js(s)==='booked').sort((a,b)=>String(a.job.booked||'9').localeCompare(String(b.job.booked||'9'))).slice(0,6);
    const issues = S.filter(s=>s.report && s.report.issues);
    box.innerHTML = `
      <section class="card pt-hero"><div class="pt-ring" style="--p:${pct}" title="Of the work you've asked us to do, how much is complete"><b>${G.pct===null?'–':pct+'%'}</b><span>up to date</span></div>
        <div class="pt-counts">
          <button type="button" class="pt-cnt" data-f="toquote"><b>${G.toQuote.length + G.openReq.length}</b><span>Outstanding quotes</span></button>
          <button type="button" class="pt-cnt ${G.quoted.length?'warn':''}" data-go="${G.quoted.length?'quote':''}"><b>${G.quoted.length}</b><span>Quoted, to accept</span></button>
          <button type="button" class="pt-cnt" data-go="${G.toBook.length?'quote':''}"><b>${G.instructed.length}</b><span>Accepted jobs</span></button>
          <button type="button" class="pt-cnt" data-f="booked"><b>${G.booked.length}</b><span>Booked</span></button>
          <button type="button" class="pt-cnt good" data-f="done"><b>${G.done.length}</b><span>Completed</span></button>
          ${G.noaccess.length?`<button type="button" class="pt-cnt bad" data-f="noaccess"><b>${G.noaccess.length}</b><span>Couldn't access</span></button>`:''}
        </div>
        <p class="hint pt-hero-note">${G.pct===null ? 'Once you accept work, this shows how much of it we\'ve completed.' : `${G.done.length} of ${G.instructed.length} accepted job${G.instructed.length===1?'':'s'} completed${G.toBook.length?` · ${G.toBook.length} waiting to be booked`:''}. New work you accept is added here.`}</p></section>
      ${toAccept().length ? `<section class="card pt-accept-cta"><div><h3 style="margin:0">Your quote is ready to accept</h3><p class="hint" style="margin:4px 0 0">${toAccept().length} propert${toAccept().length===1?'y':'ies'} waiting. Accept them all, or just the ones you want.</p></div><button class="btn pri" type="button" id="ptGoQuote">View and accept</button></section>` : ''}
      <div class="pt-grid">
        ${G.openReq.length ? `<section class="card"><h3 style="margin-top:0">Your quote requests</h3>${G.openReq.map(q=>{ const st = P.sites.find(x=>x.id===q.site); return `<a href="#" class="pt-line" data-site="${esc(q.site||'')}"><b>${st?esc(rf(st))+'. '+esc(st.name||st.address):'Property'}</b><small>${esc(q.services.join(', '))} · asked ${fmtD(q.at)}</small></a>`; }).join('')}<p class="hint">We'll add the prices to your quote.</p></section>` : ''}
        <section class="card"><h3 style="margin-top:0">Recently completed</h3>${recent.length ? recent.map(siteLine).join('') : '<p class="hint">Nothing completed yet.</p>'}</section>
        <section class="card"><h3 style="margin-top:0">Coming up</h3>${next.length ? next.map(siteLine).join('') : '<p class="hint">No visits booked at the moment.</p>'}</section>
        ${n('noaccess') ? `<section class="card"><h3 style="margin-top:0">Couldn't access</h3>${S.filter(s=>js(s)==='noaccess').map(siteLine).join('')}<p class="hint">We'll be in touch to arrange access for these.</p></section>` : ''}
        ${issues.length ? `<section class="card"><h3 style="margin-top:0">Defects reported</h3>${issues.map(s=>`<a href="#" class="pt-line" data-site="${s.id}"><b>${esc(rf(s))}. ${esc(s.name||s.address)}</b><small>${esc(s.report.issues.slice(0,120))}${s.report.issues.length>120?'…':''}</small></a>`).join('')}</section>` : ''}
        ${P.files.length ? `<section class="card"><h3 style="margin-top:0">Documents</h3>${P.files.map(fileLink).join('')}</section>` : ''}
      </div>
`;
    bindLines(box);
    const go = $('ptGoQuote'); if(go) go.onclick = ()=>{ tab = 'quote'; render(); window.scrollTo(0,0); };
    box.querySelectorAll('.pt-cnt').forEach(b=> b.onclick = ()=>{
      if(b.dataset.f){ filter = b.dataset.f; tab = 'sites'; } else if(b.dataset.go){ tab = b.dataset.go; } else return;
      siteId = null; render(); window.scrollTo(0,0); });
  }
  function siteLine(s){
    const j = s.job || {}, st = stageOf(s);
    const when = js(s)==='done' ? fmtD(j.done) : js(s)==='booked' ? (j.booked ? fmtD(j.booked) : 'Date to be confirmed') : js(s)==='noaccess' ? (j.reason||'') : '';
    return `<a href="#" class="pt-line" data-site="${s.id}"><b>${esc(rf(s))}. ${esc(s.name||s.address)}</b><small><span class="pt-st ${st[1]}">${st[0]}</span>${when?' '+esc(when):''}${s.photos&&s.photos.length?` · ${s.photos.length} photo${s.photos.length>1?'s':''}`:''}</small></a>`;
  }
  const fileLink = f => `<a class="pt-file" href="${esc(src(f))}" target="_blank" rel="noopener"><span class="pf-fi">${/\.pdf$/i.test(f.path||'')?'PDF':'IMG'}</span><b>${esc(f.name||'Document')}</b><small>${fmtD(f.added)}</small></a>`;
  function bindLines(box){ box.querySelectorAll('[data-site]').forEach(a=> a.onclick = e=>{ e.preventDefault(); siteId = a.dataset.site; tab = 'sites'; render(); window.scrollTo(0,0); }); }

  function renderSites(box){
    const G = stages(), inSet = a => new Set(a.map(x=>x.id)), sets = {toquote:inSet(G.toQuote), quoted:inSet(G.quoted.map(i=>({id:i.id}))), accepted:inSet(G.instructed)};
    const pass = s => filter===null || (sets[filter] ? sets[filter].has(s.id) : js(s)===filter);
    const rows = P.sites.filter(s=>pass(s) && (!q || [s.name,s.address,s.postcode].join(' ').toLowerCase().includes(q.toLowerCase())));
    box.innerHTML = `<section class="card">
      <div class="pf-tools"><input type="search" id="ptQ" placeholder="Search name, address, postcode…" value="${esc(q)}">
        <select id="ptF"><option value="">All</option>${[['toquote','Waiting for a quote'],['quoted','Quoted, to accept'],['accepted','Accepted']].map(([k,l])=>`<option value="k:${k}" ${filter===k?'selected':''}>${l} (${sets[k].size})</option>`).join('')}${Object.entries(JOB).map(([k,v])=>`<option value="k:${k}" ${filter===k?'selected':''}>${v[0]} (${P.sites.filter(s=>js(s)===k).length})</option>`).join('')}</select></div>
      <div class="pf-tbl"><table class="pt-tbl"><thead><tr><th>#</th><th>Property</th><th>Status</th><th>Date</th><th class="r">Photos</th><th>Report</th></tr></thead>
      <tbody>${rows.map(s=>{ const st = stageOf(s), j = s.job||{}; return `<tr data-site="${s.id}"><td>${esc(rf(s))}</td><td><b>${esc(s.name||s.address)}</b><small>${s.name?esc(s.address)+', ':''}${esc(s.postcode||'')}</small></td><td><span class="pt-st ${st[1]}">${st[0]}</span></td><td>${js(s)==='done'?fmtD(j.done):js(s)==='booked'?(fmtD(j.booked)||'TBC'):''}</td><td class="r">${(s.photos||[]).length||''}</td><td>${s.report?'✓':''}${(s.files||[]).length?` <small>${s.files.length} file${s.files.length>1?'s':''}</small>`:''}</td></tr>`; }).join('') || '<tr><td colspan="6"><small>No properties match.</small></td></tr>'}</tbody></table></div></section>`;
    $('ptQ').oninput = e=>{ q = e.target.value; const p = e.target.selectionStart; renderSites(box); const el = $('ptQ'); el.focus(); el.setSelectionRange(p,p); };
    $('ptF').onchange = e=>{ filter = e.target.value ? e.target.value.slice(2) : null; renderSites(box); };
    box.querySelectorAll('tr[data-site]').forEach(r=> r.onclick = ()=>{ siteId = r.dataset.site; render(); window.scrollTo(0,0); });
  }

  function renderSite(box){
    const S = P.sites, i = S.findIndex(x=>x.id===siteId), s = S[i];
    if(!s){ siteId = null; return render(); }
    const j = s.job || {}, st = stageOf(s), r = s.report, ph = s.photos || [];
    const grp = k => ph.filter(p=>(p.stage||'after')===k);
    const gal = (title, a) => a.length ? `<h4 class="pf-h4">${title}</h4><div class="pt-gal">${a.map(p=>`<figure><img src="${esc(src(p))}" data-full="${esc(p.path)}" alt="${esc(p.caption||title)}" loading="lazy">${p.caption?`<figcaption>${esc(p.caption)}</figcaption>`:''}</figure>`).join('')}</div>` : '';
    box.innerHTML = `
      <div class="pf-head pf-noprint"><p class="hint" style="margin:0;flex:1"><a href="#" id="ptBack">← All properties</a></p>
        <div class="pf-pager"><button class="btn" type="button" id="ptPrev" ${i>0?'':'disabled'}>← Prev</button><button class="btn" type="button" id="ptNext" ${i<S.length-1?'':'disabled'}>Next →</button></div></div>
      <section class="card">
        <p class="hint" style="margin:0">PROPERTY ${esc(rf(s))}${s.group?' · PART OF '+esc(s.group).toUpperCase():''}</p><h2 class="vtitle" style="font-size:1.35rem">${esc(s.name||s.address)}</h2><p class="sub">${s.name?esc(s.address)+', ':''}${esc(s.postcode||'')}</p>
        <div class="pt-status"><span class="pt-st big ${st[1]}">${st[0]}</span>
          ${js(s)==='done'&&j.done?`<span>Completed ${fmtD(j.done)}</span>`:''}${js(s)==='booked'?`<span>${j.booked?'Booked for '+fmtD(j.booked):'Date to be confirmed'}</span>`:''}${js(s)==='noaccess'&&j.reason?`<span>${esc(j.reason)}</span>`:''}</div>
      </section>
      ${detailsHTML(s)}
      ${requestHTML(s)}
      ${(()=>{ const h = historyOf(s); return h.length ? `<section class="card"><h3 style="margin-top:0">Work history</h3><div class="pt-hist">${h.map(e=>visitHTML(e)).join('')}</div></section>` : ''; })()}
      ${r ? `<section class="card"><h3 style="margin-top:0">Job report</h3>
        ${r.work?`<div class="pt-rep"><span>Work carried out</span><p>${esc(r.work)}</p></div>`:''}
        ${r.condition?`<div class="pt-rep"><span>Gutter condition found</span><p>${esc(COND[r.condition]||r.condition)}</p></div>`:''}
        <div class="pt-rep"><span>Defects / issues found</span><p>${r.issues?esc(r.issues):'None found.'}</p></div>
        ${r.recommend?`<div class="pt-rep"><span>Recommendations</span><p>${esc(r.recommend)}</p></div>`:''}
      </section>` : ''}
      ${ph.length ? `<section class="card"><h3 style="margin-top:0">Photos</h3>${gal('Before', grp('before'))}${gal('After', grp('after'))}</section>` : ''}
      ${(s.files||[]).length ? `<section class="card"><h3 style="margin-top:0">Reports &amp; documents</h3>${s.files.map(fileLink).join('')}</section>` : ''}
      ${!r && !ph.length && !(s.files||[]).length ? `<section class="card"><p class="hint">${js(s)==='done' ? 'The report and photos for this property will appear here shortly.' : 'Photos and a report will appear here once the work is done.'}</p></section>` : ''}
      <div class="pf-lb" id="ptLb" hidden><img alt=""></div>`;
    $('ptBack').onclick = e=>{ e.preventDefault(); siteId = null; tab = 'sites'; render(); };
    $('ptPrev').onclick = ()=>{ siteId = S[i-1].id; render(); window.scrollTo(0,0); };
    $('ptNext').onclick = ()=>{ siteId = S[i+1].id; render(); window.scrollTo(0,0); };
    box.querySelectorAll('[data-full]').forEach(img=> img.onclick = ()=>{ const lb = $('ptLb'); lb.querySelector('img').src = img.src; lb.hidden = false; });
    $('ptLb').onclick = ()=> $('ptLb').hidden = true;
    bindDetails(s); bindRequest(s);
  }

  /* ---------- work history: past visits, plus the latest one if it's finished ---------- */
  const SVCN = {gutters:'Gutter clearance', windows:'Window cleaning', roof:'Roof cleaning', pressure:'Pressure washing'};
  function historyOf(s){
    const h = (s.history||[]).slice();
    if(['done','noaccess'].includes(js(s))) h.unshift({done:(s.job||{}).done, status:js(s), services:SVCN[P.service]||'Gutter clearance', work:s.report && s.report.work, report:s.report, reason:(s.job||{}).reason, photos:s.photos||[]});
    return h.sort((a,b)=>String(b.done||'').localeCompare(String(a.done||'')));
  }
  function visitHTML(e, s){
    const r = e.report || {}, ph = e.photos || [], bad = e.status==='noaccess';
    const gal = (t, a) => a.length ? `<h4 class="pf-h4">${t}</h4><div class="pt-gal">${a.map(p=>`<figure><img src="${esc(src(p))}" data-full="${esc(p.path)}" alt="${esc(p.caption||t)}" loading="lazy">${p.caption?`<figcaption>${esc(p.caption)}</figcaption>`:''}</figure>`).join('')}</div>` : '';
    const body = bad ? `<p>${esc(e.reason||'We couldn\'t get access on this visit.')}</p>`
      : `${e.work?`<div class="pt-rep"><span>Work carried out</span><p>${esc(e.work)}</p></div>`:''}${r.condition?`<div class="pt-rep"><span>Gutter condition found</span><p>${esc(COND[r.condition]||r.condition)}</p></div>`:''}${e.report?`<div class="pt-rep"><span>Defects / issues found</span><p>${r.issues?esc(r.issues):'None found.'}</p></div>`:''}${r.recommend?`<div class="pt-rep"><span>Recommendations</span><p>${esc(r.recommend)}</p></div>`:''}${gal('Before', ph.filter(p=>p.stage==='before'))}${gal('After', ph.filter(p=>(p.stage||'after')!=='before'))}`;
    return `<details><summary><span><b>${e.done?fmtD(e.done):'Date not recorded'}</b>${s?`<small>${esc(rf(s))}. ${esc(s.name||s.address)}</small>`:''}<small>${esc(e.services||'')}${ph.length?` · ${ph.length} photo${ph.length===1?'':'s'}`:''}</small></span><span class="pt-st ${bad?'bad':'done'}">${bad?"Couldn't access":'Completed'}</span></summary>${body}</details>`;
  }
  let histSite = '';
  function renderHistory(box){
    const all = P.sites.flatMap(s=>historyOf(s).map(e=>({e, s}))).sort((a,b)=>String(b.e.done||'').localeCompare(String(a.e.done||'')));
    const rows = histSite ? all.filter(x=>x.s.id===histSite) : all;
    box.innerHTML = `<section class="card"><div class="pf-tools pf-noprint"><select id="ptHs"><option value="">All properties (${all.length} visits)</option>${P.sites.filter(s=>historyOf(s).length).map(s=>`<option value="${s.id}" ${histSite===s.id?'selected':''}>${esc(rf(s))}. ${esc(s.name||s.address)} (${historyOf(s).length})</option>`).join('')}</select><span style="flex:1"></span><button class="btn" type="button" id="ptHp">Print / save PDF</button></div>
      ${rows.length ? `<div class="pt-hist" style="margin-top:10px">${rows.map(x=>visitHTML(x.e, x.s)).join('')}</div>` : '<p class="hint">No work recorded yet. Each visit appears here once it\'s done.</p>'}</section>
      <div class="pf-lb" id="ptLb" hidden><img alt=""></div>`;
    $('ptHs').onchange = e=>{ histSite = e.target.value; renderHistory(box); };
    $('ptHp').onclick = ()=>{ box.querySelectorAll('details').forEach(d=>d.open = true); document.body.classList.add('pf-printing'); setTimeout(()=>{ window.print(); setTimeout(()=>document.body.classList.remove('pf-printing'), 500); }, 50); };
    box.querySelectorAll('[data-full]').forEach(img=> img.onclick = ()=>{ const lb = $('ptLb'); lb.querySelector('img').src = img.src; lb.hidden = false; });
    $('ptLb').onclick = ()=> $('ptLb').hidden = true;
  }

  /* ---------- Account: business details, their team, password ---------- */
  let editAcc = false, team = null, newLogin = null;
  const BIZ = [['client','Company name'],['contact','Main contact'],['email','Email'],['phone','Phone'],['billing_address','Billing address'],['accounts_email','Accounts email (for invoices)'],['po_note','Purchase order / reference']];
  const bizVal = k => ['client','contact','email'].includes(k) ? (P[k]||'') : ((P.details||{})[k]||'');
  async function loadTeam(){ try{ const {data} = await sb.rpc('customer_team', {pid:P.id}); team = data || []; }catch(e){ team = []; } }
  async function renderAccount(box){
    if(team===null){ box.innerHTML = '<section class="card"><p class="hint">Loading…</p></section>'; await loadTeam(); if(tab!=='account') return; }
    const d = P.details || {};
    const biz = editAcc ? `<div class="fields">${BIZ.map(([k,l])=> k==='billing_address' ? `<label class="f wide">${l}<textarea data-bz="${k}" rows="2" maxlength="400">${esc(bizVal(k))}</textarea></label>`
        : `<label class="f ${k==='client'?'wide':''}">${l}<input data-bz="${k}" value="${esc(bizVal(k))}" maxlength="200" ${/email/.test(k)?'type="email" autocapitalize="off"':''}${k==='phone'?' inputmode="tel"':''}></label>`).join('')}
        ${previewOf ? '' : `<label class="f">Your name<input data-bz="my_name" value="${esc((ME&&ME.name)||'')}" maxlength="80"></label>`}</div>
        <div class="vb-actions" style="margin-top:12px"><button class="btn" type="button" id="bzCancel">Cancel</button><button class="btn pri" type="button" id="bzSave" ${previewOf?'disabled':''}>Save changes</button></div>`
      : `<dl class="enq-dl">${BIZ.map(([k,l])=>`<dt>${esc(l)}</dt><dd>${esc(bizVal(k))||'<span class="hint">–</span>'}</dd>`).join('')}</dl>
        ${d.updated_at?`<p class="hint" style="margin:6px 0 0">Last updated ${fmtD(d.updated_at)}${d.updated_by?' by '+esc(d.updated_by):''}</p>`:''}`;
    box.innerHTML = `<section class="card"><div class="svc-head"><h3 style="margin:0">Business &amp; contact details</h3>${editAcc?'':`<button class="btn sm" type="button" id="bzEdit">Edit details</button>`}</div>
        <p class="hint">Where we send quotes and invoices, and who we contact. Changes reach Purgō straight away.</p>${biz}</section>
      <section class="card"><h3 style="margin-top:0">Your team</h3>
        <p class="hint">Everyone here can sign in and see this account. Add colleagues who need access; we email them their login.</p>
        <div class="qlist">${(team||[]).map(t=>`<div class="qitem"><div class="m"><b>${esc(t.name||t.email)}${t.me?' <span class="hint">(you)</span>':''}</b><small>${esc(t.email||'')}${t.added_by?' · added by '+esc(t.added_by.replace(' (customer)','')):''}</small></div>${t.me||previewOf?'':`<button class="btn sm del" type="button" data-rmt="${t.id}">Remove</button>`}</div>`).join('') || '<p class="hint">Only you so far.</p>'}</div>
        ${newLogin ? `<div class="note ${newLogin.link?'w':''}" style="margin-top:10px">${newLogin.emailed ? (newLogin.existing ? `${esc(newLogin.name)} already had a Purgō login, so they can now see this account too. We've emailed them to let them know.` : `We've emailed ${esc(newLogin.name)} an invitation. They'll choose their own password from the link in it.`) : newLogin.link ? `Login made for ${esc(newLogin.name)}, but our email isn't working just now. Please send them this link privately so they can choose their password (it works once, for 7 days): <code style="word-break:break-all">${esc(newLogin.link)}</code>` : `${esc(newLogin.name)} already had a Purgō login and can now see this account.`}</div>` : ''}
        <h4 class="pf-h4">Add a colleague</h4>
        <div class="fields"><label class="f">Name<input id="tmName" maxlength="80"></label><label class="f">Email<input id="tmEmail" type="email" autocapitalize="off" maxlength="200"></label></div>
        <div class="vb-actions" style="margin-top:10px">${previewOf?'<span class="hint" style="margin:0">Preview: the customer adds colleagues here.</span>':''}<button class="btn pri" type="button" id="tmAdd" ${previewOf?'disabled':''}>Add colleague</button></div></section>
      ${pwBox()}`;
    bindPw();
    const e = $('bzEdit'); if(e) e.onclick = ()=>{ editAcc = true; renderAccount(box); };
    const c = $('bzCancel'); if(c) c.onclick = ()=>{ editAcc = false; renderAccount(box); };
    const sv = $('bzSave'); if(sv) sv.onclick = async ()=>{
      const p = {}; box.querySelectorAll('[data-bz]').forEach(x=>{ p[x.dataset.bz] = x.value; });
      if(!String(p.client||'').trim()){ flash('Please keep the company name'); return; }
      sv.disabled = true;
      const {data, error} = await sb.rpc('customer_update_details', {pid:P.id, p});
      if(error){ sv.disabled = false; flash(isNetErr(error) ? 'No connection. Nothing was saved – please try again.' : 'Not saved: ' + error.message); return; }
      if(p.my_name && ME){ ME.name = p.my_name.trim() || ME.name; const w = $('who'); if(w) w.textContent = ME.name; }
      editAcc = false; team = null; flash(data && data.changed ? 'Saved – thank you' : 'Nothing changed');
      keepTab = true; await open(P.id);
    };
    box.querySelectorAll('[data-rmt]').forEach(b=> b.onclick = async ()=>{
      const t = team.find(x=>x.id===b.dataset.rmt);
      if(!confirmInline('rmt'+b.dataset.rmt, `Press Remove again to stop ${t ? (t.name||t.email) : 'them'} signing in to this account`)) return;
      b.disabled = true;
      const {data, error} = await sb.functions.invoke('customer-accounts', {body:{action:'removeColleague', portfolioId:P.id, userId:b.dataset.rmt}});
      if(error || (data && data.error)){ b.disabled = false; flash('Not removed: ' + ((data && data.error) || error.message)); return; }
      team = null; newLogin = null; flash('Removed'); renderAccount(box);
    });
    const add = $('tmAdd'); if(add) add.onclick = async ()=>{
      const name = $('tmName').value.trim(), email = $('tmEmail').value.trim();
      if(!name){ flash("Add your colleague's name"); return; } if(!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)){ flash('Enter a valid email address'); return; }
      add.disabled = true;
      const {data, error} = await sb.functions.invoke('customer-accounts', {body:{action:'invite', portfolioId:P.id, name, email}});
      let msg = data && data.error; if(error && !msg){ try{ msg = (await error.context.json()).error; }catch(x){ msg = error.message; } }
      if(msg){ add.disabled = false; flash('Not added: ' + msg); return; }
      newLogin = {name, email, emailed:data.emailed, link:data.link, existing:data.existing}; team = null; renderAccount(box);
    };
  }

  /* ---------- the customer's property details (customer_update_site) ---------- */
  let editing = null, asking = null;
  const SERVICES = ['Window cleaning','Gutter clearing','Gutter repairs','Fascia & soffit cleaning','Roof cleaning & moss removal','Driveway / path / patio cleaning','Render & cladding soft wash','Something else'];
  const TIMING = ['As soon as possible','Within the next month','In the next 3 months','Just a price for now'];
  const RQ = {open:['Requested','booked'], quoted:['Quoted','done'], closed:['Closed','todo']};
  const FIELDS = [['name','Name'],['address','Address'],['postcode','Postcode'],['site_contact','Site contact'],['site_phone','Site contact phone'],['units','Flats / units'],['access','Access (gate codes, keys, parking)'],['notes','Anything else we should know']];
  const val = (s, k) => ['name','address','postcode'].includes(k) ? (s[k]||'') : k==='units' ? ((s.info||{}).units || s.units || '') : ((s.info||{})[k]||'');
  function detailsHTML(s){
    if(editing===s.id) return `<section class="card pf-noprint"><h3 style="margin-top:0">Edit property details</h3>
      <div class="fields">${FIELDS.map(([k,l])=> k==='notes' || k==='access' ? `<label class="f wide">${l}<textarea data-pd="${k}" rows="2" maxlength="1000">${esc(val(s,k))}</textarea></label>`
        : `<label class="f ${k==='address'||k==='name'?'wide':''}">${l}<input data-pd="${k}" value="${esc(val(s,k))}" maxlength="${k==='postcode'?10:200}" ${k==='site_phone'?'inputmode="tel"':''}></label>`).join('')}</div>
      <div class="vb-actions" style="margin-top:12px"><button class="btn" type="button" id="pdCancel">Cancel</button><button class="btn pri" type="button" id="pdSave" ${previewOf?'disabled':''}>Save changes</button></div>
      ${previewOf?'<p class="hint">Preview: the customer saves changes here.</p>':''}</section>`;
    const rows = [['Name', s.name], ['Address', [s.address, s.postcode].filter(Boolean).join(', ')], ['Property type', s.type], ['Storeys', s.storeys], ['Flats / units', val(s,'units')],
      ['Site contact', [val(s,'site_contact'), val(s,'site_phone')].filter(Boolean).join(' · ')], ['Access', val(s,'access')], ['Notes', val(s,'notes')]].filter(x=>x[1]);
    return `<section class="card"><div class="svc-head"><h3 style="margin:0">Property details</h3><button class="btn sm pf-noprint" type="button" id="pdEdit">Edit details</button></div>
      <dl class="enq-dl" style="margin-top:10px">${rows.map(([k,v])=>`<dt>${esc(k)}</dt><dd>${esc(v)}</dd>`).join('')}</dl>
      ${(s.info||{}).updated_at ? `<p class="hint" style="margin:6px 0 0">Last updated ${fmtD(s.info.updated_at)}${s.info.updated_by?' by '+esc(s.info.updated_by):''}</p>` : '<p class="hint" style="margin:6px 0 0">Something out of date? Press Edit details and we\'ll be told.</p>'}</section>`;
  }
  function bindDetails(s){
    const e = $('pdEdit'); if(e) e.onclick = ()=>{ editing = s.id; asking = null; render(); };
    const c = $('pdCancel'); if(c) c.onclick = ()=>{ editing = null; render(); };
    const sv = $('pdSave'); if(!sv) return;
    sv.onclick = async ()=>{
      const p = {}; root().querySelectorAll('[data-pd]').forEach(x=>{ p[x.dataset.pd] = x.value; });
      if(!String(p.address||'').trim()){ flash('Please keep the address'); return; }
      sv.disabled = true;
      const {data, error} = await sb.rpc('customer_update_site', {p_site:s.id, p});
      if(error){ sv.disabled = false; flash(isNetErr(error) ? 'No connection. Nothing was saved – please try again.' : 'Not saved: ' + error.message); return; }
      editing = null; flash(data && data.changed ? 'Saved – thank you, we\'ve been told about the changes' : 'Nothing changed');
      keepTab = true; const id = s.id; await open(P.id); siteId = id; render();
    };
  }
  /* ---------- asking for a quote for more work (customer_request_quote) ---------- */
  function requestHTML(s){
    const mine = (P.requests||[]).filter(q=>q.site===s.id);
    const list = mine.length ? `<div class="pt-req-list">${mine.map(q=>`<div class="pt-req"><div><b>${esc(q.services.join(', '))}</b><small>Asked ${fmtD(q.at)}${q.timing?' · '+esc(q.timing):''}${q.details?' · '+esc(q.details):''}</small>${q.reply?`<small class="pt-req-reply">Purgō: ${esc(q.reply)}</small>`:''}</div><span class="pt-st ${(RQ[q.status]||RQ.open)[1]}">${(RQ[q.status]||RQ.open)[0]}</span></div>`).join('')}</div>` : '';
    if(asking===s.id) return `<section class="card pf-noprint"><h3 style="margin-top:0">Request a quote</h3>
      <p class="hint">Tick what you'd like us to quote for at ${esc(s.name||s.address)}. We'll price it and add it to your quote.</p>
      <div class="checks" style="margin:10px 0">${SERVICES.map((x,ix)=>`<label class="ck"><input type="checkbox" data-rs="${ix}">${esc(x)}</label>`).join('')}</div>
      <div class="fields"><label class="f wide">Details (optional)<textarea id="rqDet" rows="3" maxlength="2000" placeholder="e.g. front elevation only, moss on the north roof, the car park as well"></textarea></label>
        <label class="f">When<select id="rqWhen">${TIMING.map(t=>`<option>${esc(t)}</option>`).join('')}</select></label></div>
      <div class="vb-actions" style="margin-top:12px"><button class="btn" type="button" id="rqCancel">Cancel</button><button class="btn pri" type="button" id="rqSend" ${previewOf?'disabled':''}>Send request</button></div>
      ${previewOf?'<p class="hint">Preview: the customer sends requests here.</p>':''}${list}</section>`;
    return `<section class="card"><div class="svc-head"><h3 style="margin:0">Other work at this property</h3><button class="btn sm pri pf-noprint" type="button" id="rqOpen">Request a quote</button></div>
      ${list || '<p class="hint" style="margin:8px 0 0">Need windows, roof, gutters, driveways or anything else here? Ask for a quote and we\'ll price it.</p>'}</section>`;
  }
  function bindRequest(s){
    const o = $('rqOpen'); if(o) o.onclick = ()=>{ asking = s.id; editing = null; render(); };
    const c = $('rqCancel'); if(c) c.onclick = ()=>{ asking = null; render(); };
    const go = $('rqSend'); if(!go) return;
    go.onclick = async ()=>{
      const svc = [...root().querySelectorAll('[data-rs]:checked')].map(b=>SERVICES[+b.dataset.rs]);
      if(!svc.length){ flash('Tick at least one service'); return; }
      go.disabled = true;
      const {error} = await sb.rpc('customer_request_quote', {p_site:s.id, p_services:svc, p_details:$('rqDet').value, p_timing:$('rqWhen').value});
      if(error){ go.disabled = false; flash(isNetErr(error) ? 'No connection. Nothing was sent – please try again.' : 'Not sent: ' + error.message); return; }
      asking = null; flash('Thank you – we\'ll be in touch with a price');
      keepTab = true; const id = s.id; await open(P.id); siteId = id; render();
    };
  }

  /* ---------- accepting the quote ---------- */
  const items = () => P.quote && Array.isArray(P.quote.items) ? P.quote.items : [];
  const acceptedMap = () => new Map((P.accepted||[]).map(a=>[a.id, a]));
  const toAccept = () => { const m = acceptedMap(); return items().filter(i=>!m.has(i.id)); };
  // same sums as the server: the portfolio discount applies once the accepted properties reach the minimum
  function priceOf(pick){
    const Q = P.quote, before = acceptedMap().size;
    const sub = pick.reduce((t,i)=>t+(+i.price||0),0);
    const disc = +Q.discPct>0 && pick.length && before+pick.length >= Math.max(1, +Q.discMin||0) ? Math.round(sub*Q.discPct)/100 : 0;
    const vat = Math.round((sub-disc)*(+Q.vatRate||0))/100;
    return {sub, disc, vat, total:Math.round((sub-disc+vat)*100)/100};
  }
  function acceptHTML(){
    const all = items(); if(!all.length) return '';
    const m = acceptedMap(), open = toAccept(), done = all.filter(i=>m.has(i.id)), Q = P.quote;
    return `<section class="card pf-noprint pt-acc">
      <h3 style="margin-top:0">${open.length ? 'Accept this quote' : 'Quote accepted – thank you'}</h3>
      ${open.length ? `<p class="hint">Tick the properties you'd like us to do, then press Accept. You can accept the rest later.${+Q.discPct>0 ? ` The ${+Q.discPct}% portfolio discount applies when ${+Q.discMin||1} or more properties are accepted.` : ''}${Q.visits>1 ? ` Prices are per visit (${esc(Q.freq||'')}).` : ''}</p>
        <label class="ck" style="margin:8px 0"><input type="checkbox" id="ptAccAll" checked><b>All ${open.length} propert${open.length===1?'y':'ies'}</b></label>
        <div class="sec-pick pt-acc-list">${open.map(i=>`<label class="ck sec-row"><input type="checkbox" data-acc="${esc(i.id)}" checked><span>${esc(i.ref)}. ${esc(i.name)}${i.address||i.postcode?`<small>${esc([i.address, i.postcode].filter(Boolean).join(', '))}</small>`:''}</span><b>${gbp(+i.price||0)}</b></label>`).join('')}</div>
        <div class="pt-acc-sum" id="ptAccSum"></div>
        <label class="f" style="margin-top:10px">Anything we should know? (optional)<input id="ptAccNote" maxlength="500" placeholder="e.g. purchase order number, access arrangements"></label>
        <div class="vb-actions" style="margin-top:12px">${previewOf ? '<span class="hint" style="margin:0">Preview: the customer presses Accept here.</span>' : ''}<button class="btn pri" type="button" id="ptAccGo" ${previewOf?'disabled':''}></button></div>` : ''}
      ${done.length ? `<h4 class="pf-h4">${open.length ? 'Already accepted' : `All ${done.length} properties accepted`}</h4><div class="pt-acc-done">${done.map(i=>`<div><span>${esc(i.ref)}. ${esc(i.name)}</span><small>Accepted ${fmtD(m.get(i.id).at)}</small></div>`).join('')}</div>` : ''}
    </section>`;
  }
  function bindAccept(){
    const go = $('ptAccGo'); if(!go) return;
    const open = toAccept(), boxes = [...root().querySelectorAll('[data-acc]')];
    const picked = () => open.filter(i=>boxes.some(b=>b.checked && b.dataset.acc===i.id));
    const upd = () => {
      const pk = picked(), p = priceOf(pk), Q = P.quote;
      $('ptAccAll').checked = pk.length===open.length; $('ptAccAll').indeterminate = pk.length>0 && pk.length<open.length;
      $('ptAccSum').innerHTML = pk.length ? `<div><span>${pk.length} propert${pk.length===1?'y':'ies'}</span><b>${gbp(p.sub)}</b></div>
        ${p.disc?`<div><span>Portfolio discount ${+Q.discPct}%</span><b>–${gbp(p.disc)}</b></div>`:''}${+Q.vatRate?`<div><span>VAT ${+Q.vatRate}%</span><b>${gbp(p.vat)}</b></div>`:''}
        <div class="g"><span>Total${Q.visits>1?' per visit':''}</span><b>${gbp(p.total)}</b></div>` : '<p class="hint" style="margin:0">Tick at least one property.</p>';
      go.disabled = !!previewOf || !pk.length;
      go.textContent = pk.length===open.length ? `Accept all ${pk.length} propert${pk.length===1?'y':'ies'}` : `Accept ${pk.length} selected propert${pk.length===1?'y':'ies'}`;
    };
    $('ptAccAll').onchange = e=>{ boxes.forEach(b=>b.checked = e.target.checked); upd(); };
    boxes.forEach(b=> b.onchange = upd); upd();
    go.onclick = async ()=>{
      const pk = picked(); if(!pk.length || previewOf) return;
      const p = priceOf(pk);
      if(!confirmInline('ptAcc', `Press again to accept ${pk.length} propert${pk.length===1?'y':'ies'} for ${gbp(p.total)}${P.quote.visits>1?' per visit':''}`)) return;
      go.disabled = true;
      const {data, error} = await sb.rpc('portfolio_accept', {pid:P.id, p_sites:pk.map(i=>i.id), p_note:$('ptAccNote').value});
      if(error){ go.disabled = false; flash(isNetErr(error) ? 'No connection. Nothing was sent – please try again.' : 'Not accepted: ' + error.message); return; }
      flash(`Thank you – ${data.accepted} propert${data.accepted===1?'y':'ies'} accepted. We'll be in touch to book the work.`);
      keepTab = true; tab = 'quote'; open_(P.id);
    };
  }
  const seen = {};
  function renderQuote(box){
    if(!previewOf && !seen[P.id]){ seen[P.id] = 1; sb.rpc('portal_event', {p_kind:'portfolio_quote_view', p_portfolio:P.id}).then(()=>{}, ()=>{}); }
    box.innerHTML = acceptHTML() + `<section class="card pf-noprint"><div class="pf-tools"><span class="hint" style="flex:1;margin:0">Shared with you on ${fmtD(P.quote.publishedAt)}.</span><button class="btn pri" type="button" id="ptPrint">Print / save PDF</button></div></section>
      <div class="pf-qdoc">${P.quote.html||''}</div>`;
    bindAccept();
    $('ptPrint').onclick = ()=>{ document.body.classList.add('pf-printing'); setTimeout(()=>{ window.print(); setTimeout(()=>document.body.classList.remove('pf-printing'), 500); }, 50); };
  }

  function pwBox(){
    if(previewOf) return '';
    return `<section class="card pf-noprint pt-pw"><details><summary>Change my password</summary>
      <form id="ptPwForm" style="margin-top:10px"><div class="fields"><label class="f">New password<input type="password" id="ptPw1" minlength="8" autocomplete="new-password" required></label><label class="f">Type it again<input type="password" id="ptPw2" minlength="8" autocomplete="new-password" required></label></div>
      <div style="margin-top:10px"><button class="btn pri" type="submit">Save password</button></div></form></details></section>`;
  }
  function bindPw(){
    const f = $('ptPwForm'); if(!f) return;
    f.onsubmit = async e=>{
      e.preventDefault();
      const a = $('ptPw1').value, b = $('ptPw2').value;
      if(a.length<8){ flash('Use at least 8 characters'); return; }
      if(a!==b){ flash('The two passwords are different'); return; }
      const {error} = await sb.auth.updateUser({password:a});
      if(error){ flash('Not saved: ' + error.message); return; }
      $('ptPw1').value = ''; $('ptPw2').value = ''; flash('Password saved');
    };
  }

  const open_ = id => open(id);
  function preview(id){ previewOf = id; P = null; tab = 'overview'; siteId = null; team = null; editAcc = false; newLogin = null; show('portal'); }
  return {onShow, preview, reset:()=>{ team = null; newLogin = null; editAcc = false; list = null; P = null; previewOf = null; siteId = null; tab = 'overview'; filter = null; q = ''; }, isPreview:()=>!!previewOf};
})();
if(typeof ME!=='undefined' && ME && !document.getElementById('view-portal').hidden) PORTAL.onShow();
