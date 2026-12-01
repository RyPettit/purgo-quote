/* =====================================================================
   Intro letters: type in a company, contact, email and industry, and the
   Portal makes a one-page letter on the letterhead (PDF, signed by whoever
   it's from) and an email draft, sends both from the connected mailbox,
   opens or finds the account and logs it there.
   The Letters page is for all staff; the wording, the people letters come
   from (with their signatures) and the letter footer are in Admin → Intro letters.
   Tables: letter_industries, letter_signers, intro_letters, business_profile (supabase/intro-letters.sql)
   Uses from purgo.js: $, esc, sb, ME, ROLE, flash, isNetErr, loadScript, imgData; MAIL.compose, MAIL.status; ACCOUNTS.open
   ===================================================================== */
const LETTERS = (()=>{
  let IND = [], SIGN = [], BP = {}, loaded = 0, recent = [];
  const view = () => $('view-letters');

  async function load(force){
    if(!force && loaded && Date.now() - loaded < 60e3) return;
    const [i, s, b] = await Promise.all([
      sb.from('letter_industries').select('*').order('sort').order('name'),
      sb.from('letter_signers').select('*').order('sort').order('name'),
      sb.from('business_profile').select('*').eq('id', 1).maybeSingle()]);
    if(i.error) throw i.error; if(s.error) throw s.error;
    IND = i.data || []; SIGN = s.data || []; BP = b.data || {}; loaded = Date.now();
  }

  /* ---------- filling in the wording ---------- */
  const first = s => String(s || '').trim().split(/\s+/)[0] || '';
  // how to address them: "Jack" from "Jack Goodinson", but "Mrs Jones" stays "Mrs Jones"
  const addressAs = s => { const n = String(s || '').trim().replace(/\s+/g, ' '); return /^(mr|mrs|ms|miss|mx|dr|prof|sir|lady|lord|rev)\.?\s/i.test(n) ? n : first(n); };
  const possessive = c => { c = String(c || '').trim(); return !c ? 'your' : /s$/i.test(c) ? c + '’' : c + '’s'; };
  function vars(f, signer){
    const company = f.company.trim(), ref = f.referred.trim();
    return {
      company: company || 'your property', company_possessive: possessive(company),
      greeting: f.contact.trim() ? `Hi ${addressAs(f.contact)},` : 'Hello,',
      first_name: addressAs(f.contact),
      signer_name: signer ? signer.name : (ME && ME.name) || '', signer_first: first(signer ? signer.name : ME && ME.name),
      signer_phone: (signer && signer.phone) || BP.phone || '', signer_email: (signer && signer.email) || BP.email || '',
      referral: ref ? `${ref} kindly passed on your details and suggested we get in touch.` : '',
      introduced_by: ref ? ` – introduced by ${ref}` : '',
      business_name: BP.trading_name || '', business_phone: BP.phone || '', business_email: BP.email || '', business_website: BP.website || ''
    };
  }
  const fill = (t, v) => String(t || '').replace(/\{(\w+)\}/g, (m, k) => k in v ? v[k] : m)
    .replace(/[ \t]+\n/g, '\n').replace(/\n{3,}/g, '\n\n').replace(/^\s*\n/, '').trim();

  /* ---------- the letter PDF ---------- */
  const NAVY = [19,47,71], BLUE = [50,105,134], SKY = [109,167,196], INK = [26,26,26], GREY = [50,105,134];
  const longDate = d => d.toLocaleDateString('en-GB', {day:'numeric', month:'long', year:'numeric'});
  // a paragraph as runs of {t, b}: **bold** marks bold words
  const runs = s => String(s).split(/(\*\*[^*]+\*\*)/).filter(Boolean).map(p => /^\*\*.*\*\*$/.test(p) ? {t:p.slice(2,-2), b:true} : {t:p, b:false});
  // paragraphs: [{kind:'p'|'li', runs}], blank lines between blocks, "- " lines are bullets
  function blocks(body){
    const out = [];
    // every paragraph line gets space above it; bullets sit straight under their lead-in line
    String(body).split('\n').forEach(line => {
      const l = line.trim(); if(!l) return;
      out.push(/^[-•]\s+/.test(l) ? {kind:'li', runs:runs(l.replace(/^[-•]\s+/, ''))} : {kind:'p', runs:runs(l)});
    });
    return out;
  }
  // wrap runs into lines of {t,b} pieces no wider than w
  function wrap(doc, rs, w, size){
    const words = [];
    rs.forEach(r => r.t.split(/(\s+)/).forEach(p => { if(p) words.push({t:p, b:r.b, sp:/^\s+$/.test(p)}); }));
    const lines = []; let line = [], x = 0;
    const width = p => { doc.setFont('PJS', p.b ? 'bold' : 'normal'); doc.setFontSize(size); return doc.getTextWidth(p.t); };
    words.forEach(p => {
      if(p.sp){ if(line.length) { const sw = width({t:' ', b:p.b}); line.push({t:' ', b:p.b, w:sw}); x += sw; } return; }
      const pw = width(p);
      if(x + pw > w && line.length){ while(line.length && line[line.length-1].t === ' ') line.pop(); lines.push(line); line = []; x = 0; }
      line.push({t:p.t, b:p.b, w:pw}); x += pw;
    });
    while(line.length && line[line.length-1].t === ' ') line.pop();
    if(line.length) lines.push(line);
    return lines;
  }

  async function buildPdf(d){
    await loadScript('vendor/jspdf-2.5.2.umd.min.js'); await loadScript('vendor/pdf-fonts.js?v=1');
    const { jsPDF } = window.jspdf;
    const doc = new jsPDF({unit:'mm', format:'a4'});
    doc.addFileToVFS('pjs-r.ttf', PURGO_PDF_FONTS.regular); doc.addFont('pjs-r.ttf', 'PJS', 'normal');
    doc.addFileToVFS('pjs-b.ttf', PURGO_PDF_FONTS.bold); doc.addFont('pjs-b.ttf', 'PJS', 'bold');
    const PW = 210, PH = 297, L = 18, R = PW - 18, W = R - L;
    const font = (w, size, col) => { doc.setFont('PJS', w); doc.setFontSize(size); doc.setTextColor(...(col || INK)); };
    // the brand strip along the top and bottom edges: navy, fading to blue then sky
    const strip = (y, flip) => { const n = 140; for(let i = 0; i < n; i++){ let x = i / (n - 1); if(flip) x = 1 - x;
      const c = x <= .55 ? NAVY : x <= .8 ? NAVY.map((v, k) => v + (BLUE[k] - v) * (x - .55) / .25) : BLUE.map((v, k) => v + (SKY[k] - v) * (x - .8) / .2);
      doc.setFillColor(...c.map(Math.round)); doc.rect(PW * i / n, y, PW / n + .2, 2.6, 'F'); } };
    strip(0, false); strip(PH - 2.6, true);
    // header: stacked logo left, business details right, level with it
    const logo = await imgData('brand/letter-logo.png');
    const LOGO = 34; doc.addImage(logo, 'PNG', L, 11, LOGO, LOGO);
    const det = [[BP.legal_name || BP.trading_name, 'bold', NAVY], [BP.phone], [BP.email], [BP.website]].filter(x => x[0]);
    let hy = 11 + LOGO / 2 - (det.length - 1) * 5.2 / 2 + 1.2;
    det.forEach(([t, w, c]) => { font(w || 'normal', 10.5, c || INK); doc.text(String(t), R, hy, {align:'right'}); hy += 5.2; });
    // footer: services strip, company details, registered office
    doc.setDrawColor(...SKY); doc.setLineWidth(.3); doc.line(L, 277, R, 277);
    if(BP.services_line){ font('normal', 7.5, NAVY); doc.text(String(BP.services_line).toUpperCase().replace(/\s*[·•|]\s*/g, '    •    '), PW / 2, 281.5, {align:'center', charSpace:.35}); }
    font('normal', 7, GREY);
    doc.text([BP.legal_name || BP.trading_name, 'Registered in England & Wales', BP.company_no ? 'Company No. ' + BP.company_no : ''].filter(Boolean).join(' · '), PW / 2, 286, {align:'center'});
    if(BP.registered_office) doc.text('Registered office: ' + BP.registered_office, PW / 2, 289.5, {align:'center'});

    // body: shrinks a little if a long letter wouldn't otherwise fit on one page
    const BOTTOM = 270, TOP = 54;
    const bl = blocks(d.body);
    const sigH = d.signature ? 11 : 0;
    function lay(size, draw){
      const lh = size * .5, gap = size * .34;
      let y = TOP;
      const line = (pieces, x) => { let cx = x; pieces.forEach(p => { if(draw){ font(p.b ? 'bold' : 'normal', size, p.b ? NAVY : INK); doc.text(p.t, cx, y); } cx += p.w; }); };
      if(draw){ font('normal', size, INK); doc.text(d.date, R, y, {align:'right'}); }
      y += lh + gap * 1.6;
      if(draw){ font('normal', size, INK); doc.text(d.greeting, L, y); }
      y += lh + gap;
      wrap(doc, [{t:d.title, b:true}], W, size).forEach(pc => { line(pc, L); y += lh; }); y += gap;
      bl.forEach((b, i) => {
        if(b.kind === 'p' && i > 0) y += gap;
        if(b.kind === 'li'){
          const ls = wrap(doc, b.runs, W - 6, size);
          if(draw){ doc.setFillColor(...SKY); doc.circle(L + 2, y - size * .12, .75, 'F'); }
          ls.forEach(pc => { line(pc, L + 6); y += lh; }); y += size * .1;
        } else wrap(doc, b.runs, W, size).forEach(pc => { line(pc, L); y += lh; });
      });
      y += gap + lh * .2;
      if(draw){ font('normal', size, INK); doc.text('Kind regards,', L, y); }
      y += 2;
      if(d.signature && draw){ try{ const p = doc.getImageProperties(d.signature); const h = sigH, w = Math.min(60, h * p.width / p.height); doc.addImage(d.signature, 'PNG', L, y, w, h); }catch(e){} }
      y += (d.signature ? sigH + 3.5 : lh * 2.6);
      if(draw){ font('normal', size, INK); doc.text(d.signer, L, y); }
      if(d.signerTitle){ y += lh; if(draw){ font('normal', size, INK); doc.text(d.signerTitle, L, y); } }
      y += lh; if(draw){ font('bold', size, NAVY); doc.text(BP.legal_name || BP.trading_name || '', L, y); }
      return y;
    }
    let size = 10;
    while(size > 8.6 && lay(size, false) > BOTTOM) size -= .2;
    lay(size, true);
    return doc;
  }

  /* ---------- the Letters page ---------- */
  function form(){
    const g = id => ($(id) || {}).value || '';
    return {company:g('ltCompany'), contact:g('ltContact'), email:g('ltEmail').trim(), industry:g('ltInd'), referred:g('ltRef'), signer:g('ltFrom'),
      title:g('ltTitle'), body:g('ltBody'), custom: !!($('ltCustom') && $('ltCustom').open)};
  }
  function current(){
    const f = form(), ind = IND.find(x => x.key === f.industry), signer = SIGN.find(x => x.id === f.signer) || null;
    if(!ind) return null;
    const v = vars(f, signer);
    const title = fill(f.custom && f.title.trim() ? f.title : ind.letter_title, v), body = fill(f.custom && f.body.trim() ? f.body : ind.letter_body, v);
    return {f, ind, signer, v, letter:{date:longDate(new Date()), greeting: f.contact.trim() ? `Dear ${addressAs(f.contact)},` : 'Dear Sir or Madam,', title, body,
      signer: v.signer_name, signerTitle: signer && signer.title || '', signature: signer && signer.signature_png || null},
      subject: fill(ind.email_subject, v), email: fill(ind.email_body, v)};
  }
  const fileName = c => `${(BP.trading_name || 'Letter').normalize('NFD').replace(/[̀-ͯ]/g, '')}_Letter_${(c.f.company.trim() || c.f.contact.trim() || 'Intro').normalize('NFD').replace(/[̀-ͯ]/g, '').replace(/[^\w]+/g, '_').replace(/^_|_$/g, '')}.pdf`;

  async function onShow(){
    const v = view(); if(!v) return;
    if(!v.dataset.built){ v.innerHTML = `<div class="viewbar"><div><h2 class="vtitle">Intro letters</h2><p class="sub">Type in who it's for and pick their industry. The Portal writes the letter and the email; check them, then send.</p></div></div><div id="ltMain"><p class="hint">Loading…</p></div>`; v.dataset.built = '1'; }
    try{ await load(); }catch(e){ $('ltMain').innerHTML = `<p class="note b">Could not load the letter wording: ${esc(isNetErr(e) ? 'no connection' : e.message)}. ${ROLE==='admin' ? 'If this is new, run supabase/intro-letters.sql.' : ''}</p>`; return; }
    if($('ltForm')){ loadRecent(); return; }
    const inds = IND.filter(x => x.active), signs = SIGN.filter(x => x.active);
    const meSigner = signs.find(s => ME && ME.name && first(s.name).toLowerCase() === first(ME.name).toLowerCase());
    $('ltMain').innerHTML = `
      <section class="card" id="ltForm">
        <h2>New letter</h2>
        <div class="fields">
          <label class="f">Company name<input id="ltCompany" autocomplete="off" placeholder="e.g. MyPad"></label>
          <label class="f">Contact name<input id="ltContact" autocomplete="off" placeholder="e.g. Jack Goodinson"></label>
          <label class="f">Email address<input id="ltEmail" type="email" autocapitalize="off" spellcheck="false" placeholder="jack@company.co.uk"></label>
          <label class="f">Industry<select id="ltInd">${inds.map(x => `<option value="${esc(x.key)}">${esc(x.name)}</option>`).join('')}</select></label>
          <label class="f">Referred by <small>(optional)</small><input id="ltRef" autocomplete="off" placeholder="e.g. Bela Turpin at Roo Group"></label>
          <label class="f">Letter from<select id="ltFrom">${signs.map(s => `<option value="${s.id}" ${meSigner && meSigner.id === s.id ? 'selected' : ''}>${esc(s.name)}${s.signature_png ? '' : ' (no signature yet)'}</option>`).join('')}</select></label>
        </div>
        <p class="hint">The referral only goes in the email, not the letter. Whoever it's from signs the letter and is named as their direct contact. Leave the company blank for a homeowner.</p>
        <details id="ltCustom" class="hist" style="margin-top:10px"><summary style="font-size:.95rem">Change the wording for this letter only</summary>
          <div class="fields one" style="margin-top:10px">
            <label class="f">Title<input id="ltTitle"></label>
            <label class="f">Letter<textarea id="ltBody" rows="14"></textarea></label>
            <p class="hint">Words in {braces} are filled in for you. A blank line starts a new paragraph, a line starting "- " is a bullet point and **words** in double stars are bold. ${ROLE==='admin' ? 'To change the wording for every letter, use Admin → Intro letters.' : ''}</p>
          </div>
        </details>
        <p class="note b" id="ltErr" hidden></p>
        <div class="vb-actions" style="justify-content:flex-start;margin-top:14px;flex-wrap:wrap">
          <button class="btn" type="button" id="ltPreview">Preview letter</button>
          <button class="btn" type="button" id="ltPdf">Download PDF</button>
          <button class="btn pri" type="button" id="ltSend">Write the email</button>
        </div>
        <div id="ltPrev" hidden style="margin-top:14px"><p class="hint" style="margin:0 0 8px">Can't see it? <a href="#" id="ltOpen" target="_blank" rel="noopener">Open the letter in a new tab</a>.</p><iframe id="ltFrame" title="Letter preview" style="width:100%;height:80vh;max-height:1100px;border:1px solid var(--line);border-radius:8px;background:#fff"></iframe></div>
      </section>
      <section class="card" style="margin-top:16px"><h2>Letters sent</h2><div id="ltRecent"><p class="hint">Loading…</p></div></section>`;
    const syncCustom = () => { const ind = IND.find(x => x.key === $('ltInd').value); if(!ind) return; $('ltTitle').value = ind.letter_title; $('ltBody').value = ind.letter_body; };
    syncCustom();
    $('ltInd').onchange = () => { if(!$('ltCustom').open || confirm('Swap this letter\'s wording for the new industry\'s? Changes you made here will be lost.')) syncCustom(); if(!$('ltPrev').hidden) preview(); };
    $('ltPreview').onclick = preview;
    $('ltPdf').onclick = download;
    $('ltSend').onclick = send;
    loadRecent();
  }
  function check(needEmail){
    const e = $('ltErr'); e.hidden = true;
    const f = form(), msg = !f.industry ? 'Choose an industry. Industries are set up in Admin → Intro letters.' : !f.company.trim() && !f.contact.trim() ? 'Add the company name or the contact\'s name.' : needEmail && !/^\S+@\S+\.\S+$/.test(f.email) ? 'Add their email address.' : !f.signer ? 'Choose who the letter is from. People are set up in Admin → Intro letters.' : '';
    if(msg){ e.hidden = false; e.textContent = msg; return null; }
    return current();
  }
  let prevUrl = null;
  async function preview(){
    const c = check(false); if(!c) return;
    const b = $('ltPreview'); b.disabled = true;
    try{ const doc = await buildPdf(c.letter); if(prevUrl) URL.revokeObjectURL(prevUrl); prevUrl = doc.output('bloburl'); $('ltFrame').src = prevUrl; $('ltOpen').href = prevUrl; $('ltPrev').hidden = false; $('ltPrev').scrollIntoView({behavior:'smooth', block:'start'}); }
    catch(e){ flash('Could not make the letter: ' + (e.message || e)); }
    b.disabled = false;
  }
  async function download(){
    const c = check(false); if(!c) return;
    try{ (await buildPdf(c.letter)).save(fileName(c)); flash('Letter saved'); }catch(e){ flash('Could not make the letter: ' + (e.message || e)); }
  }
  // finds the account by email (or opens a lead), and adds the contact if they're new
  async function ensureAccount(c){
    const name = c.f.company.trim() || c.f.contact.trim();
    const {data:id, error} = await sb.rpc('match_account', {p_name:name, p_email:c.f.email, p_phone:null, p_postcode:null, p_line:null, p_kind:c.ind.account_kind, p_create:true});
    if(error) throw error;
    if(!id) return null;
    const {data:a} = await sb.from('accounts').select('id,source,email').eq('id', id).maybeSingle();
    const upd = {};
    if(a && !a.source) upd.source = c.f.referred.trim() ? `Intro letter, referred by ${c.f.referred.trim()}` : 'Intro letter';
    if(a && !a.email && c.f.email) upd.email = c.f.email.toLowerCase();
    if(Object.keys(upd).length) await sb.from('accounts').update(upd).eq('id', id);
    if(c.f.company.trim() && c.f.contact.trim()){
      const {data:cs} = await sb.from('account_contacts').select('id,name,email').eq('account_id', id);
      const known = (cs || []).some(x => (x.email && x.email.toLowerCase() === c.f.email.toLowerCase()) || (x.name || '').toLowerCase() === c.f.contact.trim().toLowerCase());
      if(!known) await sb.from('account_contacts').insert({account_id:id, name:c.f.contact.trim(), email:c.f.email || null, is_primary:!(cs || []).length});
    }
    return id;
  }
  async function send(){
    const c = check(true); if(!c) return;
    if(!navigator.onLine){ flash('Sending a letter needs a connection'); return; }
    const s = await MAIL.status(), name = fileName(c);
    const o = {
      title: `Email ${c.f.company.trim() || c.f.contact.trim()}`, to: c.f.email, subject: c.subject, text: c.email,
      note: s.connected ? `The letter goes as a PDF attachment (${esc(name)}). Sending opens or finds their account and logs the email there.`
        : 'Email isn\'t connected, so the PDF has been downloaded to this device: attach it to the email before you send it.',
      accountId: null,
      attach: {label:`Attach the letter as a PDF (${name})`, make: async () => [{name, type:'application/pdf', b64:(await buildPdf(c.letter)).output('datauristring').split(',')[1]}]},
      beforeSend: async () => { o.accountId = await ensureAccount(c); },
      onSent: async (via, to) => {
        await sb.from('intro_letters').insert({account_id:o.accountId, company:c.f.company.trim() || null, contact_name:c.f.contact.trim() || null, email:to, industry_key:c.ind.key,
          referred_by:c.f.referred.trim() || null, signer_name:c.v.signer_name, subject:c.subject, via, created_by_name:ME && ME.name});
        loadRecent();
      }
    };
    if(!s.connected){ try{ (await buildPdf(c.letter)).save(name); }catch(e){} }
    await MAIL.compose(o);
  }
  async function loadRecent(){
    const box = $('ltRecent'); if(!box) return;
    const {data, error} = await sb.from('intro_letters').select('*').order('sent_at', {ascending:false}).limit(40);
    if(error){ box.innerHTML = `<p class="note w">${esc(error.message)}</p>`; return; }
    recent = data || [];
    box.innerHTML = recent.length ? recent.map(x => { const ind = IND.find(i => i.key === x.industry_key);
      return `<div class="qitem"><div class="m"><b>${esc(x.company || x.contact_name || x.email)}</b><small>${esc([x.contact_name && x.company ? x.contact_name : '', x.email, ind ? ind.name : ''].filter(Boolean).join(' · '))}</small><small>From ${esc(x.signer_name || '')}${x.referred_by ? ' · referred by ' + esc(x.referred_by) : ''} · ${new Date(x.sent_at).toLocaleDateString('en-GB', {day:'numeric', month:'short', year:'numeric'})}${x.via === 'app' ? ' · email app' : ''}</small></div><span></span>${x.account_id ? `<button class="btn sm" type="button" data-goacc="${x.account_id}">Account</button>` : '<span></span>'}</div>`; }).join('')
      : '<p class="hint">No letters sent yet.</p>';
  }

  /* ---------- Admin → Intro letters ---------- */
  async function renderAdmin(){
    const c = $('letCard'); if(!c) return;
    if(ROLE !== 'admin'){ c.hidden = true; return; }
    c.innerHTML = `<h2>Intro letters</h2><p class="hint">Loading…</p>`;
    try{ await load(true); }catch(e){ c.innerHTML = `<h2>Intro letters</h2><p class="note b">${esc(e.message)}. If this is new, run supabase/intro-letters.sql in Supabase.</p>`; return; }
    c.innerHTML = `<h2>Intro letters</h2>
      <p class="hint">The wording behind the Letters page. Words in {braces} are filled in for each letter: {company}, {company_possessive} ("MyPad’s", or "your" when there's no company), {greeting} ("Hi Jack,"), {signer_name}, {signer_first}, {signer_phone}, {signer_email}, {business_name}. In emails, {referral} becomes "… kindly passed on your details and suggested we get in touch." (or nothing), and {introduced_by} in the subject becomes " – introduced by …". In letters, a blank line starts a new paragraph, a line starting "- " is a bullet point and **words** are bold.</p>
      <h3 style="margin-top:18px">Who letters come from</h3>
      <div id="lsList"></div>
      <div class="vb-actions" style="justify-content:flex-start"><button class="btn sm" type="button" id="lsAdd">Add a person</button></div>
      <h3 style="margin-top:22px">Letter footer</h3>
      <div class="fields">
        <label class="f">Company number<input id="lbNo" value="${esc(BP.company_no || '')}"></label>
        <label class="f wide">Registered office<input id="lbOffice" value="${esc(BP.registered_office || '')}"></label>
        <label class="f wide">Services strip<input id="lbSvc" value="${esc(BP.services_line || '')}" placeholder="Gutter cleaning · Roof cleaning · …"></label>
        <p class="hint wide">The company name, phone, email and website at the top come from Your business.</p>
      </div>
      <div class="vb-actions" style="justify-content:flex-start"><button class="btn sm" type="button" id="lbSave">Save footer</button></div>
      <h3 style="margin-top:22px">Industries</h3>
      <div id="liList"></div>
      <div class="vb-actions" style="justify-content:flex-start"><button class="btn sm" type="button" id="liAdd">Add an industry</button></div>`;
    renderSigners(); renderIndustries();
    $('lbSave').onclick = async () => {
      const {error} = await sb.from('business_profile').update({company_no:$('lbNo').value.trim() || null, registered_office:$('lbOffice').value.trim() || null, services_line:$('lbSvc').value.trim() || null}).eq('id', 1);
      if(error){ flash('Not saved: ' + error.message); return; } loaded = 0; flash('Footer saved');
    };
    $('lsAdd').onclick = async () => { const {error} = await sb.from('letter_signers').insert({name:'New person', sort:SIGN.length + 1}); if(error){ flash(error.message); return; } await load(true); renderSigners(); };
    $('liAdd').onclick = async () => {
      const base = IND.find(x => x.key === 'commercial') || IND[0] || {letter_title:'Exterior cleaning for {company_possessive} properties', letter_body:'Write the letter here.', email_subject:'Exterior cleaning for {company}{introduced_by}', email_body:'{greeting}\n\n{referral}\n\nWrite the email here.\n\nKind regards,\n{signer_name}'};
      const key = 'ind_' + Date.now().toString(36);
      const {error} = await sb.from('letter_industries').insert({key, name:'New industry', account_kind:'com', letter_title:base.letter_title, letter_body:base.letter_body, email_subject:base.email_subject, email_body:base.email_body, sort:IND.length + 1, updated_by_name:ME && ME.name});
      if(error){ flash(error.message); return; } await load(true); renderIndustries(key); resetPage();
    };
  }
  const resetPage = () => { const v = view(); if(v){ v.dataset.built = ''; v.innerHTML = ''; } };
  function renderSigners(){
    const box = $('lsList'); if(!box) return;
    box.innerHTML = SIGN.map(s => `<div class="ls-row" data-ls="${s.id}" style="border-bottom:1px solid var(--line);padding:10px 0">
        <div class="fields">
          <label class="f">Name<input data-k="name" value="${esc(s.name)}"></label>
          <label class="f">Title <small>(optional)</small><input data-k="title" value="${esc(s.title || '')}" placeholder="e.g. Director"></label>
          <label class="f">Phone <small>(blank: business phone)</small><input data-k="phone" value="${esc(s.phone || '')}"></label>
          <label class="f">Email <small>(blank: business email)</small><input data-k="email" value="${esc(s.email || '')}"></label>
          <label class="ck"><input type="checkbox" data-k="active" ${s.active ? 'checked' : ''}> Can send letters</label>
        </div>
        <div style="display:flex;align-items:center;gap:12px;flex-wrap:wrap;margin-top:8px">
          <div style="width:200px;height:56px;border:1px dashed var(--line);border-radius:6px;display:flex;align-items:center;justify-content:center;background:#fff">${s.signature_png ? `<img alt="Signature" src="${s.signature_png}" style="max-width:190px;max-height:50px">` : '<small class="hint" style="margin:0">No signature</small>'}</div>
          <label class="btn sm" style="cursor:pointer">${s.signature_png ? 'Replace signature' : 'Upload signature'}<input type="file" accept="image/*" data-sig hidden></label>
          ${s.signature_png ? '<button class="btn sm" type="button" data-sigclear>Remove signature</button>' : ''}
          <button class="btn sm pri" type="button" data-lssave>Save</button>
          <button class="btn sm del" type="button" data-lsdel>Delete</button>
        </div>
      </div>`).join('') || '<p class="hint">Nobody yet. Add a person so letters have someone to come from.</p>';
    box.querySelectorAll('[data-ls]').forEach(row => {
      const id = row.dataset.ls, val = k => row.querySelector(`[data-k="${k}"]`);
      row.querySelector('[data-lssave]').onclick = async () => {
        const upd = {name:val('name').value.trim() || 'Unnamed', title:val('title').value.trim() || null, phone:val('phone').value.trim() || null, email:val('email').value.trim() || null, active:val('active').checked, updated_at:new Date().toISOString()};
        const {error} = await sb.from('letter_signers').update(upd).eq('id', id); if(error){ flash('Not saved: ' + error.message); return; }
        await load(true); renderSigners(); resetPage(); flash('Saved');
      };
      row.querySelector('[data-lsdel]').onclick = async () => { if(!confirm('Delete this person? Letters already sent are kept.')) return; const {error} = await sb.from('letter_signers').delete().eq('id', id); if(error){ flash(error.message); return; } await load(true); renderSigners(); resetPage(); };
      const clr = row.querySelector('[data-sigclear]');
      if(clr) clr.onclick = async () => { const {error} = await sb.from('letter_signers').update({signature_png:null}).eq('id', id); if(error){ flash(error.message); return; } await load(true); renderSigners(); resetPage(); };
      row.querySelector('[data-sig]').onchange = async e => {
        const file = e.target.files[0]; if(!file) return;
        try{ const png = await cleanSignature(file); const {error} = await sb.from('letter_signers').update({signature_png:png, updated_at:new Date().toISOString()}).eq('id', id); if(error) throw error;
          await load(true); renderSigners(); resetPage(); flash('Signature saved'); }
        catch(err){ flash('Could not use that picture: ' + (err.message || err)); }
      };
    });
  }
  // a photo or scan of a signature: lifts the ink off the paper onto a see-through background, in navy, trimmed
  async function cleanSignature(file){
    const img = await new Promise((ok, bad) => { const u = URL.createObjectURL(file), i = new Image(); i.onload = () => { URL.revokeObjectURL(u); ok(i); }; i.onerror = () => bad(new Error('not a picture this device can read')); i.src = u; });
    const sc = Math.min(1, 900 / img.width), w = Math.round(img.width * sc), h = Math.round(img.height * sc);
    const cv = document.createElement('canvas'); cv.width = w; cv.height = h; const cx = cv.getContext('2d'); cx.drawImage(img, 0, 0, w, h);
    const id = cx.getImageData(0, 0, w, h), px = id.data;
    let hasAlpha = false; for(let i = 3; i < px.length; i += 4) if(px[i] < 250){ hasAlpha = true; break; }
    // the paper's brightness: a bright percentile, so shadows on a photo don't count as ink
    const lum = []; for(let i = 0; i < px.length; i += 16) lum.push(.299 * px[i] + .587 * px[i+1] + .114 * px[i+2]); lum.sort((a, b) => a - b);
    const paper = lum[Math.floor(lum.length * .9)] || 255, cut = paper - 45;
    let x0 = w, y0 = h, x1 = -1, y1 = -1;
    for(let y = 0; y < h; y++) for(let x = 0; x < w; x++){
      const i = (y * w + x) * 4, l = .299 * px[i] + .587 * px[i+1] + .114 * px[i+2];
      let a = hasAlpha ? px[i+3] : Math.max(0, Math.min(255, (cut - l) * 4.5));
      px[i] = 22; px[i+1] = 24; px[i+2] = 48; px[i+3] = a;
      if(a > 60){ if(x < x0) x0 = x; if(x > x1) x1 = x; if(y < y0) y0 = y; if(y > y1) y1 = y; }
    }
    if(x1 < 0) throw new Error('no signature found in it');
    cx.putImageData(id, 0, 0);
    const pad = 6; x0 = Math.max(0, x0 - pad); y0 = Math.max(0, y0 - pad); x1 = Math.min(w - 1, x1 + pad); y1 = Math.min(h - 1, y1 + pad);
    const out = document.createElement('canvas'), ow = x1 - x0 + 1, oh = y1 - y0 + 1, k = Math.min(1, 600 / ow);
    out.width = Math.round(ow * k); out.height = Math.round(oh * k);
    out.getContext('2d').drawImage(cv, x0, y0, ow, oh, 0, 0, out.width, out.height);
    return out.toDataURL('image/png');
  }
  function renderIndustries(openKey){
    const box = $('liList'); if(!box) return;
    box.innerHTML = IND.map(x => `<details class="hist" data-li="${esc(x.key)}" ${openKey === x.key ? 'open' : ''} style="border-bottom:1px solid var(--line);padding:8px 0">
        <summary style="font-size:.95rem">${esc(x.name)}${x.active ? '' : ' <span class="tag">Off</span>'}</summary>
        <div class="fields one" style="margin-top:10px">
          <label class="f">Name<input data-k="name" value="${esc(x.name)}"></label>
          <label class="f">Opens a<select data-k="account_kind"><option value="com" ${x.account_kind === 'com' ? 'selected' : ''}>Commercial account</option><option value="res" ${x.account_kind === 'res' ? 'selected' : ''}>Residential account</option></select></label>
          <label class="f">Letter title<input data-k="letter_title" value="${esc(x.letter_title)}"></label>
          <label class="f">Letter<textarea data-k="letter_body" rows="16">${esc(x.letter_body)}</textarea></label>
          <label class="f">Email subject<input data-k="email_subject" value="${esc(x.email_subject)}"></label>
          <label class="f">Email<textarea data-k="email_body" rows="11">${esc(x.email_body)}</textarea></label>
          <label class="ck"><input type="checkbox" data-k="active" ${x.active ? 'checked' : ''}> Show on the Letters page</label>
        </div>
        <p class="hint">${x.updated_by_name ? `Last changed by ${esc(x.updated_by_name)}, ${new Date(x.updated_at).toLocaleDateString('en-GB')}.` : ''}</p>
        <div class="vb-actions" style="justify-content:flex-start"><button class="btn sm pri" type="button" data-lisave>Save</button><button class="btn sm del" type="button" data-lidel>Delete</button></div>
      </details>`).join('');
    box.querySelectorAll('[data-li]').forEach(d => {
      const key = d.dataset.li, val = k => d.querySelector(`[data-k="${k}"]`);
      d.querySelector('[data-lisave]').onclick = async () => {
        const upd = {name:val('name').value.trim() || 'Unnamed', account_kind:val('account_kind').value, letter_title:val('letter_title').value.trim(), letter_body:val('letter_body').value.trim(),
          email_subject:val('email_subject').value.trim(), email_body:val('email_body').value.trim(), active:val('active').checked, updated_at:new Date().toISOString(), updated_by_name:ME && ME.name};
        if(!upd.letter_title || !upd.letter_body || !upd.email_subject || !upd.email_body){ flash('Fill in the title, letter, subject and email'); return; }
        const {error} = await sb.from('letter_industries').update(upd).eq('key', key); if(error){ flash('Not saved: ' + error.message); return; }
        await load(true); renderIndustries(key); resetPage(); flash('Saved');
      };
      d.querySelector('[data-lidel]').onclick = async () => { if(!confirm('Delete this industry and its wording? Letters already sent are kept.')) return; const {error} = await sb.from('letter_industries').delete().eq('key', key); if(error){ flash(error.message); return; } await load(true); renderIndustries(); resetPage(); };
    });
  }

  return {onShow, renderAdmin, buildPdf};
})();
