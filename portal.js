/* =====================================================================
   Purgō customer portal: what a commercial customer sees when they sign in.
   A login belongs to a customer account (account_customers). The account home
   comes from customer_account(): their sites, regular work, visits booked and done,
   quotes, invoices and portfolios. A portfolio opens in its own view, from
   customer_portfolio(), which only returns what staff have chosen to share: job
   progress, ticked reports, photos and files, and the published quote.
   Staff can open both as a preview.
   The customer can accept the quote online: all of it or property by property
   (portfolio_accept(), supabase/portfolio-accept.sql).
   Uses from purgo.js: $, esc, sb, ME, ROLE, show, flash, isNetErr
   ===================================================================== */
const PORTAL = (()=>{
  const BUCKET = 'portfolio-photos';
  const JOB = {booked:['Booked','booked'], done:['Completed','done'], noaccess:["Couldn't access",'bad']};
  // a property with no visit on: where it stands with the quote
  const STAGE = {toquote:['Waiting for a quote','todo'], quoted:['Quoted – to accept','warn'], accepted:['Accepted – to be booked','todo'], tobook:['Waiting to be booked','todo'], regular:['Regular work','done'], none:['No work booked','todo']};
  const openReqs = s => (P.requests||[]).filter(q=>q.site===s.id && q.status==='open');
  function stageOf(s){
    if(JOB[js(s)]) return JOB[js(s)];
    if((P.accepted||[]).some(a=>a.id===s.id)) return STAGE.accepted;
    if(P.quote && Array.isArray(P.quote.items) && P.quote.items.some(i=>i.id===s.id)) return STAGE.quoted;
    const q = (s.quotes||[]);
    if(q.some(x=>x.status==='sent' && !(x.valid && x.valid < new Date().toLocaleDateString('en-CA', {timeZone:'Europe/London'})))) return STAGE.quoted;
    if(openReqs(s).some(r=>r.kind==='book')) return STAGE.tobook;
    if(openReqs(s).length) return STAGE.toquote;
    if((s.jobs||[]).length) return STAGE.regular;
    if(q.some(x=>x.status==='accepted')) return STAGE.accepted;
    return s.scope && !P.quote ? STAGE.toquote : STAGE.none;
  }
  const COND = {light:'Light – routine debris', moderate:'Moderate – full in places', heavy:'Heavy – blocked / overflowing', veg:'Vegetation growing'};
  let list = null, P = null, tab = 'overview', siteId = null, previewOf = null, filter = null, q = '', keepTab = false;
  let accList = null, A = null, aTab = 'overview', aSite = null, previewAcc = null, aAsk = null;
  const urls = {};
  const root = () => $('view-portal');
  const fmtD = v => { if(!v) return ''; const d = new Date(v); return isNaN(d) ? '' : d.toLocaleDateString('en-GB', {day:'numeric', month:'long', year:'numeric'}); };
  const js = s => (s.job && s.job.status) || '';
  const src = p => urls[p.path] || '';
  const rf = s => s.sub ? `${s.ref}.${s.sub}` : String(s.ref ?? '');   // subsections show as 9.1, 9.2 …

  async function onShow(){
    if(previewOf){ if(!P) return open(previewOf); return render(); }
    if(previewAcc && !A) return openAccount(previewAcc);
    if(P) return render();
    if(A) return renderA();
    root().innerHTML = `<section class="card"><p class="hint">Loading…</p></section>`;
    try{
      const {data, error} = await sb.rpc('customer_accounts'); if(error) throw error;
      accList = data || [];
      if(accList.length===1) return openAccount(accList[0].id);
      if(accList.length>1) return renderAccList();
      const r = await sb.rpc('customer_portfolios'); if(r.error) throw r.error;   // older logins linked to a portfolio only
      list = r.data || [];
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
      // photos and documents from jobs (supabase/job-reports.sql)
      const jp = P.sites.flatMap(s=>[...(s.jobs||[]).flatMap(j=>j.photos||[]), ...(s.reports||[]).flatMap(r=>r.photos||[])]).map(x=>x.path).filter(Boolean);
      for(let i=0;i<jp.length;i+=100){
        const {data:sd} = await sb.storage.from('visit-photos').createSignedUrls(jp.slice(i,i+100), 60*60*6);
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
    const anyQ = P.quote || P.sites.some(s=>(s.quotes||[]).length);
    const tabs = [['overview','Overview'],['sites','Properties'],['history','Work history'],...(anyQ?[['quote','Quotes']]:[]),...(P.account_id?[['comms','Communications']]:[]),...(A?[]:[['account','Account']])];
    if(A && tab==='account') tab = 'overview';
    root().innerHTML = `
      ${previewOf ? `<div class="pt-preview pf-noprint"><b>Preview</b> – this is exactly what the customer sees. <button class="btn sm" type="button" id="ptBackStaff">← Back to the portfolio</button></div>` : previewAcc ? `<div class="pt-preview pf-noprint"><b>Preview</b> – this is exactly what the customer sees.</div>` : ''}
      <div class="viewbar pf-noprint"><div>${A ? `<p class="hint" style="margin:0"><a href="#" id="ptToAcc">← ${esc(A.name)}</a></p>` : !previewOf && list && list.length>1 ? `<p class="hint" style="margin:0"><a href="#" id="ptAll">← All</a></p>` : ''}<h2 class="vtitle">${esc(P.name)}</h2><p class="sub">${esc(P.client||'')} · ${S.length} properties</p></div>
        <div class="vb-actions"><div class="seg" id="ptTabs">${tabs.map(([k,l])=>`<button type="button" data-t="${k}" class="${tab===k?'on':''}">${l}</button>`).join('')}</div></div></div>
      <div id="ptBody"></div>`;
    const back = $('ptBackStaff'); if(back) back.onclick = ()=>{ previewOf = null; P = null; show('portfolio'); };
    const all = $('ptAll'); if(all) all.onclick = e=>{ e.preventDefault(); renderList(); };
    const toAcc = $('ptToAcc'); if(toAcc) toAcc.onclick = e=>{ e.preventDefault(); P = null; renderA(); window.scrollTo(0,0); };
    root().querySelectorAll('#ptTabs button').forEach(b=> b.onclick = ()=>{ tab = b.dataset.t; siteId = null; render(); window.scrollTo(0,0); });
    const box = $('ptBody');
    if(siteId) return renderSite(box);
    if(tab==='sites') return renderSites(box);
    if(tab==='quote') return renderQuote(box);
    if(tab==='comms') return renderComms(box, P.account_id);
    if(tab==='history') return renderHistory(box);
    if(tab==='account') return renderAccount(box);
    renderOverview(box, done, n);
  }

  // where everything stands: waiting for a quote, quoted (waiting for their decision), accepted, booked, completed.
  // "Up to date" = of the work they've asked for, how much is done (new work lowers it until it's done).
  const isInstructed = (s, acc) => acc.has(s.id) || ['booked','done','noaccess'].includes(js(s));
  function stages(){
    const S = P.sites.filter(s=>!s.is_group), acc = acceptedMap(), waiting = toAccept(), onQuote = new Set(items().map(i=>i.id));
    const toQuote = S.filter(s=>!onQuote.has(s.id) && !isInstructed(s, acc) && ((s.scope && !P.quote) || openReqs(s).some(r=>r.kind!=='book')));   // asked for, not quoted yet
    const quoted = waiting;                                                      // quoted, waiting for their decision
    const instructed = S.filter(s=>isInstructed(s, acc));
    const done = instructed.filter(s=>js(s)==='done');
    const toBook = instructed.filter(s=>!['booked','done','noaccess'].includes(js(s)));
    const openReq = (P.requests||[]).filter(q=>q.status==='open' && q.site);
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
      ${toAccept().length && qExpired() ? `<section class="card pt-accept-cta pt-expired"><div><h3 style="margin:0">Your quote has expired</h3><p class="hint" style="margin:4px 0 0">${requote() ? `You asked for an updated quote on ${fmtD(requote().at)} – we'll be in touch.` : `It was valid until ${fmtD(qExpiry())}. Ask us for an updated quote for the ${toAccept().length} propert${toAccept().length===1?'y':'ies'} not yet accepted.`}</p></div>${requote() ? '' : '<button class="btn pri" type="button" id="ptGoQuote">Request an updated quote</button>'}</section>` : ''}
      ${toAccept().length && !qExpired() ? `<section class="card pt-accept-cta"><div><h3 style="margin:0">Your quote is ready to accept</h3><p class="hint" style="margin:4px 0 0">${toAccept().length} propert${toAccept().length===1?'y':'ies'} waiting. Accept them all, or just the ones you want.</p></div><button class="btn pri" type="button" id="ptGoQuote">View and accept</button></section>` : ''}
      <div class="pt-grid">
        ${G.openReq.length ? `<section class="card"><h3 style="margin-top:0">Your requests</h3>${G.openReq.map(q=>{ const st = P.sites.find(x=>x.id===q.site); return `<a href="#" class="pt-line" data-site="${esc(q.site||'')}"><b>${st?esc(rf(st))+'. '+esc(st.name||st.address):'Property'}</b><small>${q.kind==='book'?'Book':'Quote'}: ${esc(q.services.join(', '))} · asked ${fmtD(q.at)}</small></a>`; }).join('')}<p class="hint">We'll be in touch with a price or a date.</p></section>` : ''}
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
      ${workHTML(s)}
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
  const SVCN = {gutters:'Gutter clearance', windows:'Window cleaning', roof:'Roof cleaning', pressure:'Pressure washing', render:'Render soft wash', solar:'Solar panel cleaning'};
  const jobPh = a => (a||[]).map(p=>Object.assign({}, p, {stage: p.kind==='before' ? 'before' : 'after'}));
  function historyOf(s){
    const h = (s.history||[]).slice();
    (s.reports||[]).forEach(r=> h.push({done:r.done, status:'done', services:r.service, work:(r.report||{}).work, report:r.report, photos:jobPh(r.photos)}));
    // a property without a job keeps its old single report; with jobs, reports come from the jobs (filed above, current ones on the job)
    if(['done','noaccess'].includes(js(s)) && !(s.jobs||[]).length) h.unshift({done:(s.job||{}).done, status:js(s), services:SVCN[P.service]||'Gutter clearance', work:s.report && s.report.work, report:s.report, reason:(s.job||{}).reason, photos:s.photos||[]});
    return h.sort((a,b)=>String(b.done||'').localeCompare(String(a.done||'')));
  }
  function visitHTML(e, s){
    const r = e.report || {}, ph = e.photos || [], bad = e.status==='noaccess';
    const gal = (t, a) => a.length ? `<h4 class="pf-h4">${t}</h4><div class="pt-gal">${a.map(p=>`<figure><img src="${esc(src(p))}" data-full="${esc(p.path)}" alt="${esc(p.caption||t)}" loading="lazy">${p.caption?`<figcaption>${esc(p.caption)}</figcaption>`:''}</figure>`).join('')}</div>` : '';
    const body = bad ? `<p>${esc(e.reason||'We couldn\'t get access on this visit.')}</p>`
      : `${e.work?`<div class="pt-rep"><span>Work carried out</span><p>${esc(e.work)}</p></div>`:''}${r.condition?`<div class="pt-rep"><span>Gutter condition found</span><p>${esc(COND[r.condition]||r.condition)}</p></div>`:''}${e.report?`<div class="pt-rep"><span>Defects / issues found</span><p>${r.issues?esc(r.issues):'None found.'}</p></div>`:''}${r.recommend?`<div class="pt-rep"><span>Recommendations</span><p>${esc(r.recommend)}</p></div>`:''}${gal('Before', ph.filter(p=>p.stage==='before' && p.kind!=='file'))}${gal('After', ph.filter(p=>(p.stage||'after')!=='before' && p.kind!=='file'))}${ph.some(p=>p.kind==='file') ? `<h4 class="pf-h4">Documents</h4>${ph.filter(p=>p.kind==='file').map(p=>`<a class="pt-line" href="${esc(src(p))}" target="_blank" rel="noopener"><b>📄 ${esc(p.name||'Document')}</b>${p.caption?`<small>${esc(p.caption)}</small>`:''}</a>`).join('')}` : ''}`;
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


  /* =================== the account home =================== */
  const SVC = {windows:'Window cleaning', gutters:'Gutter clearance', roof:'Roof cleaning', pressure:'Pressure washing', render:'Render soft wash', solar:'Solar panel cleaning', other:'Other work'};
  const svcName = j => j.title ? `${SVC[j.service]||'Work'} – ${j.title}` : (SVC[j.service]||'Work');
  const freq = j => j.monthly ? 'Every month' : j.weeks ? `Every ${j.weeks} weeks` : 'One-off';
  const today = () => new Date().toISOString().slice(0,10);
  const invNo = n => `${window.PURGO_DEV?'DEV-':''}INV-${n}`;
  const qNo = x => x.no ? `${window.PURGO_DEV?'DEV-':''}PQ-${x.no}` : (x.ref||'Quote');
  const addr = x => [x.line, x.postcode].filter(Boolean).join(', ');
  const VST = {booked:['Booked','booked'], done:['Done','done'], skipped:['Not done','bad']};
  // a sent quote past its valid-until date (supabase/quote-expiry.sql) can't be accepted: the customer asks for an updated one
  const ukToday = () => new Date().toLocaleDateString('en-CA', {timeZone:'Europe/London'});
  const pfExp = p => !!p.valid && p.valid < ukToday();
  const qExp = x => x.status==='sent' && !!x.valid && x.valid < ukToday();
  const qSt = x => x.status==='accepted' ? ['Accepted','done'] : x.status==='declined' ? ['Declined','todo'] : qExp(x) ? (x.requote ? ['Update requested','warn'] : ['Expired','bad']) : ['Waiting for you','warn'];
  const left = i => Math.max(0, Math.round(((+i.total||0) - (+i.paid||0))*100)/100);
  const iSt = i => left(i) <= 0 ? ['Paid','done'] : i.due && i.due < today() ? ['Overdue','bad'] : +i.paid>0 ? ['Part paid','warn'] : ['To pay','warn'];
  const dueTxt = i => i.due && i.date && i.due <= i.date ? 'due on completion' : i.due ? `due ${fmtD(i.due)}` : '';

  function renderAccList(){
    A = null; P = null;
    root().innerHTML = `<div class="viewbar"><div><h2 class="vtitle">Welcome${ME && ME.name ? ', ' + esc(ME.name.split(' ')[0]) : ''}</h2><p class="sub">Your accounts with Purgō</p></div></div>
      <section class="card"><div class="qlist">${accList.map(a=>`<div class="qitem pt-li" data-acc="${a.id}"><div class="m"><b>${esc(a.name)}</b></div><span></span><button class="btn sm" type="button">Open</button></div>`).join('')}</div></section>${pwBox()}`;
    root().querySelectorAll('[data-acc]').forEach(r=> r.onclick = ()=> openAccount(r.dataset.acc));
    bindPw();
  }
  async function openAccount(id, keep){
    if(!A || A.id!==id){ team = null; newLogin = null; editAcc = false; aAsk = null; }
    root().innerHTML = `<section class="card"><p class="hint">Loading…</p></section>`;
    try{ const {data, error} = await sb.rpc('customer_account', {acc:id}); if(error) throw error; if(!data) throw new Error('Not found'); A = data; }
    catch(e){ root().innerHTML = `<section class="card"><p class="note b">${isNetErr(e) ? 'No connection. Check your internet and try again.' : 'Could not open your account: ' + esc(e.message||e)}</p><div style="margin-top:10px"><button class="btn" type="button" id="ptRetry">Try again</button></div></section>`; $('ptRetry').onclick = ()=>openAccount(id); return; }
    P = null;
    if(!keep){ aTab = 'overview'; aSite = null; }
    renderA();
  }
  // sites: the account's addresses, plus any work at an address that isn't one of them
  function siteList(){
    const S = (A.sites||[]).map(x=>({id:x.id, line:x.line, postcode:x.postcode}));
    const key = x => (String(x.line||'').toLowerCase().replace(/\s+/g,' ').trim() + '|' + String(x.postcode||'').toUpperCase().replace(/\s/g,''));
    const byKey = new Map(S.map(x=>[key(x), x]));
    for(const j of [...(A.jobs||[]), ...(A.visits||[]).filter(v=>!v.pf)]){   // portfolio properties stay in the portfolio
      if(j.site && S.some(x=>x.id===j.site)) continue;
      const k = key(j); if(!j.line && !j.postcode) continue;
      if(!byKey.has(k)){ const x = {id:'k:'+k, line:j.line, postcode:j.postcode}; S.push(x); byKey.set(k, x); }
    }
    S.forEach(x=>{ const k = key(x), at = o => (o.site ? o.site===x.id : false) || key(o)===k;
      x.jobs = (A.jobs||[]).filter(at); x.visits = (A.visits||[]).filter(v=>!v.pf).filter(at); });
    return S.sort((a,b)=>String(a.line||'').localeCompare(String(b.line||'')));
  }
  function renderA(){
    if(!A) return onShow();
    const V = A.visits||[], up = V.filter(v=>v.status==='booked' && v.date>=today()).sort((a,b)=>a.date.localeCompare(b.date));
    const tabs = [['overview','Overview'],['sites','Sites'],['visits','Visits'],['quotes','Quotes'],['invoices','Invoices'],['comms','Communications'],['account','Account']];
    root().innerHTML = `
      ${previewAcc ? `<div class="pt-preview pf-noprint"><b>Preview</b> – this is exactly what the customer sees. <button class="btn sm" type="button" id="ptBackAcc">← Back to the account</button></div>` : ''}
      <div class="viewbar pf-noprint"><div>${!previewAcc && accList && accList.length>1 ? `<p class="hint" style="margin:0"><a href="#" id="ptAccAll">← All accounts</a></p>` : ''}<h2 class="vtitle">${esc(A.name)}</h2><p class="sub">Your account with Purgō</p></div>
        <div class="vb-actions"><div class="seg" id="ptATabs">${tabs.map(([k,l])=>`<button type="button" data-t="${k}" class="${aTab===k?'on':''}">${l}</button>`).join('')}</div></div></div>
      <div id="ptABody"></div>`;
    const bk = $('ptBackAcc'); if(bk) bk.onclick = ()=>{ const id = previewAcc; previewAcc = null; A = null; if(typeof ACCOUNTS!=='undefined') ACCOUNTS.open(id); else show('accounts'); };
    const al = $('ptAccAll'); if(al) al.onclick = e=>{ e.preventDefault(); renderAccList(); };
    root().querySelectorAll('#ptATabs button').forEach(b=> b.onclick = ()=>{ aTab = b.dataset.t; aSite = null; aAsk = null; renderA(); window.scrollTo(0,0); });
    const box = $('ptABody');
    if(aTab==='sites') return aSite ? renderASite(box) : renderASites(box);
    if(aTab==='visits') return renderAVisits(box);
    if(aTab==='quotes') return renderAQuotes(box);
    if(aTab==='invoices') return renderAInvoices(box);
    if(aTab==='comms') return renderComms(box, A.id);
    if(aTab==='account') return renderAccount(box);
    renderAOverview(box, up);
  }
  const vLine = v => `<div class="pt-line pt-vl"><b>${fmtD(v.date)}${v.time&&v.status==='booked'?` <small>around ${esc(String(v.time).slice(0,5))}</small>`:''}</b><small>${esc(svcName(v))} · ${esc(addr(v))}</small><small><span class="pt-st ${(VST[v.status]||VST.booked)[1]}">${(VST[v.status]||VST.booked)[0]}</span></small></div>`;
  const qLine = x => `<div class="qitem"><div class="m"><b>${esc(qNo(x))}${x.address?' · '+esc(x.address):''}</b><small>${gbp(+x.total||0)} · sent ${fmtD(x.shared)}${x.accepted?' · accepted '+fmtD(x.accepted):''}${x.status==='sent' && x.valid ? (qExp(x) ? (x.requote ? ` · you asked for an updated quote on ${fmtD(x.requote)}` : ` · expired ${fmtD(x.valid)}`) : ` · valid until ${fmtD(x.valid)}`) : ''}</small></div><span class="pt-st ${qSt(x)[1]}">${qSt(x)[0]}</span><div class="qacts"><a class="btn sm ${x.status==='sent' && !(qExp(x) && x.requote)?'pri':''}" href="/q?t=${esc(x.token)}" target="_blank" rel="noopener">${x.status!=='sent' ? 'View' : qExp(x) ? (x.requote ? 'View' : 'Request an update') : 'View and accept'}</a></div></div>`;
  const iLine = i => `<div class="qitem"><div class="m"><b>${esc(invNo(i.no))}</b><small>${fmtD(i.date)} · ${gbp(+i.total||0)}${left(i)>0?` · ${dueTxt(i)}`:''}${+i.paid>0&&left(i)>0?` · ${gbp(left(i))} left to pay`:''}</small></div><span class="pt-st ${iSt(i)[1]}">${iSt(i)[0]}</span><div class="qacts"><a class="btn sm ${left(i)>0?'pri':''}" href="/i?t=${esc(i.token)}" target="_blank" rel="noopener">${left(i)>0?'View and pay':'View'}</a></div></div>`;
  function renderAOverview(box, up){
    const V = A.visits||[], done = V.filter(v=>v.status==='done'), Q = A.quotes||[], I = A.invoices||[], PF = A.portfolios||[];
    const qWait = Q.filter(x=>x.status==='sent' && !qExp(x)), qOld = Q.filter(x=>qExp(x) && !x.requote), owe = I.filter(i=>left(i)>0), overdue = owe.filter(i=>i.due && i.due<today());
    const pfWait = PF.filter(p=>!pfExp(p)).reduce((t,p)=>t+(+p.to_accept||0),0), openReq = (A.requests||[]).filter(r=>r.status==='open');
    const yr = new Date(Date.now()-365*864e5).toISOString().slice(0,10);
    box.innerHTML = `
      <section class="card"><div class="pt-counts pt-counts-a">
        <button type="button" class="pt-cnt" data-go="visits"><b>${up.length}</b><span>Visits coming up</span></button>
        <button type="button" class="pt-cnt good" data-go="visits"><b>${done.filter(v=>v.date>=yr).length}</b><span>Visits done this year</span></button>
        <button type="button" class="pt-cnt ${qWait.length+pfWait?'warn':''}" data-go="quotes"><b>${qWait.length+pfWait}</b><span>Quotes to accept</span></button>
        <button type="button" class="pt-cnt ${overdue.length?'bad':owe.length?'warn':''}" data-go="invoices"><b>${gbp(owe.reduce((t,i)=>t+left(i),0))}</b><span>${overdue.length?`To pay (${overdue.length} overdue)`:'To pay'}</span></button>
      </div></section>
      ${PF.map(p=>`<section class="card pt-accept-cta"><div><h3 style="margin:0">${esc(p.name)}</h3><p class="hint" style="margin:4px 0 0">${p.total} propert${p.total===1?'y':'ies'} · ${p.done} completed${p.to_accept ? (pfExp(p) ? ` · <b>quote expired – ask us for an updated one</b>` : ` · <b>${p.to_accept} quoted, waiting for you</b>`) : ''}</p></div><button class="btn pri" type="button" data-pf="${p.id}">Open</button></section>`).join('')}
      ${qWait.length ? `<section class="card"><h3 style="margin-top:0">Quotes waiting for you</h3><div class="qlist">${qWait.map(qLine).join('')}</div></section>` : ''}
      ${qOld.length ? `<section class="card"><h3 style="margin-top:0">Expired quotes</h3><div class="qlist">${qOld.map(qLine).join('')}</div><p class="hint">These are past their valid-until date. Open one and press <b>Request an updated quote</b> and we'll send you up-to-date prices.</p></section>` : ''}
      ${owe.length ? `<section class="card"><h3 style="margin-top:0">To pay</h3><div class="qlist">${owe.map(iLine).join('')}</div></section>` : ''}
      <div class="pt-grid">
        <section class="card"><h3 style="margin-top:0">Coming up</h3>${up.length ? up.slice(0,6).map(vLine).join('') : '<p class="hint">No visits booked at the moment.</p>'}</section>
        <section class="card"><h3 style="margin-top:0">Recently done</h3>${done.length ? done.slice(0,6).map(vLine).join('') : '<p class="hint">Nothing done yet.</p>'}</section>
        <section class="card"><h3 style="margin-top:0">Need something else?</h3><p class="hint">Ask us to quote for more work at one of your sites, or somewhere new.</p>
          ${openReq.length ? `<div class="pt-req-list">${openReq.map(reqLine).join('')}</div>` : ''}
          <div style="margin-top:10px"><button class="btn pri" type="button" id="ptAskNew">Request a quote</button></div></section>
      </div>`;
    box.querySelectorAll('[data-go]').forEach(b=> b.onclick = ()=>{ aTab = b.dataset.go; renderA(); window.scrollTo(0,0); });
    box.querySelectorAll('[data-pf]').forEach(b=> b.onclick = ()=> open(b.dataset.pf));
    $('ptAskNew').onclick = ()=>{ aTab = 'sites'; aSite = null; aAsk = 'any'; renderA(); window.scrollTo(0,0); };
  }
  const RQS = {open:['Requested','booked'], quoted:['Quoted','done'], closed:['Closed','todo']};
  const reqLine = q => `<div class="pt-req"><div><b>${esc((q.services||[]).join(', '))}</b><small>${esc(q.address||'')} · asked ${fmtD(q.at)}${q.timing?' · '+esc(q.timing):''}</small>${q.reply?`<small class="pt-req-reply">Purgō: ${esc(q.reply)}</small>`:''}</div><span class="pt-st ${(RQS[q.status]||RQS.open)[1]}">${(RQS[q.status]||RQS.open)[0]}</span></div>`;

  function renderASites(box){
    const S = siteList(), PF = A.portfolios||[];
    box.innerHTML = `${aAsk ? askHTML(null) : ''}
      <section class="card"><div class="svc-head"><h3 style="margin:0">Your sites</h3>${aAsk?'':'<button class="btn sm pri" type="button" id="ptAsk">Request a quote</button>'}</div>
      ${S.length ? `<div class="pf-tbl" style="margin-top:10px"><table class="pt-tbl"><thead><tr><th>Site</th><th>Regular work</th><th>Next visit</th><th>Last done</th></tr></thead><tbody>${S.map(x=>{
        const nx = x.visits.filter(v=>v.status==='booked' && v.date>=today()).sort((a,b)=>a.date.localeCompare(b.date))[0], ld = x.visits.find(v=>v.status==='done');
        return `<tr data-asite="${esc(x.id)}"><td><b>${esc(x.line||'Site')}</b><small>${esc(x.postcode||'')}</small></td><td>${x.jobs.length ? x.jobs.map(j=>`${esc(SVC[j.service]||'Work')} <small>${esc(freq(j))}</small>`).join('<br>') : '<small>–</small>'}</td><td>${nx?fmtD(nx.date):'<small>–</small>'}</td><td>${ld?fmtD(ld.date):'<small>–</small>'}</td></tr>`; }).join('')}</tbody></table></div>`
        : `<p class="hint">${PF.length ? 'Your properties are in your portfolio (Overview → Open).' : 'No sites yet.'}</p>`}</section>
      ${PF.length && S.length ? `<p class="hint">Properties in ${PF.map(p=>esc(p.name)).join(', ')} are in the portfolio (Overview → Open).</p>` : ''}`;
    box.querySelectorAll('[data-asite]').forEach(r=> r.onclick = ()=>{ aSite = r.dataset.asite; aAsk = null; renderA(); window.scrollTo(0,0); });
    const ask = $('ptAsk'); if(ask) ask.onclick = ()=>{ aAsk = 'any'; renderA(); };
    bindAsk(null);
  }
  function renderASite(box){
    const x = siteList().find(s=>s.id===aSite); if(!x){ aSite = null; return renderA(); }
    const up = x.visits.filter(v=>v.status==='booked' && v.date>=today()).sort((a,b)=>a.date.localeCompare(b.date)), past = x.visits.filter(v=>v.status!=='booked' || v.date<today());
    const real = !String(x.id).startsWith('k:'), reqs = (A.requests||[]).filter(q=> real ? q.site===x.id : String(q.address||'').toLowerCase().startsWith(String(x.line||'').toLowerCase()));
    box.innerHTML = `<p class="hint pf-noprint" style="margin:0 0 8px"><a href="#" id="ptSBack">← All sites</a></p>
      <section class="card"><p class="hint" style="margin:0">SITE</p><h2 class="vtitle" style="font-size:1.35rem">${esc(x.line||'Site')}</h2><p class="sub">${esc(x.postcode||'')}</p></section>
      <section class="card"><h3 style="margin-top:0">Regular work</h3>${x.jobs.length ? `<div class="qlist">${x.jobs.map(j=>`<div class="qitem"><div class="m"><b>${esc(svcName(j))}</b><small>${esc(freq(j))}${j.status==='paused'?' · paused':''}${j.next_due&&j.status==='active'?' · next due '+fmtD(j.next_due):''}</small></div><span></span><b>${gbp(+j.price||0)}</b></div>`).join('')}</div>` : '<p class="hint">No regular work here.</p>'}</section>
      <div class="pt-grid"><section class="card"><h3 style="margin-top:0">Coming up</h3>${up.length ? up.map(vLine).join('') : '<p class="hint">Nothing booked.</p>'}</section>
        <section class="card"><h3 style="margin-top:0">Work history</h3>${past.length ? past.map(vLine).join('') : '<p class="hint">No visits yet.</p>'}</section></div>
      ${aAsk ? askHTML(x) : `<section class="card"><div class="svc-head"><h3 style="margin:0">Other work at this site</h3><button class="btn sm pri pf-noprint" type="button" id="ptAsk">Request a quote</button></div>${reqs.length ? `<div class="pt-req-list">${reqs.map(reqLine).join('')}</div>` : '<p class="hint" style="margin:8px 0 0">Need windows, roof, gutters, paths or anything else here? Ask for a quote and we\'ll price it.</p>'}</section>`}`;
    $('ptSBack').onclick = e=>{ e.preventDefault(); aSite = null; aAsk = null; renderA(); };
    const ask = $('ptAsk'); if(ask) ask.onclick = ()=>{ aAsk = x.id; renderA(); };
    bindAsk(x);
  }
  function askHTML(x){
    const S = (A.sites||[]);
    return `<section class="card pf-noprint"><h3 style="margin-top:0">Request a quote</h3>
      ${x ? `<p class="hint">At ${esc(addr(x))}.</p>` : `<div class="fields"><label class="f wide">Where<select id="rqSite">${S.map(s=>`<option value="${s.id}">${esc(addr(s))}</option>`).join('')}<option value="">Somewhere else…</option></select></label>
        <label class="f wide" id="rqAddrBox" ${S.length?'hidden':''}>Address and postcode<input id="rqAddr" maxlength="300" placeholder="e.g. Unit 4, Dock Street, Hull HU1 2AB"></label></div>`}
      <div class="checks" style="margin:10px 0">${SERVICES.map((v,ix)=>`<label class="ck"><input type="checkbox" data-rs="${ix}">${esc(v)}</label>`).join('')}</div>
      <div class="fields"><label class="f wide">Details (optional)<textarea id="rqDet" rows="3" maxlength="2000" placeholder="e.g. front elevation only, the car park as well"></textarea></label>
        <label class="f">When<select id="rqWhen">${TIMING.map(t=>`<option>${esc(t)}</option>`).join('')}</select></label></div>
      <div class="vb-actions" style="margin-top:12px"><button class="btn" type="button" id="rqCancel">Cancel</button><button class="btn pri" type="button" id="rqSend" ${previewAcc?'disabled':''}>Send request</button></div>
      ${previewAcc?'<p class="hint">Preview: the customer sends requests here.</p>':''}</section>`;
  }
  function bindAsk(x){
    const c = $('rqCancel'); if(c) c.onclick = ()=>{ aAsk = null; renderA(); };
    const sel = $('rqSite'); if(sel) sel.onchange = ()=>{ $('rqAddrBox').hidden = !!sel.value; };
    const go = $('rqSend'); if(!go) return;
    go.onclick = async ()=>{
      const svc = [...root().querySelectorAll('[data-rs]:checked')].map(b=>SERVICES[+b.dataset.rs]);
      if(!svc.length){ flash('Tick at least one service'); return; }
      let site = null, where = null;
      if(x){ if(!String(x.id).startsWith('k:')) site = x.id; else where = addr(x); }
      else { site = sel && sel.value ? sel.value : null; if(!site){ where = ($('rqAddr').value||'').trim(); if(!where){ flash('Tell us the address'); return; } } }
      go.disabled = true;
      const {error} = await sb.rpc('customer_request_work', {acc:A.id, p_site:site, p_address:where, p_services:svc, p_details:$('rqDet').value, p_timing:$('rqWhen').value});
      if(error){ go.disabled = false; flash(isNetErr(error) ? 'No connection. Nothing was sent – please try again.' : 'Not sent: ' + error.message); return; }
      aAsk = null; flash('Thank you – we\'ll be in touch with a price'); openAccount(A.id, true);
    };
  }
  function renderAVisits(box){
    const V = A.visits||[], up = V.filter(v=>v.status==='booked' && v.date>=today()).sort((a,b)=>a.date.localeCompare(b.date)), past = V.filter(v=>!(v.status==='booked' && v.date>=today()));
    box.innerHTML = `<div class="pt-grid"><section class="card"><h3 style="margin-top:0">Coming up</h3>${up.length ? up.map(vLine).join('') : '<p class="hint">No visits booked at the moment.</p>'}</section>
      <section class="card"><h3 style="margin-top:0">Done</h3>${past.length ? past.map(vLine).join('') : '<p class="hint">No visits yet.</p>'}<p class="hint">The last two years.</p></section></div>
      ${(A.portfolios||[]).length ? `<p class="hint">Portfolio properties have their own work history: Overview → Open.</p>` : ''}`;
  }
  function renderAQuotes(box){
    const Q = A.quotes||[], PF = (A.portfolios||[]).filter(p=>p.to_accept);
    box.innerHTML = `${PF.map(p=>`<section class="card pt-accept-cta"><div><h3 style="margin:0">${esc(p.name)}</h3><p class="hint" style="margin:4px 0 0">${pfExp(p) ? `Quote expired ${fmtD(p.valid)} – ${p.to_accept} propert${p.to_accept===1?'y':'ies'} not accepted` : `${p.to_accept} propert${p.to_accept===1?'y':'ies'} quoted, waiting for you`}</p></div><button class="btn pri" type="button" data-pfq="${p.id}">${pfExp(p) ? 'Request an update' : 'View and accept'}</button></section>`).join('')}
      <section class="card">${Q.length ? `<div class="qlist">${Q.map(qLine).join('')}</div>` : '<p class="hint">No quotes yet.</p>'}<p class="hint">Each quote opens in a new tab, where you can accept it online – or, once it has expired, ask us for an updated one.</p></section>`;
    box.querySelectorAll('[data-pfq]').forEach(b=> b.onclick = ()=>{ tab = 'quote'; keepTab = true; open(b.dataset.pfq); });
  }
  function renderAInvoices(box){
    const I = A.invoices||[], owe = I.filter(i=>left(i)>0);
    box.innerHTML = `<section class="card">${owe.length ? `<p style="margin:0 0 10px"><b>${gbp(owe.reduce((t,i)=>t+left(i),0))}</b> to pay on ${owe.length} invoice${owe.length===1?'':'s'}.</p>` : ''}
      ${I.length ? `<div class="qlist">${I.map(iLine).join('')}</div>` : '<p class="hint">No invoices yet.</p>'}
      <p class="hint">${A.kind==='com' ? `Our invoices are due ${A.terms ? A.terms + ' days from the invoice date' : 'on completion'}.` : 'Invoices are due on completion.'} Each opens in a new tab, where you can pay online or see our bank details.</p></section>`;
  }

  /* ---------- Account: business details, their team, password ---------- */
  let editAcc = false, team = null, newLogin = null;
  const BIZ = [['client','Company name'],['contact','Main contact'],['email','Email'],['phone','Phone'],['billing_address','Billing address'],['accounts_email','Accounts email (for invoices)'],['po_note','Purchase order / reference']];
  const bizVal = k => A ? (k==='client' ? (A.name||'') : (A[k]||'')) : ['client','contact','email'].includes(k) ? (P[k]||'') : ((P.details||{})[k]||'');
  async function loadTeam(){ try{ const {data} = A ? await sb.rpc('customer_account_team', {acc:A.id}) : await sb.rpc('customer_team', {pid:P.id}); team = data || []; }catch(e){ team = []; } }
  const onAccTab = () => A ? (aTab==='account' && !P) : tab==='account';
  async function renderAccount(box){
    if(team===null){ box.innerHTML = '<section class="card"><p class="hint">Loading…</p></section>'; await loadTeam(); if(!onAccTab()) return; }
    const d = A ? {} : (P.details || {});
    const prev = previewOf || previewAcc;
    const biz = editAcc ? `<div class="fields">${BIZ.map(([k,l])=> k==='billing_address' ? `<label class="f wide">${l}<textarea data-bz="${k}" rows="2" maxlength="400">${esc(bizVal(k))}</textarea></label>`
        : `<label class="f ${k==='client'?'wide':''}">${l}<input data-bz="${k}" value="${esc(bizVal(k))}" maxlength="200" ${/email/.test(k)?'type="email" autocapitalize="off"':''}${k==='phone'?' inputmode="tel"':''}></label>`).join('')}
        ${prev ? '' : `<label class="f">Your name<input data-bz="my_name" value="${esc((ME&&ME.name)||'')}" maxlength="80"></label>`}</div>
        <div class="vb-actions" style="margin-top:12px"><button class="btn" type="button" id="bzCancel">Cancel</button><button class="btn pri" type="button" id="bzSave" ${prev?'disabled':''}>Save changes</button></div>`
      : `<dl class="enq-dl">${BIZ.map(([k,l])=>`<dt>${esc(l)}</dt><dd>${esc(bizVal(k))||'<span class="hint">–</span>'}</dd>`).join('')}</dl>
        ${d.updated_at?`<p class="hint" style="margin:6px 0 0">Last updated ${fmtD(d.updated_at)}${d.updated_by?' by '+esc(d.updated_by):''}</p>`:''}`;
    box.innerHTML = `<section class="card"><div class="svc-head"><h3 style="margin:0">Business &amp; contact details</h3>${editAcc?'':`<button class="btn sm" type="button" id="bzEdit">Edit details</button>`}</div>
        <p class="hint">Where we send quotes and invoices, and who we contact. Changes reach Purgō straight away.</p>${biz}</section>
      <section class="card"><h3 style="margin-top:0">Your team</h3>
        <p class="hint">Everyone here can sign in and see this account. Add colleagues who need access; we email them an invitation to choose their own password.</p>
        <div class="qlist">${(team||[]).map(t=>`<div class="qitem"><div class="m"><b>${esc(t.name||t.email)}${t.me?' <span class="hint">(you)</span>':''}</b><small>${esc(t.email||'')}${t.added_by?' · added by '+esc(t.added_by.replace(' (customer)','')):''}</small></div>${t.me||prev?'':`<button class="btn sm del" type="button" data-rmt="${t.id}">Remove</button>`}</div>`).join('') || '<p class="hint">Only you so far.</p>'}</div>
        ${newLogin ? `<div class="note ${newLogin.link?'w':''}" style="margin-top:10px">${newLogin.emailed ? (newLogin.existing ? `${esc(newLogin.name)} already had a Purgō login, so they can now see this account too. We've emailed them to let them know.` : `We've emailed ${esc(newLogin.name)} an invitation. They'll choose their own password from the link in it.`) : newLogin.link ? `Login made for ${esc(newLogin.name)}, but our email isn't working just now. Please send them this link privately so they can choose their password (it works once, for 7 days): <code style="word-break:break-all">${esc(newLogin.link)}</code>` : `${esc(newLogin.name)} already had a Purgō login and can now see this account.`}</div>` : ''}
        <h4 class="pf-h4">Add a colleague</h4>
        <div class="fields"><label class="f">Name<input id="tmName" maxlength="80"></label><label class="f">Email<input id="tmEmail" type="email" autocapitalize="off" maxlength="200"></label></div>
        <div class="vb-actions" style="margin-top:10px">${prev?'<span class="hint" style="margin:0">Preview: the customer adds colleagues here.</span>':''}<button class="btn pri" type="button" id="tmAdd" ${prev?'disabled':''}>Add colleague</button></div></section>
      ${pwBox()}`;
    bindPw();
    const e = $('bzEdit'); if(e) e.onclick = ()=>{ editAcc = true; renderAccount(box); };
    const c = $('bzCancel'); if(c) c.onclick = ()=>{ editAcc = false; renderAccount(box); };
    const sv = $('bzSave'); if(sv) sv.onclick = async ()=>{
      const p = {}; box.querySelectorAll('[data-bz]').forEach(x=>{ p[x.dataset.bz] = x.value; });
      if(!String(p.client||'').trim()){ flash('Please keep the company name'); return; }
      sv.disabled = true;
      if(A){ p.name = p.client; delete p.client; }
      const {data, error} = A ? await sb.rpc('customer_update_account', {acc:A.id, p}) : await sb.rpc('customer_update_details', {pid:P.id, p});
      if(error){ sv.disabled = false; flash(isNetErr(error) ? 'No connection. Nothing was saved – please try again.' : 'Not saved: ' + error.message); return; }
      if(p.my_name && ME){ ME.name = p.my_name.trim() || ME.name; const w = $('who'); if(w) w.textContent = ME.name; }
      editAcc = false; team = null; flash(data && data.changed ? 'Saved – thank you' : 'Nothing changed');
      if(A) await openAccount(A.id, true); else { keepTab = true; await open(P.id); }
    };
    box.querySelectorAll('[data-rmt]').forEach(b=> b.onclick = async ()=>{
      const t = team.find(x=>x.id===b.dataset.rmt);
      if(!confirmInline('rmt'+b.dataset.rmt, `Press Remove again to stop ${t ? (t.name||t.email) : 'them'} signing in to this account`)) return;
      b.disabled = true;
      const {data, error} = await sb.functions.invoke('customer-accounts', {body:Object.assign(A ? {accountId:A.id} : {portfolioId:P.id}, {action:'removeColleague', userId:b.dataset.rmt})});
      if(error || (data && data.error)){ b.disabled = false; flash('Not removed: ' + ((data && data.error) || error.message)); return; }
      team = null; newLogin = null; flash('Removed'); renderAccount(box);
    });
    const add = $('tmAdd'); if(add) add.onclick = async ()=>{
      const name = $('tmName').value.trim(), email = $('tmEmail').value.trim();
      if(!name){ flash("Add your colleague's name"); return; } if(!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)){ flash('Enter a valid email address'); return; }
      add.disabled = true;
      const {data, error} = await sb.functions.invoke('customer-accounts', {body:Object.assign(A ? {accountId:A.id} : {portfolioId:P.id}, {action:'invite', name, email})});
      let msg = data && data.error; if(error && !msg){ try{ msg = (await error.context.json()).error; }catch(x){ msg = error.message; } }
      if(msg){ add.disabled = false; flash('Not added: ' + msg); return; }
      newLogin = {name, email, emailed:data.emailed, link:data.link, existing:data.existing}; team = null; renderAccount(box);
    };
  }

  /* ---------- the customer's property details (customer_update_site) ---------- */
  let editing = null, asking = null, askKind = 'quote';
  const BTIMING = ['As soon as possible','Within the next 2 weeks','Within the next month','I\'ll arrange a date with you'];
  const SERVICES = ['Window cleaning','Gutter clearing','Gutter repairs','Fascia & soffit cleaning','Roof cleaning & moss removal','Driveway / path / patio cleaning','Render & cladding soft wash','Solar panel cleaning','Something else'];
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
  function workHTML(s){
    const it = items().find(i=>i.id===s.id), acc = acceptedMap().get(s.id), Q = P.quote;
    const pfLine = it ? `<div class="qitem"><div class="m"><b>Portfolio quote${Q.ref?' '+esc(Q.ref):''}</b><small>${gbp(+it.price||0)}${Q.visits>1?' per visit':''}${acc ? ` · accepted ${fmtD(acc.at)}` : qExpiry() ? ` · ${qExpired()?'expired':'valid until'} ${fmtD(qExpiry())}` : ''}</small></div>
      <span class="pt-st ${acc?'done':qExpired()?'bad':'warn'}">${acc?'Accepted':qExpired()?'Expired':'Waiting for you'}</span><div class="qacts"><button class="btn sm ${acc?'':'pri'}" type="button" data-ptq>${acc?'View':qExpired()?'Request an update':'View and accept'}</button></div></div>` : '';
    const Qs = s.quotes||[], J = s.jobs||[];
    return `<section class="card"><h3 style="margin-top:0">Quotes</h3>${pfLine || Qs.length ? `<div class="qlist">${pfLine}${Qs.map(qLine).join('')}</div>` : '<p class="hint" style="margin:0">No quotes for this property yet. Ask for one below.</p>'}</section>
      <section class="card"><h3 style="margin-top:0">Jobs &amp; visits</h3>${J.length ? `<div class="qlist">${J.map(j=>`<div class="qitem"><div class="m"><b>${esc(svcName(j))}</b><small>${esc(freq(j))}${j.status==='paused'?' · paused':''}</small><small>${j.next ? `<b>Next visit ${fmtD(j.next.date)}${j.next.time?' around '+esc(String(j.next.time).slice(0,5)):''}</b>` : j.status==='active' ? 'Next visit to be booked' : j.status==='ended' ? 'Completed' : ''}${j.last?` · last done ${fmtD(j.last)}`:''}</small></div><span></span><b>${gbp(+j.price||0)}</b></div>${j.report || (j.photos||[]).length ? `<div class="pt-hist pt-jobrep">${visitHTML({done:j.last, status:'done', services:'Job report – ' + svcName(j), work:(j.report||{}).work, report:j.report, photos:jobPh(j.photos)})}</div>` : ''}`).join('')}</div>`
        : `<p class="hint" style="margin:0">${js(s)==='booked' ? `Booked for ${s.job && s.job.booked ? fmtD(s.job.booked) : 'a date to be confirmed'}.` : 'Nothing booked at this property at the moment.'}</p>`}</section>`;
  }
  function requestHTML(s){
    const mine = (P.requests||[]).filter(q=>q.site===s.id);
    const list = mine.length ? `<div class="pt-req-list">${mine.map(q=>`<div class="pt-req"><div><b>${q.kind==='book'?'Book: ':'Quote: '}${esc(q.services.join(', '))}</b><small>Asked ${fmtD(q.at)}${q.timing?' · '+esc(q.timing):''}${q.details?' · '+esc(q.details):''}</small>${q.reply?`<small class="pt-req-reply">Purgō: ${esc(q.reply)}</small>`:''}</div><span class="pt-st ${(RQ[q.status]||RQ.open)[1]}">${(RQ[q.status]||RQ.open)[0]}</span></div>`).join('')}</div>` : '';
    const book = askKind==='book';
    if(asking===s.id) return `<section class="card pf-noprint"><h3 style="margin-top:0">${book?'Book work':'Request a quote'}</h3>
      <p class="hint">${book ? `Tick the work you'd like us to book in at ${esc(s.name||s.address)}. If it's already been priced we'll book it at that price; if not, we'll confirm the price before we come.` : `Tick what you'd like us to quote for at ${esc(s.name||s.address)}. We'll price it and send you a quote.`}</p>
      <div class="checks" style="margin:10px 0">${SERVICES.map((x,ix)=>`<label class="ck"><input type="checkbox" data-rs="${ix}">${esc(x)}</label>`).join('')}</div>
      <div class="fields"><label class="f wide">Details (optional)<textarea id="rqDet" rows="3" maxlength="2000" placeholder="e.g. front elevation only, moss on the north roof, the car park as well"></textarea></label>
        <label class="f">When<select id="rqWhen">${(askKind==='book'?BTIMING:TIMING).map(t=>`<option>${esc(t)}</option>`).join('')}</select></label></div>
      <div class="vb-actions" style="margin-top:12px"><button class="btn" type="button" id="rqCancel">Cancel</button><button class="btn pri" type="button" id="rqSend" ${previewOf?'disabled':''}>Send request</button></div>
      ${previewOf?'<p class="hint">Preview: the customer sends requests here.</p>':''}${list}</section>`;
    return `<section class="card"><div class="svc-head"><h3 style="margin:0">Need something done here?</h3><span class="pf-noprint" style="display:flex;gap:6px;flex-wrap:wrap"><button class="btn sm" type="button" id="rqOpen">Request a quote</button><button class="btn sm pri" type="button" id="rqBook">Book work</button></span></div>
      ${list || '<p class="hint" style="margin:8px 0 0">Windows, roof, gutters, driveways or anything else: ask for a quote, or ask us to book work in.</p>'}</section>`;
  }
  function bindRequest(s){
    const o = $('rqOpen'); if(o) o.onclick = ()=>{ asking = s.id; askKind = 'quote'; editing = null; render(); };
    const bk = $('rqBook'); if(bk) bk.onclick = ()=>{ asking = s.id; askKind = 'book'; editing = null; render(); };
    root().querySelectorAll('[data-ptq]').forEach(b=> b.onclick = ()=>{ tab = 'quote'; siteId = null; render(); window.scrollTo(0,0); });
    const c = $('rqCancel'); if(c) c.onclick = ()=>{ asking = null; render(); };
    const go = $('rqSend'); if(!go) return;
    go.onclick = async ()=>{
      const svc = [...root().querySelectorAll('[data-rs]:checked')].map(b=>SERVICES[+b.dataset.rs]);
      if(!svc.length){ flash('Tick at least one service'); return; }
      go.disabled = true;
      const book = askKind==='book';
      const {error} = await sb.rpc(book ? 'customer_request_booking' : 'customer_request_quote', {p_site:s.id, p_services:svc, p_details:$('rqDet').value, p_timing:$('rqWhen').value});
      if(error){ go.disabled = false; flash(isNetErr(error) ? 'No connection. Nothing was sent – please try again.' : 'Not sent: ' + error.message); return; }
      asking = null; flash(book ? 'Thank you – we\'ll be in touch to confirm a date' : 'Thank you – we\'ll be in touch with a price');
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
    if(open.length && qExpired()) return `<section class="card pf-noprint pt-acc pt-expired">${expiredHTML(open.length)}
      ${done.length ? `<h4 class="pf-h4">Already accepted</h4><div class="pt-acc-done">${done.map(i=>`<div><span>${esc(i.ref)}. ${esc(i.name)}</span><small>Accepted ${fmtD(m.get(i.id).at)}</small></div>`).join('')}</div>` : ''}
    </section>`;
    return `<section class="card pf-noprint pt-acc">
      <h3 style="margin-top:0">${open.length ? 'Accept this quote' : 'Quote accepted – thank you'}</h3>
      ${open.length ? `<p class="hint">${qExpiry() ? `Valid until <b>${fmtD(qExpiry())}</b>. ` : ''}Tick the properties you'd like us to do, then press Accept. You can accept the rest later.${+Q.discPct>0 ? ` The ${+Q.discPct}% portfolio discount applies when ${+Q.discMin||1} or more properties are accepted.` : ''}${Q.visits>1 ? ` Prices are per visit (${esc(Q.freq||'')}).` : ''}</p>
        <label class="ck" style="margin:8px 0"><input type="checkbox" id="ptAccAll" checked><b>All ${open.length} propert${open.length===1?'y':'ies'}</b></label>
        <div class="sec-pick pt-acc-list">${open.map(i=>`<label class="ck sec-row"><input type="checkbox" data-acc="${esc(i.id)}" checked><span>${esc(i.ref)}. ${esc(i.name)}${i.address||i.postcode?`<small>${esc([i.address, i.postcode].filter(Boolean).join(', '))}</small>`:''}</span><b>${gbp(+i.price||0)}</b></label>`).join('')}</div>
        <div class="pt-acc-sum" id="ptAccSum"></div>
        <label class="f" style="margin-top:10px">Anything we should know? (optional)<input id="ptAccNote" maxlength="500" placeholder="e.g. purchase order number, access arrangements"></label>
        <div class="vb-actions" style="margin-top:12px">${previewOf ? '<span class="hint" style="margin:0">Preview: the customer presses Accept here.</span>' : ''}<button class="btn pri" type="button" id="ptAccGo" ${previewOf?'disabled':''}></button></div>` : ''}
      ${done.length ? `<h4 class="pf-h4">${open.length ? 'Already accepted' : `All ${done.length} properties accepted`}</h4><div class="pt-acc-done">${done.map(i=>`<div><span>${esc(i.ref)}. ${esc(i.name)}</span><small>Accepted ${fmtD(m.get(i.id).at)}</small></div>`).join('')}</div>` : ''}
    </section>`;
  }
  // the shared quote's expiry (supabase/portfolio-quote-expiry.sql): after it, ask for an updated quote instead of accepting
  const londonToday = () => new Date().toLocaleDateString('en-CA', {timeZone:'Europe/London'});
  const qExpiry = () => { const Q = P.quote||{}; return Q.validUntil || (Q.publishedAt ? new Date(new Date(Q.publishedAt).getTime() + 30*864e5).toLocaleDateString('en-CA', {timeZone:'Europe/London'}) : ''); };
  const qExpired = () => !!qExpiry() && qExpiry() < londonToday();
  const requote = () => (P.requests||[]).find(q=>q.status==='open' && !q.site && (q.services||[]).includes('Updated quote'));
  function expiredHTML(n){
    const rq = requote();
    return `<h3 style="margin-top:0">This quote has expired</h3>
      <p>The prices we shared were valid until <b>${fmtD(qExpiry())}</b>, so the ${n} propert${n===1?'y':'ies'} you haven't accepted yet can't be accepted online any more.</p>
      ${rq ? `<p class="note g" style="margin:10px 0 0">You asked for an updated quote on ${fmtD(rq.at)}. We'll review the prices and share a new quote here – we'll let you know when it's ready.</p>`
        : `<p class="hint">Ask us for an updated quote and we'll refresh the prices. Nothing you've already accepted changes.</p>
      <label class="f" style="margin-top:10px">Anything we should know? (optional)<input id="ptRqNote" maxlength="500" placeholder="e.g. which properties you're interested in, timescales"></label>
      <div class="vb-actions" style="margin-top:12px">${previewOf ? '<span class="hint" style="margin:0">Preview: the customer asks for an updated quote here.</span>' : ''}<button class="btn pri" type="button" id="ptRqGo" ${previewOf?'disabled':''}>Request an updated quote</button></div>`}`;
  }
  function bindRequote(){
    const go = $('ptRqGo'); if(!go) return;
    go.onclick = async ()=>{
      if(previewOf) return;
      go.disabled = true;
      const {data, error} = await sb.rpc('customer_request_requote', {pid:P.id, p_note:($('ptRqNote')||{}).value||''});
      if(error){ go.disabled = false; flash(isNetErr(error) ? 'No connection. Nothing was sent – please try again.' : 'Not sent: ' + error.message); return; }
      flash(data && data.already ? 'You\'ve already asked – we\'ll be in touch with an updated quote.' : 'Thank you – we\'ll be in touch with an updated quote.');
      keepTab = true; open_(P.id);
    };
  }
  function bindAccept(){
    bindRequote();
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
    if(P.quote && !previewOf && !seen[P.id]){ seen[P.id] = 1; sb.rpc('portal_event', {p_kind:'portfolio_quote_view', p_portfolio:P.id}).then(()=>{}, ()=>{}); }
    const Q = P.quote, all = items(), m = acceptedMap(), nAcc = all.filter(i=>m.has(i.id)).length;
    const pfSt = !Q ? null : nAcc && nAcc===all.length ? ['All accepted','done'] : qExpired() ? [nAcc ? `${nAcc} accepted · expired` : 'Expired','bad'] : nAcc ? [`${nAcc} of ${all.length} accepted`,'warn'] : ['Waiting for you','warn'];
    const sum = all.reduce((t,i)=>t+(+i.price||0),0);
    const pfRow = Q ? `<div class="qitem"><div class="m"><b>Portfolio quote${Q.ref?' '+esc(Q.ref):''}</b><small>${all.length} propert${all.length===1?'y':'ies'} · ${gbp(sum)}${Q.visits>1?' per visit':''} before discount${+Q.vatRate?' and VAT':''}</small><small>Shared ${fmtD(Q.publishedAt)}${qExpiry() ? ` · ${qExpired()?'expired':'valid until'} ${fmtD(qExpiry())}` : ''}</small></div><span class="pt-st ${pfSt[1]}">${pfSt[0]}</span><div class="qacts">${P.account_id?`<button class="btn sm" type="button" data-ptletter>Read the letter</button>`:''}</div></div>` : '';
    const siteQs = P.sites.flatMap(s=>(s.quotes||[]).map(x=>({x, s})));
    box.innerHTML = `<section class="card"><h3 style="margin-top:0">Your quotes</h3>
        ${pfRow || siteQs.length ? `<div class="qlist">${pfRow}${siteQs.map(({x, s})=>qLine(Object.assign({}, x, {address:`${rf(s)}. ${s.name||s.address}`}))).join('')}</div>` : '<p class="hint">No quotes yet.</p>'}
        <p class="hint">Quotes for single properties open in a new tab, where you can accept them. The letters that came with each quote are in <a href="#" data-ptcomms>Communications</a>.</p></section>
      ${Q ? acceptHTML() : ''}`;
    if(Q) bindAccept();
    box.querySelectorAll('[data-ptcomms]').forEach(a=> a.onclick = e=>{ e.preventDefault(); tab = 'comms'; render(); window.scrollTo(0,0); });
    box.querySelectorAll('[data-ptletter]').forEach(b=> b.onclick = async ()=>{ tab = 'comms'; commsOpen = 'pf:' + P.id; render(); window.scrollTo(0,0); });
  }

  /* ---------- communications: everything we've emailed them, and quote letters (supabase/job-reports.sql) ---------- */
  let commsOpen = null;
  const CK = {email:'Email', quote:'Quote', invoice:'Invoice'};
  async function renderComms(box, acc){
    box.innerHTML = `<section class="card"><p class="hint">Loading…</p></section>`;
    const {data, error} = await sb.rpc('customer_communications', {acc});
    if(error){ box.innerHTML = `<section class="card"><p class="note b">${isNetErr(error) ? 'No connection. Check your internet and try again.' : 'Could not load: ' + esc(error.message)}</p></section>`; return; }
    const L = data || [];
    // "Read the letter" from the quotes: open the latest letter for this portfolio
    if(commsOpen && commsOpen.startsWith('pf:')){ const x = L.find(c=>c.letter); commsOpen = x ? x.id : null; }
    if(commsOpen){ const c = L.find(x=>x.id===commsOpen); if(c && c.letter) return openLetter(box, acc, c); commsOpen = null; }
    box.innerHTML = `<section class="card"><h3 style="margin-top:0">Communications</h3>
      <p class="hint">Everything we've emailed you, and the letters that came with your quotes, newest first.</p>
      ${L.length ? `<div class="pt-hist pt-comms">${L.map(c=>`<details data-cid="${c.id}"><summary><span><b>${esc(c.subject||'(no subject)')}</b><small>${fmtD(c.at)}${c.to?' · to '+esc(c.to):''}</small></span><span class="pt-st ${c.kind==='quote'?'warn':'todo'}">${CK[c.kind]||'Email'}</span></summary>
          <div class="pt-comm-body">${esc(c.body||'').replace(/\n/g,'<br>')}</div>${c.letter?`<div class="vb-actions" style="margin-top:8px"><button class="btn sm pri" type="button" data-letter="${c.id}">Read the letter</button></div>`:''}</details>`).join('')}</div>`
        : '<p class="hint">Nothing yet.</p>'}</section>`;
    box.querySelectorAll('[data-letter]').forEach(b=> b.onclick = ()=>{ commsOpen = b.dataset.letter; renderComms(box, acc); window.scrollTo(0,0); });
  }
  async function openLetter(box, acc, c){
    box.innerHTML = `<section class="card"><p class="hint">Loading the letter…</p></section>`;
    const {data, error} = await sb.rpc('customer_letter', {acc, p_id:c.id});
    if(error){ box.innerHTML = `<section class="card"><p class="note b">Could not open it: ${esc(error.message)}</p></section>`; commsOpen = null; return; }
    box.innerHTML = `<section class="card pf-noprint"><div class="pf-tools"><a href="#" id="ptLBack" style="flex:1">← All communications</a><span class="hint" style="margin:0">${esc(data.subject||'')} · ${fmtD(data.at)}</span><button class="btn pri" type="button" id="ptPrint">Print / save PDF</button></div></section>
      <div class="pf-qdoc">${data.html||''}</div>`;
    $('ptLBack').onclick = e=>{ e.preventDefault(); commsOpen = null; renderComms(box, acc); };
    $('ptPrint').onclick = ()=>{ document.body.classList.add('pf-printing'); setTimeout(()=>{ window.print(); setTimeout(()=>document.body.classList.remove('pf-printing'), 500); }, 50); };
  }

  function pwBox(){
    if(previewOf || previewAcc) return '';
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
  function preview(id){ previewOf = id; previewAcc = null; A = null; P = null; tab = 'overview'; siteId = null; team = null; editAcc = false; newLogin = null; show('portal'); }
  function previewAccount(id){ previewAcc = id; previewOf = null; A = null; P = null; aTab = 'overview'; aSite = null; aAsk = null; tab = 'overview'; siteId = null; team = null; editAcc = false; newLogin = null; show('portal'); }
  return {onShow, preview, previewAccount, reset:()=>{ team = null; newLogin = null; editAcc = false; list = null; P = null; previewOf = null; siteId = null; tab = 'overview'; filter = null; q = '';
    accList = null; A = null; aTab = 'overview'; aSite = null; previewAcc = null; aAsk = null; }, isPreview:()=>!!(previewOf || previewAcc)};
})();
if(typeof ME!=='undefined' && ME && !document.getElementById('view-portal').hidden) PORTAL.onShow();
