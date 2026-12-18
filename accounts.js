/* =====================================================================
   Purgō Accounts (CRM): one record per customer — household, business or
   commercial customer — holding their details, contacts, properties, quotes,
   invoices (invoices.js) and every communication.
   Quotes join an account automatically when saved (database trigger), so
   nothing about quoting changes for staff.
   Uses from purgo.js: $, esc, gbp, sb, ME, ROLE, show, flash, noLabel, slug, normPc, fmtPc, isNetErr, confirmInline
   ===================================================================== */
const ACCOUNTS = (()=>{
  const KINDS = {res:'Residential', com:'Commercial'};
  const STATUSES = {lead:'Lead', active:'Customer', inactive:'Inactive'};
  const COMMS = {note:'Note', call:'Phone call', sms:'Text message', email:'Email', visit:'Site visit'};
  const COMMS_ALL = Object.assign({quote:'Online quote'}, COMMS);
  const QST = {draft:'Draft', sent:'Sent', accepted:'Accepted', declined:'Declined'};
  const accNo = n => `AC-${n}`;
  const root = () => $('view-accounts');
  const fmtD = v => { if(!v) return ''; const d = new Date(v); return isNaN(d) ? '' : d.toLocaleDateString('en-GB', {day:'numeric', month:'short', year:'numeric'}); };
  const fmtDT = v => { if(!v) return ''; const d = new Date(v); return isNaN(d) ? '' : d.toLocaleString('en-GB', {day:'numeric', month:'short', year:'numeric', hour:'2-digit', minute:'2-digit'}); };
  const digits = s => String(s||'').replace(/[^\d+]/g,'');
  const localDT = d => { const p = n=>String(n).padStart(2,'0'); return `${d.getFullYear()}-${p(d.getMonth()+1)}-${p(d.getDate())}T${p(d.getHours())}:${p(d.getMinutes())}`; };

  let list = [], loaded = false, loading = false, err = '';
  let f = {q:'', kind:'', status:''}, sortKey = 'recent';
  // this account's jobs made from quotes, with whether each has a visit booked or done (for "Job booked" on its quotes)
  const accQuoteJobs = () => { const J = (detail && detail.jobsData) || {jobs:[], visits:[]};
    return (J.jobs||[]).filter(j=>j.quote_id).map(j=>Object.assign({}, j, {booked:(J.visits||[]).some(v=>v.job_id===j.id && (v.status==='booked'||v.status==='done'))})); };
  let pendingMk = null;   // a quote to make into a job once its account has opened (from the Quotes list or the quote screen)
  let cur = null, tab = 'overview', detail = null, composer = null, editContact = null, editAddr = null, pfForm = false, mergeOpen = false, pdOpen = null;
  let newAddrs = [{line:'', pc:''}];

  /* ---------- data ---------- */
  async function loadList(){
    loading = true;
    const {data, error} = await sb.from('accounts')
      .select('id,account_no,name,kind,status,email,phone,billing_line,billing_postcode,tags,updated_at,created_at,portfolios(id),quotes(id,status,total,accepted_sections,accepted_total,created_at,updated_at),addresses(id),account_comms(occurred_at)')
      .order('name').limit(5000);
    loading = false;
    if(error) throw error;
    list = data.map(a=>{
      const qs = a.quotes||[];
      const lastQ = qs.reduce((m,q)=>Math.max(m, +new Date(q.updated_at||q.created_at)||0), 0);
      const lastC = (a.account_comms||[]).reduce((m,c)=>Math.max(m, +new Date(c.occurred_at)||0), 0);
      return Object.assign(a, {
        nQuotes: qs.length, nProps: (a.addresses||[]).length, nPf: (a.portfolios||[]).length,
        won: qs.reduce((s,q)=>s+wonTotal(q),0),
        open: qs.filter(q=>q.status==='sent'||q.status==='draft').reduce((s,q)=>s+(+q.total||0),0),
        lastAt: Math.max(lastQ, lastC, +new Date(a.created_at)||0)
      });
    });
    loaded = true; err = '';
  }
  async function loadDetail(id){
    const [a, c, q, p, m] = await Promise.all([
      sb.from('accounts').select('*').eq('id', id).maybeSingle(),
      sb.from('account_contacts').select('*').eq('account_id', id).order('is_primary', {ascending:false}).order('name'),
      sb.from('quotes').select('id,ref,quote_no,status,customer,address,postcode,total,sub,vat,job_type,options,accepted_sections,accepted_total,accepted_at,accepted_name,lines,state,created_at,updated_at,sent_at,created_by_name,valid_until,requote_at,portfolio_site_id,worksheet' + (ROLE==='admin' ? ',quote_costs(profit,margin)' : '')).eq('account_id', id).order('created_at', {ascending:false}),
      sb.from('addresses').select('id,key,line,postcode,notes,last_quoted,details').eq('account_id', id).order('last_quoted', {ascending:false, nullsFirst:false}),
      sb.from('account_comms').select('*').eq('account_id', id).order('occurred_at', {ascending:false}).limit(500)
    ]);
    for(const r of [a,c,q,p,m]) if(r.error) throw r.error;
    if(!a.data) throw new Error('This account no longer exists.');
    const pf = await sb.from('portfolios').select('id,name,updated_at,account_id,shared:customer_quote->>publishedAt,portfolio_sites(count)').or(`account_id.eq.${id},account_id.is.null`).order('updated_at', {ascending:false});
    if(pf.error) throw pf.error;
    let jobsData = null, invoiceData = null;
    if(typeof JOBS!=='undefined'){ try{ jobsData = await JOBS.loadAccount(id); }catch(e){ jobsData = {jobs:[], visits:[], error:e.message}; } }
    if(typeof INVOICES!=='undefined'){ try{ invoiceData = await INVOICES.loadAccount(id); }catch(e){ invoiceData = {invoices:[], uninvoiced:[], error:e.message}; } }
    detail = {acc:a.data, contacts:c.data, quotes:q.data, props:p.data, comms:m.data, jobsData, invoiceData,
      portfolios:pf.data.filter(x=>x.account_id===id), freePortfolios:pf.data.filter(x=>!x.account_id)};
  }

  /* ---------- list ---------- */
  function filtered(){
    const q = f.q.trim().toLowerCase(), qd = digits(q);
    let out = list.filter(a=>
      (!f.kind || a.kind===f.kind) && (!f.status || a.status===f.status) &&
      (!q || [a.name, a.email, a.billing_line, a.billing_postcode, accNo(a.account_no), (a.tags||[]).join(' ')].join(' ').toLowerCase().includes(q)
          || (qd.length>=4 && digits(a.phone).includes(qd))));
    const by = {recent:(x,y)=>y.lastAt-x.lastAt, name:(x,y)=>x.name.localeCompare(y.name), value:(x,y)=>(y.won+y.open)-(x.won+x.open), no:(x,y)=>y.account_no-x.account_no}[sortKey];
    return out.sort(by);
  }
  function renderList(){
    const rows = filtered();
    const counts = {lead:0, active:0, inactive:0}; list.forEach(a=>counts[a.status]=(counts[a.status]||0)+1);
    root().innerHTML = `
    <div class="viewbar"><div><h2 class="vtitle">Accounts</h2><p class="sub">${loading && !loaded ? 'Loading…' : `${list.length} account${list.length===1?'':'s'} · ${counts.active} customer${counts.active===1?'':'s'} · ${counts.lead} lead${counts.lead===1?'':'s'}`}</p></div>
      <div class="vb-actions"><button class="btn" type="button" id="acRefresh">Refresh</button><button class="btn pri" type="button" id="acNew">New account</button></div></div>
    <section class="card" id="acNewCard" hidden></section>
    <section class="card">
      <div class="fields">
        <label class="f wide">Search<input id="acSearch" type="search" value="${esc(f.q)}" placeholder="Name, phone, email, postcode, account no. or tag"></label>
        <label class="f">Type<select id="acKind"><option value="">All</option>${Object.entries(KINDS).map(([k,v])=>`<option value="${k}" ${f.kind===k?'selected':''}>${v}</option>`).join('')}</select></label>
        <label class="f">Status<select id="acStatus"><option value="">All</option>${Object.entries(STATUSES).map(([k,v])=>`<option value="${k}" ${f.status===k?'selected':''}>${v}</option>`).join('')}</select></label>
        <label class="f">Sort<select id="acSort">${[['recent','Most recent activity'],['name','Name A–Z'],['value','Highest value'],['no','Newest account']].map(([k,v])=>`<option value="${k}" ${sortKey===k?'selected':''}>${v}</option>`).join('')}</select></label>
      </div>
      ${err ? `<p class="note b">${esc(err)} <button class="btn sm" type="button" id="acRetry">Try again</button></p>` : ''}
      <div class="ac-list">${rows.length ? rows.map(a=>`
        <button type="button" class="ac-row" data-acc="${a.id}">
          <span class="ac-n"><b>${esc(a.name)}</b><small>${accNo(a.account_no)} · ${KINDS[a.kind]||''}${a.billing_postcode?' · '+esc(a.billing_postcode):''}</small></span>
          <span class="ac-c"><small>${esc(a.phone||'')}</small><small>${esc(a.email||'')}</small></span>
          <span class="ac-q"><small>${a.nQuotes} quote${a.nQuotes===1?'':'s'}${a.nProps?` · ${a.nProps} ${a.kind==='com'?'site':'address'}${a.nProps===1?'':a.kind==='com'?'s':'es'}`:''}${a.nPf?` · ${a.nPf} portfolio${a.nPf===1?'':'s'}`:''}</small><small>${a.won?`${gbp(a.won)} won`:''}${a.won&&a.open?' · ':''}${a.open?`${gbp(a.open)} open`:''}</small></span>
          <span class="pill ac-st ${a.status}">${STATUSES[a.status]}</span>
        </button>`).join('') : `<p class="hint">${loading ? 'Loading accounts…' : list.length ? 'No accounts match the search or filters.' : 'No accounts yet. Every saved quote opens an account automatically, or press New account.'}</p>`}</div>
    </section>`;
    const re = ()=>{ const el = document.activeElement, id = el && el.id, pos = el && el.selectionStart; renderList(); if(id && $(id)){ $(id).focus(); try{ $(id).setSelectionRange(pos,pos); }catch(e){} } };
    $('acSearch').oninput = e=>{ f.q = e.target.value; re(); };
    $('acKind').onchange = e=>{ f.kind = e.target.value; renderList(); };
    $('acStatus').onchange = e=>{ f.status = e.target.value; renderList(); };
    $('acSort').onchange = e=>{ sortKey = e.target.value; renderList(); };
    $('acRefresh').onclick = ()=> refreshList();
    if($('acRetry')) $('acRetry').onclick = ()=> refreshList();
    $('acNew').onclick = ()=> newForm();
    root().querySelectorAll('[data-acc]').forEach(b=> b.onclick = ()=> open(b.dataset.acc));
  }
  async function refreshList(){
    try{ await loadList(); }catch(e){ err = isNetErr(e) ? 'Could not reach the server. Check your connection.' : 'Could not load accounts: ' + (e.message||e); }
    if(!cur) renderList();
  }

  /* ---------- duplicate warning ---------- */
  // possible existing accounts for these details (server does the fuzzy matching)
  async function candidates(d){
    const {data, error} = await sb.rpc('account_candidates', {p_name:d.name||'', p_email:d.email||'', p_phone:d.phone||'', p_postcode:d.postcode||'', p_line:d.line||''});
    if(error) throw error;
    return data||[];
  }
  function dupHTML(hits, useLabel){
    return `<div class="ac-dup"><p class="note w"><b>This customer may already have an account.</b> Check before making a new one.</p>
      ${hits.map(h=>`<div class="qitem"><div class="m"><b>${esc(h.name)} <span class="ref-inline">${accNo(h.account_no)}</span></b><small>${KINDS[h.kind]||''}${h.place?' · '+esc(h.place):''}${h.phone?' · '+esc(h.phone):''}${h.email?' · '+esc(h.email):''}</small><small class="ac-why">${esc(h.reason)}</small></div><div></div>
        <div class="qacts"><button class="btn sm pri" type="button" data-dupuse="${h.id}">${useLabel}</button></div></div>`).join('')}
    </div>`;
  }
  // used by the quote builder before saving a quote with no account: resolves to an account {id,name,account_no},
  // 'new' (they chose a new account despite matches), 'none' (no matches: let the database open one), or null (cancelled)
  function pickForQuote(d){
    return new Promise(async resolve=>{
      let hits = [];
      try{ hits = await candidates(d); }catch(e){ return resolve('none'); }   // can't check (offline/error): save as normal
      if(!hits.length) return resolve('none');
      const dlg = document.createElement('dialog'); dlg.className = 'ac-dlg';
      dlg.innerHTML = `<h2>Existing customer?</h2>${dupHTML(hits, 'Use this account')}
        <div class="vb-actions" style="margin-top:14px"><button class="btn" type="button" data-dupx>Cancel</button><button class="btn" type="button" data-dupnew>New account for ${esc(d.name||'this customer')}</button></div>`;
      document.body.appendChild(dlg);
      const done = v=>{ dlg.close(); dlg.remove(); resolve(v); };
      dlg.querySelectorAll('[data-dupuse]').forEach(b=> b.onclick = ()=> done(hits.find(h=>h.id===b.dataset.dupuse)));
      dlg.querySelector('[data-dupnew]').onclick = ()=> done('new');
      dlg.querySelector('[data-dupx]').onclick = ()=> done(null);
      dlg.addEventListener('cancel', e=>{ e.preventDefault(); done(null); });
      dlg.showModal();
    });
  }

  // how automatic reminders (appointments, payments) reach the customer
  const REMIND = {email:'Email', sms:'Text message', both:'Email and text', none:'No reminders'};
  const remindOf = a => a.remind_by || (a.no_reminders ? 'none' : 'email');
  /* ---------- new account ---------- */
  let naKind = 'res';
  function newForm(){
    const c = $('acNewCard'); c.hidden = false;
    const keep = {}; c.querySelectorAll('input,select').forEach(i=>keep[i.id]=i.value);
    c.innerHTML = `<div class="svc-head"><h2>New account</h2><div class="seg" id="naKind">${Object.entries(KINDS).map(([k,v])=>`<button type="button" data-v="${k}" class="${naKind===k?'on':''}">${v}</button>`).join('')}</div></div>
      <div class="fields" style="margin-top:12px">
        <label class="f">${naKind==='com'?'Business name':'Name'}<input id="naName" placeholder="${naKind==='com'?'e.g. Pure Block Management':'Customer name'}"></label>
        <label class="f">Phone<input id="naPhone" inputmode="tel"></label>
        <label class="f">Email<input id="naEmail" type="email" autocapitalize="off" spellcheck="false"></label>
        <label class="f">How they found us<input id="naSource" placeholder="Google, Facebook, referral…"></label>
        <label class="f">Reminders by<select id="naRemind">${Object.entries(REMIND).map(([k,v])=>`<option value="${k}" ${k==='email'?'selected':''}>${v}</option>`).join('')}</select></label>
      </div>
      <h3>${naKind==='com'?'Business address':'Addresses'}</h3>
      <div id="naAddrs">${(naKind==='com' ? newAddrs.slice(0,1) : newAddrs).map((a,i)=>`<div class="fields ac-arow">
        <label class="f">${naKind==='com'?'Address':i===0?'Main address':'Address '+(i+1)}<input data-na="line" data-i="${i}" value="${esc(a.line)}"></label>
        <label class="f">Postcode<input data-na="pc" data-i="${i}" value="${esc(a.pc)}"></label>
        ${i>0 ? `<div class="f ac-arm"><button class="btn sm del" type="button" data-narm="${i}">Remove</button></div>` : ''}
      </div>`).join('')}</div>
      ${naKind==='res' ? `<button class="btn sm" type="button" id="naAddA" style="margin-top:8px">+ Add another address</button>` : `<p class="hint">Add portfolios and extra sites from the account page once it's created.</p>`}
      <div id="naDup"></div>
      <div class="vb-actions" style="margin-top:12px"><button class="btn" type="button" id="naCancel">Cancel</button><button class="btn pri" type="button" id="naSave">Create account</button></div>`;
    Object.entries(keep).forEach(([id,v])=>{ if(id && $(id)) $(id).value = v; });
    $('naName').focus();
    c.querySelectorAll('#naKind button').forEach(b=> b.onclick = ()=>{ naKind = b.dataset.v; newForm(); });
    c.querySelectorAll('[data-na]').forEach(el=> el.oninput = ()=>{ newAddrs[+el.dataset.i][el.dataset.na] = el.value; $('naDup').innerHTML = ''; });
    ['naName','naPhone','naEmail'].forEach(id=> $(id).addEventListener('input', ()=>{ $('naDup').innerHTML = ''; $('naSave').textContent = 'Create account'; }));
    c.querySelectorAll('[data-narm]').forEach(b=> b.onclick = ()=>{ newAddrs.splice(+b.dataset.narm,1); newForm(); });
    if($('naAddA')) $('naAddA').onclick = ()=>{ newAddrs.push({line:'', pc:''}); newForm(); c.querySelector(`[data-na="line"][data-i="${newAddrs.length-1}"]`).focus(); };
    $('naCancel').onclick = ()=>{ c.hidden = true; c.innerHTML = ''; newAddrs = [{line:'', pc:''}]; };
    $('naSave').onclick = async ()=>{
      const name = $('naName').value.trim(); if(!name){ flash('Give the account a name'); return; }
      const email = $('naEmail').value.trim().toLowerCase(), phone = $('naPhone').value.trim();
      const addrs = (naKind==='com' ? newAddrs.slice(0,1) : newAddrs).map(a=>({line:a.line.trim(), pc:fmtPc(a.pc)})).filter(a=>a.line||a.pc);
      const first = addrs[0] || {line:'', pc:''};
      const btn = $('naSave');
      // warn about possible duplicates first; pressing again creates anyway
      if(btn.dataset.checked!=='1'){
        btn.disabled = true;
        let hits = [];
        try{ for(const a of addrs.length ? addrs : [first]){ (await candidates({name, email, phone, postcode:a.pc, line:a.line})).forEach(h=>{ if(!hits.some(x=>x.id===h.id)) hits.push(h); }); } }
        catch(e){ btn.disabled = false; flash('Could not check for existing accounts: ' + (isNetErr(e)?'no connection':e.message)); return; }
        btn.disabled = false;
        if(hits.length){
          $('naDup').innerHTML = dupHTML(hits, 'Open this account');
          $('naDup').querySelectorAll('[data-dupuse]').forEach(b=> b.onclick = ()=>{ c.hidden = true; newAddrs = [{line:'', pc:''}]; open(b.dataset.dupuse); });
          btn.dataset.checked = '1'; btn.textContent = 'Create new account anyway';
          return;
        }
      }
      btn.disabled = true;
      const rec = {name, kind:naKind, phone:phone||null, email:email||null, billing_line:first.line||null, billing_postcode:first.pc||null, source:$('naSource').value.trim()||null, remind_by:$('naRemind').value, no_reminders:$('naRemind').value==='none', created_by_name:ME.name};
      const {data, error} = await sb.from('accounts').insert(rec).select('id').single();
      if(error){ btn.disabled = false; flash('Not saved: ' + (isNetErr(error)?'no connection':error.message)); return; }
      for(const a of addrs) await sb.from('addresses').upsert({key:slug(normPc(a.pc)+'-'+a.line), line:a.line, postcode:a.pc, customer:name, phone, email, account_id:data.id}, {onConflict:'key'});
      newAddrs = [{line:'', pc:''}];
      flash(`Created ${name}`); loaded = false; open(data.id);
    };
  }

  /* ---------- account page ---------- */
  async function open(id){
    if(typeof JOBS!=='undefined') JOBS.resetAccount();
    cur = id; tab = tabFromSession(id); composer = null; editContact = null; editAddr = null; pfForm = false; mergeOpen = false;
    try{ sessionStorage.setItem('acCur', id); }catch(e){}
    if($('view-accounts').hidden) show('accounts');
    root().innerHTML = `<section class="card"><p class="hint">Loading account…</p></section>`;
    try{ await loadDetail(id); }
    catch(e){ root().innerHTML = `<section class="card"><p class="note b">${esc(isNetErr(e)?'Could not reach the server. Check your connection.':e.message||e)}</p><button class="btn" type="button" id="acBack">Back to accounts</button></section>`; $('acBack').onclick = back; return; }
    renderDetail(); window.scrollTo(0,0);
    if(typeof logView==='function' && detail && detail.acc) logView('account', `${detail.acc.name||''} (AC-${detail.acc.account_no||''})`, id);
  }
  function tabFromSession(id){ try{ const t = JSON.parse(sessionStorage.getItem('acTab')||'{}'); return t.id===id ? t.tab : 'overview'; }catch(e){ return 'overview'; } }
  function setTab(t){ tab = t; try{ sessionStorage.setItem('acTab', JSON.stringify({id:cur, tab:t})); }catch(e){} renderDetail(); }
  function back(){ cur = null; detail = null; try{ sessionStorage.removeItem('acCur'); }catch(e){} if(!loaded) return onShow(); renderList(); refreshList().then(()=>{ if(!cur) renderList(); }); window.scrollTo(0,0); }

  function stats(){
    const qs = detail.quotes;
    const won = qs.filter(q=>q.status==='accepted'), open = qs.filter(q=>q.status==='sent');
    const lastC = detail.comms[0];
    return `<div class="ac-stats">
      <div class="stat"><span>Quotes</span><b>${qs.length}</b></div>
      <div class="stat"><span>Won</span><b>${gbp(won.reduce((s,q)=>s+wonTotal(q),0))}</b></div>
      <div class="stat"><span>Awaiting reply</span><b>${gbp(open.reduce((s,q)=>s+(+q.total||0),0))}</b></div>
      <div class="stat"><span>Last contact</span><b>${lastC ? fmtD(lastC.occurred_at) : '—'}</b></div>
    </div>`;
  }
  function renderDetail(){
    const a = detail.acc;
    const nJobs = detail.jobsData ? detail.jobsData.jobs.filter(j=>j.status!=='ended').length : 0;
    const tabs = [['overview','Overview'], ...(typeof JOBS!=='undefined' ? [['jobs',`Jobs (${nJobs})`]] : []), ['quotes',`Quotes (${detail.quotes.length})`],['invoices', detail.invoiceData ? `Invoices (${detail.invoiceData.invoices.filter(i=>i.status!=='void').length})` : 'Invoices'],['comms',`Communication (${detail.comms.length})`], ...(a.kind==='com' ? [['portal','Customer portal']] : [])];
    const tel = a.phone ? `<a class="btn" href="tel:${esc(digits(a.phone))}" data-log-call>Call</a>` : '';
    const mail = (a.email || detail.contacts.some(c=>c.email) || typeof MAIL!=='undefined') ? `<button class="btn" type="button" id="acEmail">Email</button>` : '';
    root().innerHTML = `
    <div class="viewbar"><div>
        <button class="linkbtn" type="button" id="acBack">← All accounts</button>
        <h2 class="vtitle">${esc(a.name)} <span class="ref-inline">${accNo(a.account_no)}</span></h2>
        <p class="sub">${KINDS[a.kind]} · <span class="pill ac-st ${a.status}">${STATUSES[a.status]}</span>${a.billing_line||a.billing_postcode ? ' · '+esc([a.billing_line,a.billing_postcode].filter(Boolean).join(', ')) : ''}</p>
      </div>
      <div class="vb-actions">${tel}${mail}<button class="btn" type="button" id="acLog">Log contact</button><button class="btn pri" type="button" id="acQuote">New quote</button></div></div>
    ${stats()}
    <div class="pf-rtabs ac-tabs">${tabs.map(([k,v])=>`<button type="button" data-actab="${k}" class="${tab===k?'on':''}">${v}</button>`).join('')}</div>
    <div class="ac-body">${({overview:tabOverview, jobs:()=>JOBS.accountHTML(detail), quotes:tabQuotes, invoices:tabInvoices, comms:tabComms, portal:tabPortal}[tab]||tabOverview)()}</div>`;
    $('acBack').onclick = back;
    root().querySelectorAll('[data-actab]').forEach(b=> b.onclick = ()=> setTab(b.dataset.actab));
    $('acQuote').onclick = ()=> newQuote(null);
    $('acLog').onclick = ()=>{ composer = {kind:'note'}; setTab('comms'); };
    if($('acEmail') && typeof MAIL!=='undefined'){ $('acEmail').onclick = ()=> MAIL.composeAccount(detail); }
    else if($('acEmail')) $('acEmail').onclick = ()=>{
      location.href = `mailto:${encodeURIComponent(a.email)}?subject=${encodeURIComponent('Purgō')}`;
      composer = {kind:'email', direction:'out', to:a.email}; setTab('comms'); flash('Your email app is opening. Log what you sent below.');
    };
    const call = root().querySelector('[data-log-call]'); if(call) call.addEventListener('click', ()=> setTimeout(()=>{ composer = {kind:'call', direction:'out'}; setTab('comms'); }, 300));
    wire();
    if(tab==='jobs' && typeof JOBS!=='undefined') JOBS.wireAccount(detail, reload);
    if(tab==='invoices' && typeof INVOICES!=='undefined') INVOICES.wireAccount(detail, reload);
    if(tab==='portal') wirePortal();
  }

  /* ---------- Customer portal: logins, requests and activity for this account ---------- */
  let portalNote = null;   // {acc, html}: the result of the last invite / password link
  async function portalFn(body){
    const {data, error} = await sb.functions.invoke('customer-accounts', {body:Object.assign({accountId:detail.acc.id}, body)});
    if(error){ let m = error.message; try{ const j = await error.context.json(); if(j && j.error) m = j.error; }catch(e){} throw new Error(m); }
    if(data && data.error) throw new Error(data.error);
    return data;
  }
  function tabPortal(){
    const a = detail.acc, admin = ROLE==='admin';
    return `<div class="ac-grid">
      <section class="card"><h2>Logins</h2>
        <p class="hint">People at ${esc(a.name)} who can sign in to the customer portal. They see everything on this account: sites, regular work, visits booked and done, quotes, invoices${detail.portfolios.length?' and the portfolio':''}. They can update their details, ask for quotes and add colleagues themselves.</p>
        <div id="ppList"><p class="hint">Loading…</p></div>
        ${admin ? `<h3>Invite someone</h3>
        <div class="fields"><label class="f">Name<input id="ppName" placeholder="e.g. Sarah Jones" maxlength="80"></label><label class="f">Email<input id="ppEmail" type="email" autocapitalize="off" spellcheck="false" maxlength="200"></label></div>
        <div class="pf-tools" style="margin-top:10px"><span class="hint" style="flex:1;margin:0">They're emailed straight away: a welcome to the portal, what they can do in it and who we are, with a link to choose their own password (it works for 7 days). The wording is in Admin → Reminders.</span><button class="btn pri" type="button" id="ppAdd">Invite</button></div>
        <div id="ppNote">${portalNote && portalNote.acc===a.id ? portalNote.html : ''}</div>` : `<p class="note w">Only an admin can invite or remove customer logins.</p>`}
        <div class="pf-tools" style="margin-top:14px"><span style="flex:1"></span><button class="btn" type="button" id="ppPreview">Preview as the customer</button></div>
      </section>
      <div class="col">
        <section class="card"><h2>Requests from the portal</h2><div id="ppReq"><p class="hint">Loading…</p></div></section>
        <section class="card"><h2>Activity</h2><div id="ppAct"><p class="hint">Loading…</p></div></section>
      </div></div>`;
  }
  function portalLinkNote(who, link, kind){
    return `<div class="pf-login"><b>The email didn't send (check Admin → Email)</b><p class="hint" style="margin:4px 0 8px">Send ${who} this link privately so they can ${kind==='welcome'?'choose their password':'set a new password'}. It works once, for 7 days.</p><pre>${esc(link)}</pre>
      <div class="pf-tools" style="margin-top:8px"><span style="flex:1"></span><button class="btn pri" type="button" data-copylink="${esc(link)}">Copy link</button></div></div>`;
  }
  function showPortalNote(html){
    portalNote = {acc:detail.acc.id, html}; const el = $('ppNote'); if(!el) return; el.innerHTML = html;
    el.querySelectorAll('[data-copylink]').forEach(b=> b.onclick = async ()=>{ try{ await navigator.clipboard.writeText(b.dataset.copylink); flash('Copied'); }catch(e){ flash('Copy was blocked by the browser'); } });
  }
  async function wirePortal(){
    const a = detail.acc, admin = ROLE==='admin';
    $('ppPreview').onclick = ()=>{ if(typeof PORTAL!=='undefined') PORTAL.previewAccount(a.id); };
    if(portalNote && portalNote.acc===a.id) showPortalNote(portalNote.html);
    const add = $('ppAdd'); if(add) add.onclick = async ()=>{
      const name = $('ppName').value.trim(), email = $('ppEmail').value.trim();
      if(!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)){ flash('Enter their email address'); return; }
      add.disabled = true; add.textContent = 'Sending…';
      try{
        const r = await portalFn({action:'create', email, name}), who = esc(name || email);
        showPortalNote(r.emailed
          ? `<p class="note g">${r.existing ? `${who} already had a customer login, so they can now see this account too. We've emailed them to let them know.` : `Invitation emailed to ${esc(email.toLowerCase())}. They'll choose their own password from the link in the email.`}</p>`
          : r.link ? portalLinkNote(who, r.link, 'welcome') : `<p class="note w">${who} already had a customer login and can now see this account, but the email didn't send (Admin → Email). Let them know yourself.</p>`);
        flash(r.emailed ? 'Invitation sent' : 'Login made – email not sent');
        $('ppName').value = ''; $('ppEmail').value = ''; loadLogins();
      }catch(e){ flash(e.message); showPortalNote(`<p class="note b">${esc(e.message)}</p>`); }
      add.disabled = false; add.textContent = 'Invite';
    };
    loadLogins(); loadPortalRequests(); loadPortalActivity();
    async function loadLogins(){
      const el = $('ppList'); if(!el) return;
      try{
        const r = await portalFn({action:'list'}), cs = r.customers || [];
        if(!$('ppList')) return;
        el.innerHTML = cs.length ? `<div class="qlist">${cs.map(c=>`<div class="qitem"><div class="m"><b>${esc(c.name||c.email)}</b><small>${esc(c.email)}${c.active?'':' · switched off'}</small><small>${c.lastSignIn?'Last signed in '+fmtD(c.lastSignIn):'Not signed in yet'} · added ${fmtD(c.added)}${c.addedBy?' by '+esc(c.addedBy):''}</small></div><span></span>
          ${admin?`<div class="qacts"><button class="btn sm" type="button" data-ppreset="${c.userId}" title="Emails them a link to set a new password">Email password link</button><button class="btn sm del" type="button" data-pprm="${c.userId}">Remove</button></div>`:''}</div>`).join('')}</div>` : '<p class="hint">No logins yet.</p>';
        el.querySelectorAll('[data-ppreset]').forEach(b=> b.onclick = async ()=>{
          const c = cs.find(x=>x.userId===b.dataset.ppreset);
          if(!confirmInline('ppr'+c.userId, `Press again to email ${c.name||c.email} a link to set a new password. Their current password keeps working until they do.`)) return;
          try{ const r = await portalFn({action:'reset', userId:c.userId});
            showPortalNote(r.emailed ? `<p class="note g">Password link emailed to ${esc(c.email)}.</p>` : portalLinkNote(esc(c.name||c.email), r.link, 'reset'));
            flash(r.emailed ? 'Password link sent' : 'Email not sent'); }catch(e){ flash(e.message); }
        });
        el.querySelectorAll('[data-pprm]').forEach(b=> b.onclick = async ()=>{
          const c = cs.find(x=>x.userId===b.dataset.pprm);
          if(!confirmInline('ppm'+c.userId, `Press Remove again to stop ${c.name||c.email} signing in to this account.`)) return;
          try{ const r = await portalFn({action:'remove', userId:c.userId}); flash(r.switchedOff ? 'Removed – their login is switched off' : 'Removed from this account'); loadLogins(); }catch(e){ flash(e.message); }
        });
      }catch(e){ if($('ppList')) $('ppList').innerHTML = `<p class="note b">Could not load logins: ${esc(e.message)}</p>`; }
    }
    async function loadPortalRequests(){
      const {data, error} = await sb.from('portfolio_requests').select('*').eq('account_id', a.id).is('portfolio_id', null).order('created_at', {ascending:false}).limit(50);
      const el = $('ppReq'); if(!el) return;
      if(error){ el.innerHTML = `<p class="note b">${esc(error.message)}</p>`; return; }
      const RS = {open:['Waiting for a price','sent'], quoted:['Quoted','accepted'], closed:['Closed','draft']};
      el.innerHTML = (data||[]).length ? `<div class="qlist">${data.map(q=>`<div class="qitem"><div class="m"><b>${esc((q.services||[]).join(', '))}</b><small>${esc(q.address||'')}</small><small>${esc(q.requested_by_name||'')} · ${fmtD(q.created_at)}${q.timing?' · '+esc(q.timing):''}</small>${q.details?`<small>${esc(q.details)}</small>`:''}</div>
        <span class="pill ${(RS[q.status]||RS.open)[1]}">${(RS[q.status]||RS.open)[0]}</span>
        <div class="qacts">${q.status==='open'?`<button class="btn sm" type="button" data-rqst="quoted" data-rq="${q.id}">Mark quoted</button><button class="btn sm" type="button" data-rqst="closed" data-rq="${q.id}">Close</button>`:`<button class="btn sm" type="button" data-rqst="open" data-rq="${q.id}">Reopen</button>`}</div></div>`).join('')}</div>`
        : '<p class="hint" style="margin:0">None yet. When they ask for a quote from their login, it shows here (and in the bell).</p>';
      el.querySelectorAll('[data-rqst]').forEach(b=> b.onclick = async ()=>{
        const st = b.dataset.rqst, upd = {status:st, closed_by_name: st==='open' ? null : ME.name, closed_at: st==='open' ? null : new Date().toISOString()};
        const {error} = await sb.from('portfolio_requests').update(upd).eq('id', b.dataset.rq);
        if(error){ flash('Not saved: ' + error.message); return; } loadPortalRequests();
      });
    }
    async function loadPortalActivity(){
      const {data, error} = await sb.rpc('account_portal_activity', {acc:a.id});
      const el = $('ppAct'); if(!el) return;
      if(error){ el.innerHTML = `<p class="note b">${esc(error.message)}</p>`; return; }
      const at = v => { const d = new Date(v); return `${fmtD(v)} ${d.toLocaleTimeString('en-GB',{hour:'2-digit',minute:'2-digit'})}`; };
      const what = {portal_open:'Signed in to the portal', portfolio_quote_view:'Looked at the portfolio quote', quote_view:'Opened a quote link'};
      el.innerHTML = (data||[]).length ? `<div class="qlist">${data.slice(0,25).map(r=>`<div class="qitem"><div class="m"><b>${esc(what[r.kind]||r.kind)}</b><small>${esc(r.who||'')} · ${at(r.created_at)}</small></div></div>`).join('')}</div>`
        : '<p class="hint" style="margin:0">Nothing yet.</p>';
    }
  }

  /* ---------- Overview: details, contacts, properties ---------- */
  function tabOverview(){
    const a = detail.acc, admin = ROLE==='admin';
    return `<div class="ac-grid">
      <section class="card">
        <h2>Details</h2>
        <div class="fields" style="margin-top:12px" id="acForm">
          <label class="f wide">Name<input data-af="name" value="${esc(a.name)}"></label>
          <label class="f">Type<select data-af="kind">${Object.entries(KINDS).map(([k,v])=>`<option value="${k}" ${a.kind===k?'selected':''}>${v}</option>`).join('')}</select></label>
          <label class="f">Status<select data-af="status">${Object.entries(STATUSES).map(([k,v])=>`<option value="${k}" ${a.status===k?'selected':''}>${v}</option>`).join('')}</select></label>
          <label class="f">Phone<input data-af="phone" inputmode="tel" value="${esc(a.phone||'')}"></label>
          <label class="f">Email<input data-af="email" type="email" autocapitalize="off" spellcheck="false" value="${esc(a.email||'')}"></label>
          <label class="f">Billing address<input data-af="billing_line" value="${esc(a.billing_line||'')}"></label>
          <label class="f">Postcode<input data-af="billing_postcode" value="${esc(a.billing_postcode||'')}"></label>
          <label class="f">How they found us<input data-af="source" value="${esc(a.source||'')}"></label>
          <label class="f wide">Tags<input data-af="tags" value="${esc((a.tags||[]).join(', '))}" placeholder="e.g. window round, monthly, VIP"></label>
          <label class="f">Reminders by<select data-af="remind_by">${Object.entries(REMIND).map(([k,v])=>`<option value="${k}" ${remindOf(a)===k?'selected':''}>${v}</option>`).join('')}</select></label>
          <label class="f wide">Notes<textarea data-af="notes" rows="3" placeholder="Gate code, parking, preferences…">${esc(a.notes||'')}</textarea></label>
          <h3 class="wide" style="margin:8px 0 0">Finance</h3>
          <div class="f wide ac-fin"><span>Payment terms</span>
            <p class="hint" data-fin="res" style="margin:2px 0" ${a.kind==='com'?'hidden':''}><b>Payment due on completion</b> – residential invoices are due when the work is done.</p>
            <span class="inrow" data-fin="com" ${a.kind==='com'?'':'hidden'}><input data-af="payment_terms_days" type="number" min="0" max="120" inputmode="numeric" placeholder="14" value="${a.payment_terms_days ?? ''}" style="max-width:110px"><span class="hint" style="margin:0">days net from the invoice date (blank = 14)</span></span></div>
          <label class="f" data-fin="com" ${a.kind==='com'?'':'hidden'}>Accounts email<input data-af="accounts_email" type="email" autocapitalize="off" spellcheck="false" placeholder="Invoices go here (blank = the main email)" value="${esc(a.accounts_email||'')}"></label>
          <label class="f" data-fin="com" ${a.kind==='com'?'':'hidden'}>Purchase order / reference<input data-af="po_note" value="${esc(a.po_note||'')}"></label>
          ${(detail.portfolios||[]).length ? `<p class="hint wide" style="margin:4px 0 0">Linked to ${detail.portfolios.length===1?'the portfolio <b>'+esc(detail.portfolios[0].name)+'</b>':detail.portfolios.length+' portfolios'}: the name, email, phone, billing address, primary contact, accounts email and PO here are the same as the portfolio's business details. A change here, on the portfolio or by the customer in their login updates all of them.</p>` : ''}
        </div>
        <div class="vb-actions" style="margin-top:12px"><span class="hint" id="acSaved"></span><button class="btn pri" type="button" id="acSave" disabled>Save changes</button></div>
        ${admin ? `<details class="ac-admin"><summary>Merge or delete</summary>
          <p class="hint">If the same customer has ended up with two accounts, merge this one into the other: its quotes, properties, contacts and communication all move across and this account is removed.</p>
          <div class="fields one"><label class="f">Merge into<input id="acMergeQ" placeholder="Search accounts"><div class="sugg" id="acMergeSugg" hidden></div></label></div>
          <p style="margin-top:10px"><button class="btn sm del" type="button" id="acDel">Delete account</button> <small class="hint">Quotes are kept, just unlinked.</small></p>
        </details>` : ''}
      </section>
      <div class="col">
        <section class="card">
          <div class="svc-head"><h2>Contacts</h2><button class="btn sm" type="button" id="acAddC">+ Add contact</button></div>
          <div class="qlist" style="margin-top:8px">${detail.contacts.length || editContact ? '' : '<p class="hint">Add people at this account: a partner, a tenant, a property manager or accounts team.</p>'}
          ${detail.contacts.map(c=> editContact===c.id ? contactForm(c) : `<div class="qitem ac-ci"><div class="m"><b>${esc(c.name)}${c.is_primary?' <span class="pill sent">Main</span>':''}</b><small>${esc([c.role, c.phone, c.email].filter(Boolean).join(' · '))}</small>${c.notes?`<small>${esc(c.notes)}</small>`:''}</div>
            <div class="qacts">${c.phone?`<a class="btn sm" href="tel:${esc(digits(c.phone))}">Call</a>`:''}${c.email?`<button class="btn sm" type="button" data-cmail="${esc(c.email)}">Email</button>`:''}<button class="btn sm" type="button" data-cedit="${c.id}">Edit</button></div></div>`).join('')}
          ${editContact==='new' ? contactForm({}) : ''}</div>
        </section>
        ${a.kind==='com' ? portfolioCard() : ''}
        <section class="card">
          <div class="svc-head"><h2>${a.kind==='com'?'Sites':'Addresses'}</h2><button class="btn sm" type="button" id="acAddP">+ Add ${a.kind==='com'?'site':'address'}</button></div>
          <div class="qlist" style="margin-top:8px">
          ${detail.props.map(p=> editAddr===p.id ? addrForm(p) : `<div class="qitem"><div class="m"><b>${esc(p.line||'(no address)')}</b><small>${esc(p.postcode||'')}${p.last_quoted?' · last quoted '+fmtD(p.last_quoted):''}</small>${p.notes?`<small>${esc(p.notes)}</small>`:''}${PD.summary(p.details) ? `<small>${esc(PD.summary(p.details))}</small>` : ''}</div><div></div>
            <div class="qacts"><button class="btn sm" type="button" data-aedit="${p.id}">Edit</button><button class="btn sm ${pdOpen===p.id?'pri':''}" type="button" data-adet="${p.id}">Details</button><button class="btn sm pri" type="button" data-pquote="${p.id}">Quote</button></div></div>
            ${pdOpen===p.id ? `<div class="ac-pd" id="acPd"><p class="hint" style="margin:0">What's at this ${a.kind==='com'?'site':'address'}, so future quotes start filled in. Saves as you type.</p><div id="acPdEd"></div></div>` : ''}`).join('')}
          ${!detail.props.length && editAddr!=='new' ? `<p class="hint">${a.kind==='com'?'Sites':'Addresses'} appear here when you quote for this customer, or add one. A customer can have as many as you need — e.g. their home and a rental property.</p>` : ''}
          ${editAddr==='new' ? addrForm({}) : ''}
          </div>
        </section>
      </div>
    </div>`;
  }
  function addrForm(p){
    return `<div class="fields ac-cform" style="padding:10px 0;border-bottom:1px solid var(--line)">
      <label class="f">Address<input id="apLine" value="${esc(p.line||'')}"></label><label class="f">Postcode<input id="apPc" value="${esc(p.postcode||'')}"></label>
      <label class="f wide">Access notes<input id="apNotes" value="${esc(p.notes||'')}" placeholder="Gate code, parking, dog…"></label>
      <div class="vb-actions wide">${p.id ? `<button class="btn sm del" type="button" id="apDel">Remove from account</button>` : ''}<button class="btn sm" type="button" id="apCancel">Cancel</button><button class="btn sm pri" type="button" id="apSave">Save ${detail.acc.kind==='com'?'site':'address'}</button></div>
    </div>`;
  }
  function portfolioCard(){
    const pfs = detail.portfolios;
    return `<section class="card">
      <div class="svc-head"><h2>Portfolios</h2>${pfForm ? '' : `<button class="btn sm" type="button" id="acAddPf">+ Add portfolio</button>`}</div>
      <p class="hint" style="margin-top:6px">A directory of the properties this customer manages, all in one place, e.g. a block manager's buildings.</p>
      <div class="qlist">${pfs.map(p=>`<div class="qitem"><div class="m"><b>${esc(p.name)}</b><small>${(p.portfolio_sites&&p.portfolio_sites[0]&&p.portfolio_sites[0].count)||0} properties · updated ${fmtD(p.updated_at)}</small></div><span class="hint" style="margin:0;font-size:.8rem">${p.shared ? 'Quote shared ' + fmtD(p.shared) : 'Quote not shared'}</span><div class="qacts"><button class="btn sm" type="button" data-pfopen="${p.id}">Open</button></div></div>`).join('')}
      ${!pfs.length && !pfForm ? '<p class="hint">No portfolios yet.</p>' : ''}</div>
      ${pfForm ? `<div class="fields ac-cform" style="padding-top:10px">
        <label class="f wide">New portfolio name<input id="pfnName" placeholder="e.g. ${esc(detail.acc.name)}"></label>
        ${detail.freePortfolios.length ? `<label class="f wide">…or link an existing portfolio<select id="pfnLink"><option value="">—</option>${detail.freePortfolios.map(p=>`<option value="${p.id}">${esc(p.name)}</option>`).join('')}</select></label>` : ''}
        <div class="vb-actions wide"><button class="btn sm" type="button" id="pfnCancel">Cancel</button><button class="btn sm pri" type="button" id="pfnSave">Add portfolio</button></div>
      </div>` : ''}
    </section>`;
  }
  function contactForm(c){
    return `<div class="fields ac-cform" style="padding:10px 0;border-bottom:1px solid var(--line)">
      <label class="f">Name<input id="ccName" value="${esc(c.name||'')}"></label>
      <label class="f">Role<input id="ccRole" value="${esc(c.role||'')}" placeholder="e.g. Tenant, Accounts"></label>
      <label class="f">Phone<input id="ccPhone" inputmode="tel" value="${esc(c.phone||'')}"></label>
      <label class="f">Email<input id="ccEmail" type="email" autocapitalize="off" spellcheck="false" value="${esc(c.email||'')}"></label>
      <label class="f wide">Notes<input id="ccNotes" value="${esc(c.notes||'')}"></label>
      <label class="ck wide"><input type="checkbox" id="ccPrim" ${c.is_primary?'checked':''}> Main contact</label>
      <div class="vb-actions wide">${c.id ? `<button class="btn sm del" type="button" id="ccDel">Remove</button>` : ''}<button class="btn sm" type="button" id="ccCancel">Cancel</button><button class="btn sm pri" type="button" id="ccSave">Save contact</button></div>
    </div>`;
  }

  /* ---------- Quotes ---------- */
  function tabQuotes(){
    const admin = ROLE==='admin';
    return `<section class="card"><div class="svc-head"><h2>Quotes</h2><button class="btn sm pri" type="button" data-pquote="">New quote</button></div>
      <div class="qlist" style="margin-top:8px">${detail.quotes.map(q=>{
        const qc = Array.isArray(q.quote_costs) ? q.quote_costs[0] : q.quote_costs;
        const part = q.status==='accepted' && acceptedNames(q), multi = optionsOf(q).sections.length>1;
        return `<div class="qitem"><div class="m"><b>${q.quote_no ? noLabel(q.quote_no) : esc(q.ref)}</b><small>${esc(q.address||'')}${q.postcode?' · '+esc(q.postcode):''}</small><small>${fmtD(q.created_at)} · ${esc(q.created_by_name||'')}${q.sent_at?' · sent '+fmtD(q.sent_at):''}</small>${part ? `<small class="fu-next ok">Accepted only: ${esc(part.join(', '))} · ${gbp(q.accepted_total)}</small>` : ''}${typeof quoteExpLine==='function' ? quoteExpLine(q) : ''}</div>
          <span class="pill ${q.status}">${part?'Part accepted':typeof quoteExpired==='function' && quoteExpired(q) ? (q.requote_at ? 'Update asked' : 'Expired') : QST[q.status]||q.status}</span>
          <div class="v">${gbp(q.total||0)}${admin && qc ? `<small style="display:block;color:var(--muted);font-size:.72rem">${gbp(qc.profit)} · ${qc.margin}%</small>` : ''}</div>
          <div class="qacts">${(q.status==='sent'||q.status==='accepted') && multi ? `<button class="btn sm" type="button" data-acwork="${q.id}">${q.status==='accepted'?'Accepted work':'Part accept'}</button>` : ''}${(q.status==='accepted'||q.status==='sent'||q.status==='draft') && typeof JOBS!=='undefined' ? ((st=>st && st.full ? `<button class="btn sm" type="button" data-acjobs title="See the job">${st.booked?'✓ Job booked':'✓ Job made – book it'}</button>` : `<button class="btn sm ${q.status==='accepted'?'pri':''}" type="button" data-mkjob="${q.id}" title="${q.status==='accepted'?'Make a job from this quote':'Mark the quote accepted and make a job from it'}">${st?'Make another job':'Make job'}</button>`)(quoteJobState(q, accQuoteJobs()))) : ''}<button class="btn sm" type="button" data-openq="${q.id}">Open</button></div></div>`;
      }).join('') || '<p class="hint">No quotes for this account yet.</p>'}</div></section>`;
  }

  /* ---------- Invoices (invoices.js) ---------- */
  function tabInvoices(){
    if(typeof INVOICES!=='undefined') return detail.invoiceData && detail.invoiceData.error ? `<section class="card"><p class="note b">Could not load invoices: ${esc(detail.invoiceData.error)}</p></section>` : INVOICES.accountHTML(detail);
    return `<section class="card"><h2>Invoices</h2>
      <p class="hint" style="margin-top:8px">Invoices couldn't be loaded. Refresh the page to try again.</p>
    </section>`;
  }

  /* ---------- Communication timeline ---------- */
  function timeline(){
    const ev = detail.comms.map(c=>({at:c.occurred_at, type:'comm', c}));
    detail.quotes.forEach(q=>{
      const ref = q.quote_no ? noLabel(q.quote_no) : q.ref;
      ev.push({at:q.created_at, type:'quote', text:`Quote ${ref} created`, sub:`${gbp(q.total||0)} · ${q.created_by_name||''}`, id:q.id});
      if(q.sent_at) ev.push({at:q.sent_at, type:'quote', text:`Quote ${ref} sent`, sub:gbp(q.total||0), id:q.id});
      if(q.status==='accepted'||q.status==='declined') ev.push({at:q.updated_at, type:'quote', text:`Quote ${ref} ${q.status}`, sub:gbp(q.total||0), id:q.id, st:q.status});
    });
    return ev.sort((x,y)=>new Date(y.at)-new Date(x.at));
  }
  function tabComms(){
    const c = composer;
    const quoteOpts = detail.quotes.map(q=>`<option value="${q.id}">${q.quote_no ? noLabel(q.quote_no) : esc(q.ref)} · ${gbp(q.total||0)}</option>`).join('');
    const form = c ? `<section class="card ac-comp">
        <h2>Log contact</h2>
        <div class="seg" id="ccKind" style="margin-top:10px">${Object.entries(COMMS).map(([k,v])=>`<button type="button" data-v="${k}" class="${c.kind===k?'on':''}">${v}</button>`).join('')}</div>
        <div class="fields" style="margin-top:12px">
          ${c.kind!=='note' ? `<label class="f">Direction<select id="cmDir"><option value="out" ${c.direction!=='in'?'selected':''}>${c.kind==='visit'?'We visited':'We contacted them'}</option><option value="in" ${c.direction==='in'?'selected':''}>${c.kind==='visit'?'They came to us':'They contacted us'}</option></select></label>` : ''}
          <label class="f">When<input id="cmAt" type="datetime-local" value="${localDT(new Date())}"></label>
          ${quoteOpts ? `<label class="f">About quote<select id="cmQuote"><option value="">—</option>${quoteOpts}</select></label>` : ''}
          ${c.kind==='email' ? `<label class="f wide">Subject<input id="cmSubj"></label>` : ''}
          <label class="f wide">${c.kind==='note'?'Note':c.kind==='call'?'What was said':'Message'}<textarea id="cmBody" rows="4"></textarea></label>
        </div>
        <div class="vb-actions" style="margin-top:10px"><button class="btn" type="button" id="cmCancel">Cancel</button><button class="btn pri" type="button" id="cmSave">Save</button></div>
      </section>` : '';
    const ev = timeline();
    return `${form}
      <section class="card">
        <div class="svc-head"><h2>Communication</h2>${c ? '' : `<button class="btn sm pri" type="button" id="cmNew">Log contact</button>`}</div>
        <p class="hint" style="margin-top:6px">Every call, text, email, visit and note with this customer, with quote activity alongside. Emails will appear here automatically once the Purgō mailbox is connected.</p>
        <ol class="ac-tl">${ev.map(e=> e.type==='quote'
          ? `<li class="q ${e.st||''}"><i></i><div><b>${esc(e.text)}</b><small>${fmtDT(e.at)} · ${esc(e.sub)}</small></div><button class="btn sm" type="button" data-openq="${e.id}">Open</button></li>`
          : `<li class="${e.c.kind}"><i></i><div><b>${e.c.kind==='quote' ? esc(e.c.subject||'Online quote') : `${COMMS_ALL[e.c.kind]||e.c.kind}${e.c.kind!=='note' && e.c.direction ? (e.c.direction==='in' ? ' from customer' : ' to customer') : ''}${e.c.subject?`: ${esc(e.c.subject)}`:''}`}</b>
              <small>${fmtDT(e.c.occurred_at)} · ${esc(e.c.created_by_name||'')}${e.c.to_addr?' · to '+esc(e.c.to_addr):''}${e.c.from_addr?' · from '+esc(e.c.from_addr):''}</small>
              ${e.c.body ? `${e.c.body.split('\n').length>6 || e.c.body.length>420 ? `<p class="clamp">${esc(e.c.body).replace(/\n/g,'<br>')}</p><button class="linkbtn more" type="button">Show more</button>` : `<p>${esc(e.c.body).replace(/\n/g,'<br>')}</p>`}` : ''}</div>${ROLE==='admin' ? `<button class="btn sm del" type="button" data-cmdel="${e.c.id}">Delete</button>` : ''}</li>`).join('') || '<p class="hint">Nothing logged yet.</p>'}</ol>
      </section>`;
  }

  /* ---------- wiring ---------- */
  function wire(){
    const a = detail.acc;
    root().querySelectorAll('[data-acwork]').forEach(b=> b.onclick = async ()=>{ const q = detail.quotes.find(x=>x.id===b.dataset.acwork); if(q && await setAcceptedWork(q)) renderDetail(); });
    root().querySelectorAll('[data-acjobs]').forEach(b=> b.onclick = ()=> setTab('jobs'));
    root().querySelectorAll('[data-mkjob]').forEach(b=> b.onclick = async ()=>{
      const q = detail.quotes.find(x=>x.id===b.dataset.mkjob); if(!q) return;
      if(q.status!=='accepted'){
        // accepted by phone or in person: record it, then make the job
        if(!confirmInline('mk'+q.id, 'Press Make job again to mark this quote as accepted and make the job')) return;
        const ok = optionsOf(q).sections.length>1 && typeof setAcceptedWork==='function' ? await setAcceptedWork(q) : await setQuoteStatus(q.id, 'accepted', true);
        if(!ok) return;
        const f = await sb.from('quotes').select('status,accepted_sections,accepted_total').eq('id', q.id).maybeSingle(); if(f.data) Object.assign(q, f.data);
        if(q.status!=='accepted') q.status = 'accepted';
      }
      await mkJob(q);
    });
    if(pendingMk && detail.acc && detail.acc.id===pendingMk.acc){ const q = detail.quotes.find(x=>x.id===pendingMk.q); pendingMk = null; if(q) setTimeout(()=> mkJob(q), 0); else flash('That quote isn\'t on this account'); }
    async function mkJob(q){
      if(typeof JOBS==='undefined') return;
      const opt = optionsOf(q);
      let names = null;
      if(opt.sections.length>1){
        // sections already made into jobs from this quote can't be picked again; travel etc. goes on the first job only
        let jobs = (detail.jobsData||{}).jobs;
        if(!jobs){ try{ jobs = (await JOBS.loadAccount(cur)).jobs; }catch(e){ jobs = []; } }
        const fromQ = jobs.filter(j=>j.quote_id===q.id);
        const done = fromQ.flatMap(j=> Array.isArray(j.quote_sections) ? j.quote_sections : opt.sections.map(s=>s.name));
        const want = (acceptedNames(q) || opt.sections.map(s=>s.name)).filter(n=>!done.includes(n));
        if(done.length && !want.length && done.length>=opt.sections.length){ flash('Every section of this quote is already a job.'); return; }
        names = await pickSections(q, {title:'Make a job from', intro:'Tick the work for this job. Make another job for the rest, e.g. windows on a round and gutters as a one-off.',
          preset:want, done, ok:'Make job', withFixed:!fromQ.length, fixedNote: fromQ.length ? 'is already on the first job from this quote, so it is left off.' : 'goes on this job.'});
        if(!names) return;
        JOBS.startFromQuote(q, names, !fromQ.length);
      } else JOBS.startFromQuote(q);
      setTab('jobs');
    }
    // details form
    const form = $('acForm');
    if(form){
      const mark = ()=>{ $('acSave').disabled = false; $('acSaved').textContent = 'Unsaved changes'; };
      form.querySelectorAll('[data-af]').forEach(el=> el.addEventListener(el.type==='checkbox' || el.tagName==='SELECT' ? 'change' : 'input', mark));
      const kindSel = form.querySelector('[data-af="kind"]');   // payment terms: residential on completion, commercial net days
      if(kindSel) kindSel.addEventListener('change', ()=> form.querySelectorAll('[data-fin]').forEach(x=> x.hidden = x.dataset.fin !== (kindSel.value==='com' ? 'com' : 'res')));
      $('acSave').onclick = async ()=>{
        const upd = {};
        form.querySelectorAll('[data-af]').forEach(el=>{ const k = el.dataset.af; let v = el.value.trim();
          if(el.type==='checkbox') v = el.checked;
          else if(k==='tags') v = v.split(',').map(x=>x.trim()).filter(Boolean);
          else if(k==='email' || k==='accounts_email') v = v.toLowerCase() || null;
          else if(k==='billing_postcode') v = fmtPc(v) || null;
          else if(k==='payment_terms_days') v = v==='' ? null : Math.max(0, Math.min(120, parseInt(v)||0));
          else if(k!=='name' && k!=='kind' && k!=='status' && k!=='remind_by') v = v || null;
          upd[k] = v; });
        if(upd.remind_by) upd.no_reminders = upd.remind_by === 'none';
        if(!upd.name){ flash('The account needs a name'); return; }
        $('acSave').disabled = true;
        const {data, error} = await sb.from('accounts').update(upd).eq('id', a.id).select('*').single();
        if(error){ $('acSave').disabled = false; flash('Not saved: ' + (isNetErr(error)?'no connection':error.message)); return; }
        detail.acc = data; loaded = false; flash('Account saved'); renderDetail();
      };
    }
    // portfolios (commercial)
    const openPf = id=>{ try{ sessionStorage.setItem('pfCur', id); }catch(e){} show('portfolio'); if(typeof PORTFOLIO!=='undefined' && PORTFOLIO.open) PORTFOLIO.open(id); };
    root().querySelectorAll('[data-pfopen]').forEach(b=> b.onclick = ()=> openPf(b.dataset.pfopen));
    if($('acAddPf')) $('acAddPf').onclick = ()=>{ pfForm = true; renderDetail(); $('pfnName').focus(); };
    if($('pfnCancel')) $('pfnCancel').onclick = ()=>{ pfForm = false; renderDetail(); };
    if($('pfnSave')) $('pfnSave').onclick = async ()=>{
      const link = $('pfnLink') && $('pfnLink').value, name = $('pfnName').value.trim();
      if(!link && !name){ flash('Name the new portfolio, or pick one to link'); return; }
      $('pfnSave').disabled = true;
      if(link){
        const {error} = await sb.from('portfolios').update({account_id:a.id}).eq('id', link);
        if(error){ $('pfnSave').disabled = false; flash('Not linked: ' + error.message); return; }
        pfForm = false; await reload(); flash('Portfolio linked'); return;
      }
      const ref = 'PF-' + new Date().getFullYear() + '-' + String(Date.now()).slice(-4);
      const {data, error} = await sb.from('portfolios').insert({name, client:a.name, email:a.email, account_id:a.id, created_by_name:ME.name, settings:{quoteRef:ref}}).select('id').single();
      if(error){ $('pfnSave').disabled = false; flash('Not created: ' + error.message); return; }
      pfForm = false; loaded = false; flash('Portfolio created'); openPf(data.id);
    };
    // admin: merge / delete
    if($('acMergeQ')){
      const box = $('acMergeSugg');
      const ensure = async ()=>{ if(!loaded){ try{ await loadList(); }catch(e){} } };
      $('acMergeQ').addEventListener('input', async e=>{
        await ensure(); const q = e.target.value.trim().toLowerCase();
        const hits = q ? list.filter(x=>x.id!==a.id && [x.name,x.email,x.phone,x.billing_postcode,accNo(x.account_no)].join(' ').toLowerCase().includes(q)).slice(0,8) : [];
        box.hidden = !hits.length;
        box.innerHTML = hits.map(x=>`<button type="button" data-merge="${x.id}"><b>${esc(x.name)}</b><small>${accNo(x.account_no)} · ${esc([x.phone,x.email,x.billing_postcode].filter(Boolean).join(' · '))}</small></button>`).join('');
        box.querySelectorAll('[data-merge]').forEach(b=> b.onclick = async ()=>{
          const t = list.find(x=>x.id===b.dataset.merge);
          if(!confirmInline('merge'+t.id, `Press ${t.name} again to move everything from ${a.name} into it. This can't be undone.`)) return;
          const {error} = await sb.rpc('merge_accounts', {p_from:a.id, p_into:t.id});
          if(error){ flash('Not merged: ' + error.message); return; }
          flash(`Merged into ${t.name}`); loaded = false; open(t.id);
        });
      });
      $('acDel').onclick = async ()=>{
        if(!confirmInline('acDel', `Press Delete account again to delete ${a.name}. Its quotes are kept.`)) return;
        const {error} = await sb.from('accounts').delete().eq('id', a.id);
        if(error){ flash('Not deleted: ' + error.message); return; }
        flash('Account deleted'); loaded = false; back();
      };
    }
    // contacts
    if($('acAddC')) $('acAddC').onclick = ()=>{ editContact = 'new'; renderDetail(); $('ccName').focus(); };
    root().querySelectorAll('[data-cmail]').forEach(b=> b.onclick = ()=>{ if(typeof MAIL!=='undefined') MAIL.composeAccount(detail, b.dataset.cmail); else location.href = 'mailto:' + b.dataset.cmail; });
    root().querySelectorAll('[data-cedit]').forEach(b=> b.onclick = ()=>{ editContact = b.dataset.cedit; renderDetail(); });
    if($('ccCancel')) $('ccCancel').onclick = ()=>{ editContact = null; renderDetail(); };
    if($('ccSave')) $('ccSave').onclick = async ()=>{
      const rec = {account_id:a.id, name:$('ccName').value.trim(), role:$('ccRole').value.trim()||null, phone:$('ccPhone').value.trim()||null,
        email:$('ccEmail').value.trim().toLowerCase()||null, notes:$('ccNotes').value.trim()||null, is_primary:$('ccPrim').checked};
      if(!rec.name){ flash('Add the contact’s name'); return; }
      $('ccSave').disabled = true;
      if(rec.is_primary) await sb.from('account_contacts').update({is_primary:false}).eq('account_id', a.id).neq('id', editContact==='new' ? '00000000-0000-0000-0000-000000000000' : editContact);
      const r = editContact==='new' ? await sb.from('account_contacts').insert(rec) : await sb.from('account_contacts').update(rec).eq('id', editContact);
      if(r.error){ $('ccSave').disabled = false; flash('Not saved: ' + (isNetErr(r.error)?'no connection':r.error.message)); return; }
      editContact = null; await reload(); flash('Contact saved');
    };
    if($('ccDel')) $('ccDel').onclick = async ()=>{
      if(!confirmInline('ccDel', 'Press Remove again to remove this contact.')) return;
      const r = await sb.from('account_contacts').delete().eq('id', editContact);
      if(r.error){ flash('Not removed: ' + r.error.message); return; }
      editContact = null; await reload();
    };
    // addresses / sites
    if($('acAddP')) $('acAddP').onclick = ()=>{ editAddr = 'new'; renderDetail(); $('apLine').focus(); };
    root().querySelectorAll('[data-aedit]').forEach(b=> b.onclick = ()=>{ editAddr = b.dataset.aedit; renderDetail(); });
    if($('apCancel')) $('apCancel').onclick = ()=>{ editAddr = null; renderDetail(); };
    if($('apSave')) $('apSave').onclick = async ()=>{
      const line = $('apLine').value.trim(), pc = fmtPc($('apPc').value), notes = $('apNotes').value.trim()||null;
      if(!line && !pc){ flash('Add an address or postcode'); return; }
      $('apSave').disabled = true;
      const r = editAddr==='new'
        ? await sb.from('addresses').upsert({key:slug(normPc(pc)+'-'+line), line, postcode:pc, customer:a.name, phone:a.phone, email:a.email, notes, account_id:a.id}, {onConflict:'key'})
        : await sb.from('addresses').update({line, postcode:pc, notes}).eq('id', editAddr);
      if(r.error){ $('apSave').disabled = false; flash('Not saved: ' + (isNetErr(r.error)?'no connection':r.error.message)); return; }
      editAddr = null; await reload(); flash('Saved');
    };
    if($('apDel')) $('apDel').onclick = async ()=>{
      if(!confirmInline('apDel', 'Press Remove from account again. The address stays in the quote builder’s suggestions.')) return;
      const r = await sb.from('addresses').update({account_id:null}).eq('id', editAddr);
      if(r.error){ flash('Not removed: ' + r.error.message); return; }
      editAddr = null; await reload();
    };
    root().querySelectorAll('[data-pquote]').forEach(b=> b.onclick = ()=> newQuote(detail.props.find(p=>p.id===b.dataset.pquote)||null));
    root().querySelectorAll('[data-adet]').forEach(b=> b.onclick = ()=>{ pdOpen = pdOpen===b.dataset.adet ? null : b.dataset.adet; renderDetail(); });
    if($('acPdEd')){
      const p = detail.props.find(x=>x.id===pdOpen); p.details = PD.norm(p.details);
      const draw = ()=>{ $('acPdEd').innerHTML = PD.editor(p.details); PD.bind($('acPdEd'), p.details, redraw=>{
        p.details.updated_at = new Date().toISOString(); p.details.updated_by = ME.name;
        clearTimeout(draw.t); draw.t = setTimeout(async ()=>{ const r = await sb.from('addresses').update({details:p.details}).eq('id', p.id); if(r.error) flash('Details not saved: ' + r.error.message); }, redraw ? 0 : 800);
        if(redraw) draw(); }); };
      draw();
    }
    // communication
    if($('cmNew')) $('cmNew').onclick = ()=>{ composer = {kind:'note'}; renderDetail(); };
    root().querySelectorAll('#ccKind button').forEach(b=> b.onclick = ()=>{ const body = $('cmBody').value; composer = Object.assign({}, composer, {kind:b.dataset.v}); renderDetail(); $('cmBody').value = body; });
    if($('cmCancel')) $('cmCancel').onclick = ()=>{ composer = null; renderDetail(); };
    if($('cmBody')) $('cmBody').focus();
    if($('cmSave')) $('cmSave').onclick = async ()=>{
      const body = $('cmBody').value.trim(), subj = $('cmSubj') ? $('cmSubj').value.trim() : '';
      if(!body && !subj){ flash('Write something to log'); return; }
      const at = $('cmAt').value ? new Date($('cmAt').value) : new Date();
      const dir = $('cmDir') ? $('cmDir').value : null;
      const rec = {account_id:a.id, kind:composer.kind, direction:composer.kind==='note'?null:dir, subject:subj||null, body:body||null,
        quote_id:($('cmQuote')&&$('cmQuote').value)||null, occurred_at:at.toISOString(), created_by_name:ME.name,
        to_addr: composer.kind==='email' && dir==='out' ? (composer.to||a.email||null) : null,
        from_addr: composer.kind==='email' && dir==='in' ? (a.email||null) : null};
      $('cmSave').disabled = true;
      const {error} = await sb.from('account_comms').insert(rec);
      if(error){ $('cmSave').disabled = false; flash('Not saved: ' + (isNetErr(error)?'no connection':error.message)); return; }
      composer = null; await reload(); flash('Logged');
    };
    root().querySelectorAll('.ac-tl .more').forEach(x=> x.onclick = ()=>{ const p = x.previousElementSibling; p.classList.toggle('open'); x.textContent = p.classList.contains('open') ? 'Show less' : 'Show more'; });
    root().querySelectorAll('[data-cmdel]').forEach(b=> b.onclick = async ()=>{
      if(!confirmInline('cmdel'+b.dataset.cmdel, 'Press Delete again to remove this entry.')) return;
      const {error} = await sb.from('account_comms').delete().eq('id', b.dataset.cmdel);
      if(error){ flash('Not deleted: ' + error.message); return; }
      await reload();
    });
  }
  async function reload(){ try{ await loadDetail(cur); loaded = false; renderDetail(); }catch(e){ flash('Could not refresh: ' + (e.message||e)); } }

  /* ---------- start a quote for this account ---------- */
  function newQuote(prop){
    const a = detail.acc;
    $('newJob').click();
    const set = (id, v)=>{ const el = $(id); if(el && v!=null) el.value = v; };
    set('cust', a.name); set('phone', a.phone||''); set('email', a.email||'');
    set('addr', prop ? (prop.line||'') : (a.billing_line||'')); set('pc', prop ? (prop.postcode||'') : (a.billing_postcode||''));
    if(prop && prop.notes) set('jobNotes', prop.notes);
    const want = a.kind==='res' ? 'res' : 'com';
    const seg = document.querySelector(`#ctype button[data-v="${want}"]`); if(seg && !seg.classList.contains('on')) seg.click();
    if(typeof setQuoteAccount==='function') setQuoteAccount(a.id, a.name, a.account_no);
    ['pc','addr','cust'].forEach(id=> $(id) && $(id).dispatchEvent(new Event('input', {bubbles:true})));
    document.querySelectorAll('.sugg').forEach(s=>s.hidden = true);
    if(prop && prop.details && !PD.empty(prop.details)){ PD.toQuote(prop.details); show('quote'); flash(`New quote for ${a.name} – filled in from the ${a.kind==='com'?'site':'address'} details`); return; }
    show('quote'); flash(`New quote for ${a.name}`);
  }

  async function onShow(){
    if(!navigator.onLine){ root().innerHTML = `<div class="viewbar"><div><h2 class="vtitle">Accounts</h2></div></div><section class="card"><p class="note w">Accounts need a connection. They'll open when you're back online.</p></section>`; return; }
    let last = null; try{ last = sessionStorage.getItem('acCur'); }catch(e){}
    if(cur && detail){ renderDetail(); return; }
    if(last) return open(last);
    if(!loaded){ renderList(); await refreshList(); return; }
    renderList(); refreshList();
  }
  // pressing Accounts in the menu while on an account goes back to the list
  const navBtn = document.querySelector('.nav button[data-view="accounts"]');
  if(navBtn) navBtn.addEventListener('click', ()=>{
    if(!cur) return;
    if(!$('view-accounts').hidden){ back(); return; }
    cur = null; detail = null; try{ sessionStorage.removeItem('acCur'); }catch(e){}
  }, true);
  // make a job from a quote: opens its account and starts the job form from the quote
  function makeJob(quoteId, accountId){ pendingMk = {q:quoteId, acc:accountId}; open(accountId); }
  return {onShow, open, accNo, pickForQuote, makeJob, rerender:()=>{ if(cur && detail) renderDetail(); }, refresh:()=>{ if(cur && detail && !$('view-accounts').hidden) reload(); }, reset:()=>{ list = []; loaded = false; cur = null; detail = null; try{ sessionStorage.removeItem('acCur'); sessionStorage.removeItem('acTab'); }catch(e){} }};
})();
if(typeof ME!=='undefined' && ME && !document.getElementById('view-accounts').hidden) ACCOUNTS.onShow();
