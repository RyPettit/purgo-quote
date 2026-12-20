/* =====================================================================
   Purgō Jobs: the work we do for customers, window cleaning rounds and
   the diary.
   - A job is a service at a customer's address: a regular clean every N
     weeks, or a one-off. Each job knows when it's next due.
   - A round is a list of window cleaning jobs done in order on one day,
     every N weeks.
   - A visit is a booking of a job on a date in someone's calendar
     (Jamie's by default). Marking it done moves the job's next due date on.
   Visits are copied to Google Calendar (a calendar each for Jamie, Ryan and
   Benna) by the mail server function.
   Uses from purgo.js: $, esc, gbp, sb, ME, ROLE, show, flash, isNetErr, confirmInline, fmtPc
   ===================================================================== */
const JOBS = (()=>{
  const SVC = {windows:'Window cleaning', gutters:'Gutter clean', roof:'Roof clean', pressure:'Pressure washing', render:'Render soft wash', solar:'Solar panel clean', other:'Other'};
  const SVC_SHORT = {windows:'Windows', gutters:'Gutters', roof:'Roof', pressure:'Pressure wash', render:'Render', solar:'Solar panels', other:'Other'};
  const VST = {booked:'Booked', done:'Done', skipped:'Skipped', cancelled:'Cancelled'};
  const FREQS = [1,2,3,4,5,6,8,10,12,13,16,26,52];
  const GAP = 10;   // minutes allowed between jobs when a postcode can't be found
  // Drive time between two jobs, estimated from their postcodes (the Portal's built-in postcode list,
  // the road factor and average speed from Admin → rates) plus a few minutes to park and unload.
  function drive(a, b){
    const pa = normPc((a && a.postcode) || ''), pb = normPc((b && b.postcode) || '');
    if(pa && pa===pb) return {min:2, mi:0};
    const la = pcLoc(pa), lb = pcLoc(pb);
    if(!la || !lb) return {min:GAP, mi:null};
    const mi = haversine(la.lat, la.lng, lb.lat, lb.lng) * ((typeof R!=='undefined' && R.roadFactor) || 1.3);
    const mph = (typeof R!=='undefined' && R.avgMph) || 28;
    return {min: Math.max(5, Math.ceil((mi/mph*60 + 3)/5)*5), mi: Math.round(mi*10)/10};
  }
  // where a postcode is: the exact postcode, or the middle of its district (e.g. HU1) if it's not in the list
  const pcCentre = {};
  function pcLoc(p){
    if(!p || typeof lookupPc!=='function') return null;
    const l = lookupPc(p); if(l) return l;
    const o = p.slice(0, -3); if(o.length < 2 || typeof outward!=='function') return null;
    if(pcCentre[o]===undefined){ const m = outward(o), v = m ? Object.values(m) : []; pcCentre[o] = v.length ? {lat:v.reduce((t,x)=>t+x[0],0)/v.length, lng:v.reduce((t,x)=>t+x[1],0)/v.length} : null; }
    return pcCentre[o];
  }
  const driveTxt = d => d.mi===null ? `${d.min} min allowed (postcode not found)` : d.mi===0 ? 'Same postcode' : `≈ ${d.min} min drive · ${d.mi} mi`;
  const root = () => $('view-jobs');

  /* ---------- dates ---------- */
  const pad = n => String(n).padStart(2,'0');
  const ymd = d => `${d.getFullYear()}-${pad(d.getMonth()+1)}-${pad(d.getDate())}`;
  const pd = s => { const [y,m,d] = String(s).split('-').map(Number); return new Date(y, m-1, d); };
  const addDays = (s, n) => { const d = pd(s); d.setDate(d.getDate()+n); return ymd(d); };
  const today = () => ymd(new Date());
  const monday = s => { const d = pd(s); const k = (d.getDay()+6)%7; d.setDate(d.getDate()-k); return ymd(d); };
  const fmtDay = s => s ? pd(s).toLocaleDateString('en-GB', {weekday:'short', day:'numeric', month:'short'}) : '';
  const fmtDate = s => s ? pd(s).toLocaleDateString('en-GB', {day:'numeric', month:'short', year:'numeric'}) : '';
  const hm = t => t ? String(t).slice(0,5) : '';
  const addMin = (t, m) => { const [h, mi] = t.split(':').map(Number); const x = Math.min(h*60+mi+m, 23*60+59); return `${pad(Math.floor(x/60))}:${pad(x%60)}`; };
  const up5 = t => { const [h,m] = t.split(':').map(Number); const x = Math.min(Math.ceil((h*60+m)/5)*5, 23*60+55); return `${pad(Math.floor(x/60))}:${pad(x%60)}`; };
  const daysBetween = (a, b) => Math.round((pd(b)-pd(a))/864e5);
  const freqLabel = (f, m) => m ? 'Monthly' : f ? (f===1 ? 'Every week' : `Every ${f} weeks`) : 'One-off';
  const freqVal = x => x.monthly ? 'm' : (x.frequency_weeks || '');
  const readFreq = v => v==='m' ? {monthly:true, frequency_weeks:null} : {monthly:false, frequency_weeks:+v||null};
  function dueText(j){
    if(!j.next_due) return j.status==='ended' ? 'Finished' : 'Any time';
    const d = daysBetween(today(), j.next_due);
    return d < 0 ? `${-d} day${d===-1?'':'s'} overdue` : d===0 ? 'Due today' : `Due ${fmtDate(j.next_due)}`;
  }

  /* ---------- data ---------- */
  let cals = [], rounds = [], jobs = [], roundDates = [], booked = new Map(), loaded = false, err = '';
  let sub = 'week', week = monday(today()), calF = '', q = '', showEnded = false, horizon = 14;
  let visits = [], openRound = null, roundForm = false, sel = new Set(), moving = null, addDay = null, addLast = null;
  let spread = null;   // the 'spread over days' planner on To book: settings, and the plan once made
  let blocks = [], blockForm = null, blockClash = null;
  let dMode = (LS.get('purgoDiaryMode', 'list')==='grid') ? 'grid' : 'list', gapPick = null;   // diary: list or week grid; a gap picked to book into
  let dHours = Object.assign({from:'08:30', to:'16:30', weekend:false}, LS.get('purgoDiaryHours', {}) || {});   // time blocked off in people's diaries (holidays, days off, regular commitments)

  async function loadBase(){
    const [c, r, j, b, rd] = await Promise.all([
      sb.from('staff_calendars').select('*').eq('active', true).order('sort'),
      sb.from('rounds').select('*').order('sort').order('name'),
      sb.from('jobs').select('*,accounts(id,name,account_no,phone)').order('created_at').limit(10000),
      sb.from('visits').select('job_id,date').eq('status','booked').gte('date', today()).limit(10000),
      sb.from('round_dates').select('*').gte('date', today()).order('date').limit(5000)
    ]);
    for(const x of [c,r,j,b,rd]) if(x.error) throw x.error;
    cals = c.data; rounds = r.data; jobs = j.data; roundDates = rd.data;
    { const bl = await sb.from('diary_blocks').select('*').order('start_date').limit(2000); blocks = bl.error ? [] : bl.data; }
    booked = new Map(); b.data.forEach(v=>{ const e = booked.get(v.job_id); if(!e || v.date < e) booked.set(v.job_id, v.date); });
    loaded = true; err = '';
  }
  async function loadWeek(){
    const {data, error} = await sb.from('visits').select('*,jobs(id,job_no,service,title,line,postcode,price,round_id,notes),accounts(id,name,phone,account_no)')
      .gte('date', week).lte('date', addDays(week, 6)).neq('status','cancelled').order('date').order('start_time', {nullsFirst:false}).limit(2000);
    if(error) throw error;
    visits = data;
  }
  const calById = id => cals.find(c=>c.id===id);
  const defCal = () => cals.find(c=>c.is_default) || cals[0];
  const calName = id => (calById(id)||{}).name || '';
  const calDot = id => { const c = calById(id); return c ? `<i class="jb-dot" style="background:${esc(c.colour||'#888')}" title="${esc(c.name)}"></i>` : ''; };
  const calOpts = (id, blank) => (blank ? `<option value="">${esc(blank)}</option>` : '') + cals.map(c=>`<option value="${c.id}" ${c.id===id?'selected':''}>${esc(c.name)}${c.is_default?' (default)':''}</option>`).join('');
  const roundOpts = id => `<option value="">Not on a round</option>` + rounds.filter(r=>r.active || r.id===id).map(r=>`<option value="${r.id}" ${r.id===id?'selected':''}>${esc(r.name)}</option>`).join('');
  const freqOpts = (x, noOne) => { const v = String(freqVal(x)), f = x.frequency_weeks;
    return (noOne ? '' : `<option value="" ${v===''?'selected':''}>One-off (ad hoc)</option>`) + `<option value="m" ${v==='m'?'selected':''}>Monthly</option>` +
      [...new Set([...FREQS, ...(f?[f]:[])])].sort((a,b)=>a-b).map(n=>`<option value="${n}" ${v===String(n)?'selected':''}>${freqLabel(n)}</option>`).join(''); };
  const where = j => [j.line, j.postcode].filter(Boolean).join(', ');

  // tell the server to copy changed bookings to Google Calendar (quietly; the server also does it every couple of minutes)
  let kickT = null;
  function kick(){ clearTimeout(kickT); kickT = setTimeout(()=>{ if(typeof MAIL!=='undefined' && MAIL.fn) MAIL.fn({action:'calendar_sync'}).catch(()=>{}); }, 1200); }
  // time off goes to Google Calendar through its own server function
  function kickBlocks(){ setTimeout(()=>{ sb.functions.invoke('calendar-blocks', {body:{}}).catch(()=>{}); }, 800); }

  // book jobs on a date, one after another from a start time (or all day if no time)
  async function book(list, date, calId, start, extra){
    if(!list.length) return 0;
    let t = start || null;
    const rows = list.map(j=>{
      const r = {job_id:j.id, account_id:j.account_id, date, start_time:t, duration_min:j.duration_min||30, calendar_id:calId || j.calendar_id || (defCal()||{}).id || null, price:extra ? 0 : j.price, extra:!!extra, created_by_name:ME.name};
      return r;
    });
    if(t) for(let i=1;i<rows.length;i++) rows[i].start_time = up5(addMin(rows[i-1].start_time, (list[i-1].duration_min||30) + drive(list[i-1], list[i]).min));
    const {error} = await sb.from('visits').insert(rows);
    if(error) throw error;
    kick();
    return rows.length;
  }
  async function setVisit(id, patch){
    const {error} = await sb.from('visits').update(patch).eq('id', id);
    if(error) throw error;
    kick();
  }
  const doneP = () => ({status:'done', done_at:new Date().toISOString(), done_by_name:ME.name});

  /* ---------- the Jobs page ---------- */
  async function onShow(){
    root().innerHTML = `<section class="card"><p class="hint">Loading…</p></section>`;
    try{ await loadBase(); if(!planned){ await planAll(); await loadBase(); } if(sub==='week') await loadWeek(); }
    catch(e){ err = isNetErr(e) ? 'Could not reach the server. Check your connection.' : 'Could not load jobs: ' + (e.message||e); }
    render();
  }
  async function refresh(){ try{ await loadBase(); if(sub==='week') await loadWeek(); }catch(e){ flash('Could not refresh: ' + (e.message||e)); } render(); }

  function render(){
    if(root().hidden) return;
    const due = dueJobs();
    const tabs = [['week','Diary'],['due',`To book (${due.length})`],['rounds',`Rounds (${rounds.filter(r=>r.active).length})`],['all',`All jobs (${jobs.filter(j=>j.status!=='ended').length})`],['off','Time off']];
    root().innerHTML = `
      <div class="viewbar"><div><h2 class="vtitle">Jobs</h2><p class="sub">${jobs.filter(j=>j.status==='active').length} active job${jobs.filter(j=>j.status==='active').length===1?'':'s'} · ${due.length} to book in the next ${horizon} days</p></div>
        <div class="vb-actions"><button class="btn" type="button" id="jbRefresh">Refresh</button></div></div>
      ${err ? `<p class="note b">${esc(err)}</p>` : ''}
      <div class="pf-rtabs ac-tabs">${tabs.map(([k,v])=>`<button type="button" data-jtab="${k}" class="${sub===k?'on':''}">${v}</button>`).join('')}</div>
      <div id="jbBody">${({week:viewWeek, due:viewDue, rounds:viewRounds, all:viewAll, off:viewOff}[sub])()}</div>`;
    $('jbRefresh').onclick = refresh;
    root().querySelectorAll('[data-jtab]').forEach(b=> b.onclick = async ()=>{ sub = b.dataset.jtab; openRound = null; sel.clear(); moving = null; if(sub==='week'){ try{ await loadWeek(); }catch(e){} } render(); });
    root().querySelectorAll('[data-goacc]').forEach(b=> b.addEventListener('click', ()=> goJobsTab(b.dataset.goacc), true));
    ({week:wireWeek, due:wireDue, rounds:wireRounds, all:wireAll, off:wireOff}[sub])();
  }
  function goJobsTab(accId){ try{ sessionStorage.setItem('acTab', JSON.stringify({id:accId, tab:'jobs'})); }catch(e){} }

  /* ---------- Diary (week) ---------- */
  function visitRow(v){
    const j = v.jobs || {}, a = v.accounts || {};
    const isMove = moving===v.id;
    return `<div class="jb-v ${v.status}">
      <div class="jb-t">${v.start_time ? hm(v.start_time) : 'Any time'}</div>
      <div class="m">${calDot(v.calendar_id)}<b><button class="linkbtn" type="button" data-goacc="${a.id}">${esc(a.name||'')}</button></b>${v.round_date_id && !v.detached ? ` <span class="jb-rtag">${esc((rounds.find(r=>r.id===j.round_id)||{}).name||'Round')} round</span>` : ''}
        <small>${esc(SVC_SHORT[j.service]||'')}${j.title?' · '+esc(j.title):''} · ${esc(where(j))}</small>
        ${j.notes ? `<small>Access: ${esc(j.notes)}</small>` : ''}${v.notes ? `<small>Note: ${esc(v.notes)}</small>` : ''}
        ${v.gcal_error ? `<small class="jb-err">Calendar: ${esc(v.gcal_error)}</small>` : ''}</div>
      <div class="v">${gbp(+(v.price ?? j.price) || 0)}${+v.surcharge>0?`<small>incl. ${gbp(+v.surcharge)} first clean</small>`:''}${+v.discount>0?`<small>less ${gbp(+v.discount)} discount</small>`:''}${v.status!=='booked' ? `<small class="pill ${v.status==='done'?'accepted':'declined'}">${VST[v.status]}</small>` : ''}</div>
      <div class="qacts">${v.status==='booked' ? `<button class="btn sm pri" type="button" data-vdone="${v.id}">Done</button><button class="btn sm" type="button" data-vmove="${v.id}">Move</button><button class="btn sm" type="button" data-vskip="${v.id}">Skip</button>`
        : `<button class="btn sm" type="button" data-vundo="${v.id}">Undo</button>`}</div>
      ${isMove ? `<div class="fields jb-move wide">
        <label class="f">Date<input type="date" id="mvDate" value="${v.date}"></label>
        <label class="f">Time<input type="time" id="mvTime" value="${hm(v.start_time)}"></label>
        <label class="f">Calendar<select id="mvCal">${calOpts(v.calendar_id)}</select></label>
        <label class="f">Note<input id="mvNote" value="${esc(v.notes||'')}" placeholder="for whoever does it"></label>
        <div class="vb-actions wide"><button class="btn sm del" type="button" id="mvDel">Cancel booking</button><button class="btn sm" type="button" id="mvCancel">Close</button><button class="btn sm pri" type="button" id="mvSave">Save</button></div></div>` : ''}
    </div>`;
  }
  // the day's bookings with the drive between each pair of timed jobs (and a warning if the gap is too short)
  const minsOf = t => { const [h,m] = hm(t).split(':').map(Number); return h*60+m; };
  function dayRows(dv){
    let out = '', prev = null;
    for(const v of dv){
      if(prev && prev.start_time && v.start_time){
        const d = drive(prev.jobs, v.jobs), gap = minsOf(v.start_time) - (minsOf(prev.start_time) + (prev.duration_min||30));
        out += `<div class="jb-drive ${gap < d.min ? 'short' : ''}">🚐 ${esc(driveTxt(d))}${gap < d.min ? ` · only ${Math.max(gap,0)} min between jobs` : ''}</div>`;
      }
      out += visitRow(v); prev = v;
    }
    return out;
  }
  // re-space a day's bookings: same order and first start time, each job's length plus the drive to the next
  async function retimeDay(d){
    const dv = visits.filter(v=>v.date===d && v.start_time && v.status!=='cancelled' && (!calF || v.calendar_id===calF)).sort((a,b)=>a.start_time.localeCompare(b.start_time));
    let changed = 0;
    for(let i=1;i<dv.length;i++){
      const p = dv[i-1], v = dv[i];
      const want = up5(addMin(hm(p.start_time), (p.duration_min||30) + drive(p.jobs, v.jobs).min));
      if(v.status==='booked' && hm(v.start_time)!==want){ await setVisit(v.id, {start_time:want}); v.start_time = want; changed++; }
    }
    return changed;
  }
  function viewWeek(){
    const days = [...Array(7)].map((_,i)=>addDays(week, i));
    const vs = visits.filter(v=>!calF || v.calendar_id===calF);
    const tot = vs.filter(v=>v.status!=='skipped').reduce((s,v)=>s+(+(v.price ?? (v.jobs||{}).price)||0),0);
    return `<section class="card">
      <div class="jb-weekbar"><button class="btn sm" type="button" id="wkPrev">‹</button><b>${fmtDate(week)} – ${fmtDate(addDays(week,6))}</b><button class="btn sm" type="button" id="wkNext">›</button><button class="btn sm" type="button" id="wkToday">This week</button>
        <span class="jb-chips"><button type="button" class="chip ${!calF?'on':''}" data-calf="">Everyone</button>${cals.map(c=>`<button type="button" class="chip ${calF===c.id?'on':''}" data-calf="${c.id}">${calDot(c.id)}${esc(c.name)}</button>`).join('')}</span></div>
      <div class="jb-weekbar"><span class="hint" style="margin:0">${vs.length} booking${vs.length===1?'':'s'} · ${gbp(tot)}</span>
        <span class="seg dg-mode"><button type="button" data-dmode="list" class="${dMode==='list'?'on':''}">List</button><button type="button" data-dmode="grid" class="${dMode==='grid'?'on':''}">Week grid</button></span></div>
      ${dMode==='grid' ? gridHTML(days, vs) : days.map(d=>{ const dv = vs.filter(v=>v.date===d); const isT = d===today();
        return `<div class="jb-day ${isT?'today':''}"><div class="jb-dh"><b>${fmtDay(d)}${isT?' · Today':''}</b><small>${dv.length ? `${dv.length} · ${gbp(dv.filter(v=>v.status!=='skipped').reduce((s,v)=>s+(+(v.price ?? (v.jobs||{}).price)||0),0))}` : ''}</small>
          <span class="jb-dha">${dv.filter(v=>v.start_time && v.status==='booked').length>1 ? `<button class="btn sm" type="button" data-retime="${d}" title="Space the day out with drive times">Re-time</button>` : ''}${dv.some(v=>v.status==='booked') && d<=today() ? `<button class="btn sm" type="button" data-daydone="${d}">All done</button>` : ''}${d>=today() ? `<button class="btn sm" type="button" data-addday="${d}">+ Add</button>` : ''}</span></div>
          ${addDay===d ? addForm(d, dv) : ''}
          ${(()=>{ const bl = blocksOn(d, calF||null); return bl.length ? `<div class="jb-offs">${bl.map(x=>`<span class="jb-off">${calDot(x.b.calendar_id)}⛔ ${esc(calName(x.b.calendar_id))} · ${esc(blockTxt(x))}</span>`).join('')}</div>` : ''; })()}
          ${dv.length ? dayRows(dv) : '<p class="hint jb-none">Nothing booked</p>'}</div>`; }).join('')}
    </section>`;
  }

  /* ---------- Diary: week grid, with the free gaps in each person's day ----------
     Each day has a column per person (or just the person picked). Booked visits are blocks at their time,
     time off is greyed out, and the free time between them inside the working hours is shown as a gap
     with its length. Tap a gap to book a job into it. Visits with no time ("Any time") sit at the top
     of the day and aren't placed. Drive time between jobs isn't taken off the gaps. */
  const fmtLen = m => { m = Math.round(m); const h = Math.floor(m/60), r = m%60; return h ? `${h}h${r ? ' ' + r + 'm' : ''}` : `${r}m`; };
  const tOf = m => `${pad(Math.floor(m/60))}:${pad(m%60)}`;
  const calOfV = v => v.calendar_id || (defCal()||{}).id || '';
  const MIN_GAP = 15;
  function dayLanes(){ return calF ? [calF] : (cals.length ? cals.map(c=>c.id) : ['']); }
  function gapsOf(d, cal, vs){
    const from = toMin(dHours.from), to = toMin(dHours.to);
    if(BANK_HOLS[d]) return {gaps:[], busy:[], travel:[], free:0, hol:BANK_HOLS[d]};
    const mine = vs.filter(v=>v.date===d && calOfV(v)===cal && v.start_time && !['skipped','cancelled'].includes(v.status)).sort((a,b)=>minsOf(a.start_time)-minsOf(b.start_time));
    const busy = mine.map(v=>[minsOf(v.start_time), minsOf(v.start_time) + (v.duration_min||30)]);
    // travel between one job and the next (estimated from the postcodes), straight after the first one finishes
    const travel = [];
    for(let i=1;i<mine.length;i++){
      const p = mine[i-1], v = mine[i], end = minsOf(p.start_time) + (p.duration_min||30), next = minsOf(v.start_time), dr = drive(p.jobs, v.jobs);
      if(next < end || !(dr.min > 0)) continue;              // overlapping bookings, or no estimate
      travel.push({s:end, need:dr.min, room:next - end, txt:driveTxt(dr)});
      busy.push([end, Math.min(end + dr.min, next)]);
    }
    blocksOn(d, cal).forEach(x=> busy.push([x.from, x.to]));
    busy.sort((a,b)=>a[0]-b[0]);
    const gaps = []; let at = from;
    for(const [s,e] of busy){ if(s > at && Math.min(s, to) - at >= MIN_GAP) gaps.push([at, Math.min(s, to)]); at = Math.max(at, e); if(at >= to) break; }
    if(to - at >= MIN_GAP) gaps.push([at, to]);
    return {gaps, busy, travel, free:gaps.reduce((s,g)=>s+g[1]-g[0],0), hol:''};
  }
  function gridHTML(days, vs){
    const show = days.filter(d=>{ const wd = pd(d).getDay(); return dHours.weekend || (wd>0 && wd<6) || vs.some(v=>v.date===d); });
    const lanes = dayLanes();
    let from = toMin(dHours.from), to = toMin(dHours.to);
    // stretch the view to fit anything booked outside the working hours
    vs.forEach(v=>{ if(v.start_time && show.includes(v.date)){ const s = minsOf(v.start_time); from = Math.min(from, Math.floor(s/60)*60); to = Math.max(to, Math.ceil((s+(v.duration_min||30))/60)*60); } });
    const PX = 1.1, H = (to-from)*PX, y = m => (m-from)*PX;
    const hours = []; for(let h=Math.ceil(from/60)*60; h<=to; h+=60) hours.push(h);
    // free time per person for the week
    const tot = {}; lanes.forEach(c=> tot[c] = {free:0, gaps:0, big:0});
    // the summary counts the days still to come (today on); a week that's over counts all its days
    const ahead = show.some(d=>d>=today()), counts = d => !ahead || d>=today();
    const cols = show.map(d=>{
      const isT = d===today();
      const laneHtml = lanes.map(cal=>{
        const g = gapsOf(d, cal, vs), mine = vs.filter(v=>v.date===d && calOfV(v)===cal);
        if(counts(d)){ tot[cal].free += g.free; tot[cal].gaps += g.gaps.length; g.gaps.forEach(x=>{ tot[cal].big = Math.max(tot[cal].big, x[1]-x[0]); }); }
        const anyTime = mine.filter(v=>!v.start_time && v.status!=='skipped');
        const past = d < today();
        return `<div class="dg-lane" style="height:${H}px">
          ${hours.map(h=>`<i class="dg-hr" style="top:${y(h)}px"></i>`).join('')}
          ${g.hol ? `<div class="dg-off" style="top:0;height:${H}px">${esc(g.hol)}</div>` : ''}
          ${blocksOn(d, cal).map(x=>{ const s = Math.max(x.from, from), e = Math.min(x.to, to); return e>s ? `<div class="dg-off" style="top:${y(s)}px;height:${(e-s)*PX}px">⛔ ${esc(x.title)}</div>` : ''; }).join('')}
          ${g.gaps.map(([s,e])=>`<button type="button" class="dg-gap ${e-s>=120?'big':''} ${past?'past':''}" style="top:${y(s)}px;height:${(e-s)*PX}px" ${past?'disabled':''} data-gap="${d}|${cal}|${tOf(s)}" title="Free ${tOf(s)}–${tOf(e)}${past?'':': tap to book a job in'}">
            <b>${fmtLen(e-s)} free</b>${(e-s)*PX >= 34 ? `<small>${tOf(s)}–${tOf(e)}</small>` : ''}</button>`).join('')}
          ${g.travel.map(t=>{ const short = t.room < t.need; const h = Math.max(Math.min(t.need, Math.max(t.room, 0))*PX, 14);
            return `<div class="dg-tr ${short?'short':''}" style="top:${y(t.s)}px;height:${h}px" title="Travel: ${esc(t.txt)}${short ? ` · only ${t.room} min before the next job` : ''}">🚐 Travel ${fmtLen(t.need)}${short ? ` · only ${t.room}m` : ''}</div>`; }).join('')}
          ${mine.filter(v=>v.start_time).map(v=>{ const s = minsOf(v.start_time), len = v.duration_min||30, c = calById(calOfV(v)), j = v.jobs||{}, a = v.accounts||{};
            return `<div class="dg-v ${v.status}" style="top:${y(s)}px;height:${Math.max(len*PX, 18)}px;border-left-color:${esc((c&&c.colour)||'#326986')}" title="${esc(hm(v.start_time))} ${esc(a.name||'')} · ${esc(SVC_SHORT[j.service]||'')} · ${fmtLen(len)}">
              <b>${hm(v.start_time)} ${esc(a.name||'')}</b>${len*PX >= 30 ? `<small>${esc(SVC_SHORT[j.service]||'')}${j.postcode?' · '+esc(j.postcode):''} · ${fmtLen(len)}</small>` : ''}</div>`; }).join('')}
          ${anyTime.length ? `<div class="dg-any">${anyTime.length} any-time job${anyTime.length>1?'s':''} · ${fmtLen(anyTime.reduce((s,v)=>s+(v.duration_min||30),0))}</div>` : ''}
        </div>`;
      }).join('');
      return `<div class="dg-day ${isT?'today':''}"><div class="dg-dh"><b>${fmtDay(d)}${isT?' · Today':''}</b>${lanes.length>1 ? `<div class="dg-lh">${lanes.map(c=>`<span>${calDot(c)}${esc(calName(c)||'')}</span>`).join('')}</div>` : ''}</div>
        <div class="dg-lanes">${laneHtml}</div></div>`;
    }).join('');
    const pick = gapPick && addDay===gapPick.d;
    return `<div class="dg-set">
        <label class="f">Working day from<input type="time" id="dgFrom" value="${esc(dHours.from)}"></label>
        <label class="f">to<input type="time" id="dgTo" value="${esc(dHours.to)}"></label>
        <label class="ck"><input type="checkbox" id="dgWknd" ${dHours.weekend?'checked':''}> Show weekends</label></div>
      <div class="dg-sum">${lanes.map(c=>`<div class="dg-sp">${calDot(c)}<b>${esc(calName(c)||'Diary')}</b><span>${fmtLen(tot[c].free)} free ${!ahead ? 'that week' : show.some(d=>d<today()) ? 'for the rest of this week' : 'this week'}</span><small>${tot[c].gaps} gap${tot[c].gaps===1?'':'s'}${tot[c].big ? ` · longest ${fmtLen(tot[c].big)}` : ''}</small></div>`).join('')}</div>
      ${pick ? `<div class="dg-pick"><b>Book into ${esc(calName(gapPick.cal)||'the diary')}'s gap on ${esc(fmtDay(gapPick.d))} at ${esc(gapPick.t)}</b>${addForm(gapPick.d, vs.filter(v=>v.date===gapPick.d))}</div>` : ''}
      <div class="dg-wrap"><div class="dg">
        <div class="dg-axis"><div class="dg-dh"></div>${lanes.length>1 ? '' : ''}<div class="dg-axis-b" style="height:${H}px">${hours.map(h=>`<span style="top:${y(h)}px">${tOf(h)}</span>`).join('')}</div></div>
        ${cols}
      </div></div>
      <p class="hint">Free time is inside the working hours above, between bookings and time off. Travel between jobs is estimated from the postcodes and taken off the free time. Gaps under ${MIN_GAP} minutes aren't shown. Tap a gap to book a job into it.</p>`;
  }
  function wireGrid(){
    root().querySelectorAll('[data-dmode]').forEach(b=> b.onclick = ()=>{ dMode = b.dataset.dmode; LS.set('purgoDiaryMode', dMode); gapPick = null; addDay = null; render(); });
    const save = ()=>{ LS.set('purgoDiaryHours', dHours); render(); };
    if($('dgFrom')){
      $('dgFrom').onchange = e=>{ if(e.target.value && e.target.value < dHours.to){ dHours.from = e.target.value; save(); } else e.target.value = dHours.from; };
      $('dgTo').onchange = e=>{ if(e.target.value && e.target.value > dHours.from){ dHours.to = e.target.value; save(); } else e.target.value = dHours.to; };
      $('dgWknd').onchange = e=>{ dHours.weekend = e.target.checked; save(); };
    }
    root().querySelectorAll('[data-gap]').forEach(b=> b.onclick = ()=>{
      const [d, cal, t] = b.dataset.gap.split('|');
      gapPick = {d, cal, t}; addDay = d; moving = null; render();
      setTimeout(()=>{ const e = root().querySelector('.dg-pick'); if(e) e.scrollIntoView({behavior:'smooth', block:'center'}); }, 30);
    });
  }
  // fill a day: pick any unbooked job (ad hoc first, then anything due soonest)
  function addForm(d, dv){
    const free = jobs.filter(j=>j.status==='active' && !booked.has(j.id))
      .sort((a,b)=> (!!a.round_id - !!b.round_id) || (a.next_due||'0000').localeCompare(b.next_due||'0000'));
    const last = dv.filter(v=>v.start_time && v.status!=='cancelled').sort((a,b)=>a.start_time.localeCompare(b.start_time)).pop();
    const gp = gapPick && gapPick.d===d ? gapPick : null;
    const t = gp ? gp.t : last ? up5(addMin(hm(last.start_time), (last.duration_min||30) + GAP)) : '08:30';
    addLast = gp ? null : (last || null);
    return `<div class="fields jb-move">
      <label class="f wide">Job to add<select id="adJob"><option value="">${free.length ? 'Choose a job…' : 'Nothing waiting to be booked'}</option>${free.map(j=>`<option value="${j.id}">${esc((j.accounts||{}).name||'')} – ${esc(SVC_SHORT[j.service])} · ${esc(j.postcode||j.line||'')} · ${gbp(+j.price||0)}${j.round_id?' (round)':''} · ${esc(dueText(j))}</option>`).join('')}</select></label>
      <label class="f">Time<input type="time" id="adTime" value="${t}"><small class="hint" id="adDrive">${gp ? 'The start of the gap' : last ? 'Straight after the last job, plus the drive' : ''}</small></label>
      <label class="f">Calendar<select id="adCal">${calOpts(gp && gp.cal ? gp.cal : (defCal()||{}).id, 'The job\'s own calendar')}</select></label>
      <div class="vb-actions wide"><button class="btn sm" type="button" id="adCancel">Close</button><button class="btn sm pri" type="button" id="adGo">Add to ${esc(fmtDay(d))}</button></div></div>`;
  }
  function wireWeek(){
    wireGrid();
    root().querySelectorAll('[data-retime]').forEach(b=> b.onclick = async ()=>{ b.disabled = true;
      try{ const n = await retimeDay(b.dataset.retime); flash(n ? `${n} booking${n===1?'':'s'} re-timed with drive times` : 'Times already allow for driving'); }catch(e){ flash(e.message); }
      await loadWeek(); render(); });
    root().querySelectorAll('[data-addday]').forEach(b=> b.onclick = ()=>{ addDay = addDay===b.dataset.addday ? null : b.dataset.addday; moving = null; render(); });
    if($('adGo')){
      $('adCancel').onclick = ()=>{ addDay = null; gapPick = null; render(); };
      $('adJob').onchange = ()=>{ const j = jobs.find(x=>x.id===$('adJob').value); if(!j || !addLast) return;
        const d = drive(addLast.jobs, j); $('adTime').value = up5(addMin(hm(addLast.start_time), (addLast.duration_min||30) + d.min)); $('adDrive').textContent = driveTxt(d) + ' from the last job'; };
      $('adGo').onclick = async ()=>{ const j = jobs.find(x=>x.id===$('adJob').value); if(!j){ flash('Choose a job'); return; }
        $('adGo').disabled = true;
        try{ await book([j], addDay, $('adCal').value, $('adTime').value); flash(`Added to ${fmtDay(addDay)}`); }catch(e){ flash('Could not book: ' + e.message); }
        addDay = null; gapPick = null; await loadWeek(); await loadBase(); render(); };
    }
    const go = async w=>{ week = w; moving = null; addDay = null; try{ await loadWeek(); }catch(e){ flash(e.message); } render(); };
    $('wkPrev').onclick = ()=> go(addDays(week,-7)); $('wkNext').onclick = ()=> go(addDays(week,7)); $('wkToday').onclick = ()=> go(monday(today()));
    root().querySelectorAll('[data-calf]').forEach(b=> b.onclick = ()=>{ calF = b.dataset.calf; render(); });
    wireVisitActions(async ()=>{ await loadWeek(); await loadBase(); render(); });
    root().querySelectorAll('[data-daydone]').forEach(b=> b.onclick = async ()=>{
      const ids = visits.filter(v=>v.date===b.dataset.daydone && v.status==='booked' && (!calF || v.calendar_id===calF)).map(v=>v.id);
      if(!confirmInline('dd'+b.dataset.daydone, `Press again to mark all ${ids.length} as done`)) return;
      try{ for(const id of ids) await setVisit(id, doneP()); flash(`${ids.length} marked done`); }catch(e){ flash(e.message); }
      await loadWeek(); await loadBase(); render();
    });
  }
  // Done / Skip / Move / Undo buttons on visit rows (diary and account page)
  function wireVisitActions(after, scope){
    const el = scope || root();
    el.querySelectorAll('[data-vdone]').forEach(b=> b.onclick = async ()=>{ b.disabled = true; try{ await setVisit(b.dataset.vdone, doneP()); flash('Done – next one is due on the job'); }catch(e){ flash(e.message); } await after(); });
    el.querySelectorAll('[data-vskip]').forEach(b=> b.onclick = async ()=>{ if(!confirmInline('sk'+b.dataset.vskip, 'Press Skip again: it won\'t be done this time and the next clean is due one cycle on')) return; try{ await setVisit(b.dataset.vskip, {status:'skipped'}); }catch(e){ flash(e.message); } await after(); });
    el.querySelectorAll('[data-vundo]').forEach(b=> b.onclick = async ()=>{ try{ await setVisit(b.dataset.vundo, {status:'booked', done_at:null, done_by_name:null}); flash('Back to booked. Check the job\'s next due date.'); }catch(e){ flash(e.message); } await after(); });
    el.querySelectorAll('[data-vmove]').forEach(b=> b.onclick = ()=>{ moving = moving===b.dataset.vmove ? null : b.dataset.vmove; after(true); });
    if(el.querySelector('#mvSave')){
      $('mvCancel').onclick = ()=>{ moving = null; after(true); };
      $('mvSave').onclick = async ()=>{ const ov = visits.find(x=>x.id===moving) || accVisits.find(x=>x.id===moving) || {};
        const extra = ov.round_date_id && $('mvDate').value !== ov.date ? {detached:true} : {};
        try{ await setVisit(moving, {...extra, date:$('mvDate').value, start_time:$('mvTime').value||null, calendar_id:$('mvCal').value||null, notes:$('mvNote').value.trim()||null}); flash('Booking moved'); moving = null; }catch(e){ flash(e.message); } await after(); };
      $('mvDel').onclick = async ()=>{ if(!confirmInline('mvd', 'Press again to cancel this booking (the job stays due)')) return; try{ await setVisit(moving, {status:'cancelled'}); moving = null; flash('Booking cancelled'); }catch(e){ flash(e.message); } await after(); };
    }
  }

  /* ---------- To book (due jobs with nothing booked) ---------- */
  function dueJobs(){
    const lim = addDays(today(), horizon);
    return jobs.filter(j=>j.status==='active' && (!j.next_due || j.next_due <= lim) && !booked.has(j.id));
  }
  function jobLine(j, check){
    const r = rounds.find(x=>x.id===j.round_id);
    const od = j.next_due && j.next_due < today();
    return `<label class="jb-j ${check && sel.has(j.id)?'on':''}">${check ? `<input type="checkbox" data-sel="${j.id}" ${sel.has(j.id)?'checked':''}>` : ''}
      <span class="m"><b>${esc((j.accounts||{}).name||'')}</b><small>${esc(SVC_SHORT[j.service])}${j.title?' · '+esc(j.title):''} · ${esc(where(j))}</small><small>${freqLabel(j.frequency_weeks, j.monthly)}${r?' · '+esc(r.name):''} · ${calDot(j.calendar_id)}${esc(calName(j.calendar_id)||calName((defCal()||{}).id))}</small></span>
      <span class="v">${gbp(+j.price||0)}<small class="${od?'jb-od':''}">${dueText(j)}</small></span></label>`;
  }
  function viewDue(){
    const due = dueJobs().sort((a,b)=> (a.next_due||'9999').localeCompare(b.next_due||'9999'));
    const groups = [];
    rounds.forEach(r=>{ const l = due.filter(j=>j.round_id===r.id).sort((a,b)=>(a.round_order??1e9)-(b.round_order??1e9)); if(l.length) groups.push([r.name, l, r]); });
    const loose = due.filter(j=>!j.round_id || !rounds.some(r=>r.id===j.round_id)); if(loose.length) groups.push(['Ad hoc jobs (not on a round)', loose, null]);
    const selJobs = due.filter(j=>sel.has(j.id));
    return `<section class="card">
      <div class="jb-weekbar"><span>Due in the next</span><select id="dueH">${[7,14,21,28,42,56].map(n=>`<option value="${n}" ${horizon===n?'selected':''}>${n} days</option>`).join('')}</select><span class="hint">(plus overdue, and ad hoc jobs with no date) with nothing booked yet</span></div>
      ${groups.length ? groups.map(([name, l, r])=>`<div class="jb-grp"><div class="jb-dh"><b>${esc(name)}</b><small>${l.length} · ${gbp(l.reduce((s,j)=>s+(+j.price||0),0))}</small><button class="linkbtn" type="button" data-selall="${r?r.id:'none'}">Select all</button></div>${l.map(j=>jobLine(j, true)).join('')}</div>`).join('')
        : `<p class="hint">Nothing to book. Jobs show here when they're coming due, or straight away for ad hoc jobs, until they're booked.</p>`}
    </section>
    ${selJobs.length ? `<section class="card jb-bookbar"><h2>Book ${selJobs.length} job${selJobs.length===1?'':'s'} · ${gbp(selJobs.reduce((s,j)=>s+(+j.price||0),0))}</h2>
      <div class="fields">
        <label class="f">Date<input type="date" id="bkDate" value="${addDays(today(),1)}"></label>
        <label class="f">Start time<input type="time" id="bkTime" value="08:30"></label>
        <label class="f">Calendar<select id="bkCal">${calOpts((defCal()||{}).id, 'Each job\'s own calendar')}</select></label>
      </div><p class="hint">Booked in the order shown: each job's length, then the drive to the next (estimated from the postcodes). Clear the start time to book them as all-day.</p>
      <div class="vb-actions"><button class="btn" type="button" id="bkClear">Clear</button><button class="btn" type="button" id="spOpen">Spread over days…</button><button class="btn pri" type="button" id="bkGo">Book on one day</button></div></section>` : ''}
    ${selJobs.length && spread ? spreadHTML(selJobs) : ''}`;
  }
  function wireDue(){
    $('dueH').onchange = e=>{ horizon = +e.target.value; render(); };
    root().querySelectorAll('[data-sel]').forEach(c=> c.onchange = ()=>{ c.checked ? sel.add(c.dataset.sel) : sel.delete(c.dataset.sel); render(); });
    root().querySelectorAll('[data-selall]').forEach(b=> b.onclick = ()=>{ const k = b.dataset.selall; dueJobs().filter(j=> k==='none' ? (!j.round_id || !rounds.some(r=>r.id===j.round_id)) : j.round_id===k).forEach(j=>sel.add(j.id)); render(); });
    if($('bkGo')){
      $('bkClear').onclick = ()=>{ sel.clear(); render(); };
      $('bkGo').onclick = async ()=>{
        const date = $('bkDate').value; if(!date){ flash('Pick a date'); return; }
        const order = []; root().querySelectorAll('[data-sel]').forEach(c=>{ if(sel.has(c.dataset.sel)) order.push(jobs.find(j=>j.id===c.dataset.sel)); });
        $('bkGo').disabled = true;
        try{ const n = await book(order.filter(Boolean), date, $('bkCal').value, $('bkTime').value); flash(`Booked ${n} on ${fmtDay(date)}`); sel.clear(); }catch(e){ flash('Could not book: ' + e.message); }
        await loadBase(); render();
      };
      $('spOpen').onclick = ()=>{ spread = spread ? null : spreadDefaults(); render(); if(spread) setTimeout(()=>{ const e = $('spBox'); if(e) e.scrollIntoView({behavior:'smooth', block:'start'}); }, 50); };
    }
    if($('spBox')) wireSpread();
  }

  /* ---------- Spread over days: fill a calendar's free days with the selected jobs ----------
     Goes day by day from the start date, on the working days ticked, skipping days with a round on
     that calendar (and days with an all-day booking). On other days it starts after anything already
     booked. Jobs are grouped by area: each day starts from the furthest job left from the base and adds
     the nearest jobs to it while they fit, then they're put in driving order from the base. */
  // England & Wales bank holidays: never offered as free days or used by the planner
  const BANK_HOLS = {'2026-12-25':'Christmas Day','2026-12-28':'Boxing Day (substitute)','2027-01-01':"New Year's Day",'2027-03-26':'Good Friday','2027-03-29':'Easter Monday','2027-05-03':'Early May bank holiday','2027-05-31':'Spring bank holiday','2027-08-30':'Summer bank holiday','2027-12-27':'Christmas Day (substitute)','2027-12-28':'Boxing Day (substitute)','2028-01-03':"New Year's Day (substitute)",'2028-04-14':'Good Friday','2028-04-17':'Easter Monday','2028-05-01':'Early May bank holiday','2028-05-29':'Spring bank holiday','2028-08-28':'Summer bank holiday','2028-12-25':'Christmas Day','2028-12-26':'Boxing Day'};
  const WD = [['1','Mon'],['2','Tue'],['3','Wed'],['4','Thu'],['5','Fri'],['6','Sat'],['0','Sun']];
  function nextWorkday(){ let d = addDays(today(), 1); while([0,6].includes(pd(d).getDay())) d = addDays(d, 1); return d; }
  const spreadDefaults = () => ({start: nextWorkday(), cal: (defCal()||{}).id || '', days: ['1','2','3','4','5'], from: '08:30', to: '16:30', skipRounds: true, plan: null});
  const toMin = t => { const [h,m] = String(t).split(':').map(Number); return h*60 + (m||0); };
  const BASE_PT = {postcode: (typeof BASE!=='undefined' && (BASE.name.match(/[A-Z]{1,2}\d[A-Z\d]? ?\d[A-Z]{2}/i)||[])[0]) || 'HU4 7BJ'};
  // driving order from the base (nearest next), and how long the day takes from its start
  function route(list){
    const left = list.slice(), out = []; let at = BASE_PT;
    while(left.length){ let bi = 0, bd = 1e9; left.forEach((j,i)=>{ const d = drive(at, j).min; if(d < bd){ bd = d; bi = i; } }); at = left[bi]; out.push(left.splice(bi,1)[0]); }
    let mins = 0; out.forEach((j,i)=>{ mins += (j.duration_min||30) + (i ? drive(out[i-1], j).min : 0); });
    return {order: out, mins};
  }
  // what a calendar's days look like from a date: which days can't be used (weekend not ticked, bank holiday,
  // round day, all-day booking) and when each usable day is free from
  // the blocked-off time on a day for one calendar: [{all, from, to (minutes), title, b}]
  const BLOCK_KIND = {holiday:'Holiday', off:'Day off', busy:'Time off'};
  const blockName = b => b.title || BLOCK_KIND[b.kind] || 'Time off';
  function blocksOn(d, cal){
    const out = [];
    blocks.forEach(b=>{
      if(cal && b.calendar_id!==cal) return;
      const span = daysBetween(b.start_date, b.end_date);
      let on = false;
      if(b.repeat_weeks){
        if(d >= b.start_date && (!b.repeat_until || d <= b.repeat_until)){ const k = Math.floor(daysBetween(b.start_date, d) / (7*b.repeat_weeks)); const s0 = addDays(b.start_date, k*7*b.repeat_weeks); on = d >= s0 && d <= addDays(s0, span); }
      } else on = d >= b.start_date && d <= b.end_date;
      if(on) out.push(b.all_day ? {all:true, from:0, to:1440, title:blockName(b), b} : {all:false, from:toMin(b.start_time), to:toMin(b.end_time), title:blockName(b), b});
    });
    return out.sort((a,b)=>a.from-b.from);
  }
  const blockTxt = x => x.all ? x.title : `${x.title} ${hm(x.b.start_time)}–${hm(x.b.end_time)}`;
  async function diaryOf(cal, from, to){
    const {data, error} = await sb.from('visits').select('date,start_time,duration_min,round_date_id,status,jobs(postcode,line)').eq('calendar_id', cal).gte('date', from).lte('date', to).in('status', ['booked','done']).limit(5000);
    if(error) throw error;
    const rdays = new Map(roundDates.filter(d=>(d.calendar_id || (defCal()||{}).id)===cal && d.status!=='cancelled').map(d=>[d.date, ((rounds.find(r=>r.id===d.round_id)||{}).name || 'Window')]));
    data.forEach(v=>{ if(v.round_date_id && !rdays.has(v.date)) rdays.set(v.date, 'Window'); });
    return d => {
      const mine = data.filter(v=>v.date===d);
      const busyTo = mine.filter(v=>v.start_time).reduce((m,v)=>Math.max(m, toMin(v.start_time) + (v.duration_min||30)), 0);
      const bl = blocksOn(d, cal), allOff = bl.find(x=>x.all);
      const busy = bl.filter(x=>!x.all).map(x=>[x.from, x.to]);
      // earliest start from t for a job of dur minutes that misses the blocked-off time and ends by endM (or -1)
      // (gap: the drive to the job, allowed again when it has to wait until after the time off)
      const fit = (t, dur, endM, gap) => { let s0 = up5m(t), moved = true; while(moved){ moved = false; for(const [a,b] of busy) if(s0 < b && s0 + dur > a){ s0 = up5m(b + (gap||0)); moved = true; } } return s0 + dur <= endM ? s0 : -1; };
      // the free stretch starting at or after t: [start, end]
      const windowAt = (t, endM) => { let s0 = t; for(const [a,b] of busy) if(s0 >= a && s0 < b) s0 = b; const nb = busy.filter(([a])=>a > s0).map(([a])=>a); return [s0, Math.min(endM, ...nb)]; };
      return {mine, hol: BANK_HOLS[d] || '', round: rdays.get(d) || '', allDay: mine.some(v=>!v.start_time), busyTo, off: allOff ? allOff.title : '', blocks: bl, fit, windowAt};
    };
  }
  // a job longer than the working day is booked over several days: the first visit carries the price, the
  // rest are extra visits on the same work (one report), each day starting at the day's start
  async function makePlan(list, o){
    const end = addDays(o.start, 180);
    const info = await diaryOf(o.cal, o.start, end);
    const left = list.slice(), days = [], skipped = [], parts = new Map();
    const far = j => drive(BASE_PT, j).min, durOf = j => j.duration_min||30;
    let carry = null;   // {job, left} a long job still to finish
    const T = m => `${pad(Math.floor(m/60))}:${pad(m%60)}`;
    for(let d = o.start; (left.length || carry) && d <= end; d = addDays(d, 1)){
      if(!o.days.includes(String(pd(d).getDay()))) continue;
      const x = info(d);
      if(x.hol){ skipped.push([d, x.hol]); continue; }
      if(x.off){ skipped.push([d, x.off]); continue; }
      if(o.skipRounds && x.round){ skipped.push([d, `${x.round} round day`]); continue; }
      if(x.allDay){ skipped.push([d, 'all-day booking']); continue; }
      const startM = Math.max(toMin(o.from), x.busyTo), endM = toMin(o.to);
      if(endM - startM < 30){ if(x.mine.length) skipped.push([d, 'already full']); continue; }
      // the first job starts at the day's start; after something already booked that day, allow the drive from it.
      // Jobs can finish at the finish time (the drive back to the base comes after)
      const lastV = x.mine.filter(v=>v.start_time).sort((a,b)=>toMin(a.start_time)-toMin(b.start_time)).pop();
      const from0 = lastV && lastV.jobs ? lastV.jobs : null;
      const home = () => 0;
      const rows = []; let t = startM, at = null;
      const put = (job, s0, mins) => { const n = (parts.get(job.id)||0) + 1; parts.set(job.id, n); rows.push({job, time:T(s0), mins, part:n, extra:n>1}); t = up5m(s0 + mins); at = job; };
      // a long job carries on through the day's free stretches (around any time off)
      const runLong = () => { if(!at && carry && from0) t = up5m(t + drive(from0, carry.job).min); while(carry && carry.left > 0){ let [ws, we] = x.windowAt(t, endM - home(carry.job)); if(ws > t) ws = up5m(ws + drive(BASE_PT, carry.job).min); if(we - ws < 30) break; const m = Math.min(carry.left, we - ws); put(carry.job, ws, m); carry.left -= m; } if(carry && carry.left <= 0) carry = null; };
      if(carry){ runLong(); if(carry){ rows.forEach((r,i)=>{ const f = i ? rows[i-1].job : from0; r.drive = f && f!==r.job ? drive(f, r.job) : null; }); days.push({date:d, rows, finish:T(t), existing:x.mine.length, off:x.blocks.map(blockTxt).join(', ')}); continue; } }
      // Fill the day by area. Jobs at the same postcode go together (never split across days, unless together they're
      // longer than a day). The day starts with the group nearest to where Jamie already is (a job booked earlier
      // that day, or a long job just finished), or on a clear day the group furthest from the base; then it adds the
      // group nearest to any job already in the day, while the day (in driving order) still fits.
      const pcKey = j => normPc(j.postcode || '') || ('#' + j.id);
      const groupsOf = () => { const m = new Map(); left.forEach(j=>{ const k = pcKey(j); if(!m.has(k)) m.set(k, []); m.get(k).push(j); }); return [...m.values()]; };
      const dayLenM = toMin(o.to) - toMin(o.from);
      const units = () => groupsOf().flatMap(g => g.reduce((t2,j)=>t2+durOf(j),0) > dayLenM ? g.map(j=>[j]) : [g]);   // a group too big for one day is taken job by job
      const here = at || from0;
      const dist = (a2, b2) => { const dd = drive(a2, b2); return dd.mi===null ? dd.min/2 : dd.mi; };
      // driving order from where the day starts, then times (each job after the first allows its drive; time off is skipped)
      const simulate = list => {
        const rest = list.slice(), order = []; let pos = here;
        if(!pos){ order.push(rest.shift()); pos = order[0]; }
        while(rest.length){ let bi = 0, bd = 1e9; rest.forEach((j,i)=>{ const dd = dist(pos, j); if(dd < bd){ bd = dd; bi = i; } }); pos = rest[bi]; order.push(rest.splice(bi,1)[0]); }
        let tt = t, prev = here; const out = [];
        for(const j of order){
          const gap = prev ? drive(prev, j).min : 0;
          const s0 = x.fit(up5m(tt + gap), durOf(j), endM, gap || drive(BASE_PT, j).min);
          if(s0 < 0) return null;
          out.push([j, s0]); tt = s0 + durOf(j); prev = j;
        }
        return out;
      };
      const near = (g, list) => Math.min(...g.map(j=> Math.min(...list.map(k=>dist(k, j)))));
      const nearMin = (g, list) => Math.min(...g.map(j=> Math.min(...list.map(k=>drive(k, j).min))));
      let day = [], plan = null;
      const longs = left.filter(j=>durOf(j) > dayLenM);
      if(!here && t === toMin(o.from) && !x.mine.length && longs.length){
        longs.sort((a,b)=>far(b)-far(a)); const j = longs[0]; left.splice(left.indexOf(j), 1); carry = {job:j, left:durOf(j)}; runLong();
        rows.forEach((r,i)=>{ const f = i ? rows[i-1].job : from0; r.drive = f && f!==r.job ? drive(f, r.job) : null; });
        days.push({date:d, rows, finish:T(t), existing:x.mine.length, off:x.blocks.map(blockTxt).join(', ')});
        continue;
      }
      {
        // the first group: nearest to where Jamie is, or the furthest from the base on a clear day
        const us = units().sort((g1,g2)=> here ? near(g1,[here]) - near(g2,[here]) : far(g2[0]) - far(g1[0]));
        for(const g of us){ const p2 = simulate(g); if(p2){ day = g.slice(); plan = p2; break; } }
      }
      if(plan){
        for(;;){
          const anchor = here ? day.concat([here]) : day;
          // closest first, keeping to the same postcode sector (e.g. HU13 9), then the same district (HU13), where there's work
          const sec = j => { const n = normPc(j.postcode||''); return n.length > 4 ? n.slice(0, -2) : ''; }, dis = j => { const n = normPc(j.postcode||''); return n.length > 4 ? n.slice(0, -3) : ''; };
          const tier = g => { const ss = new Set(anchor.map(sec).filter(Boolean)), ds = new Set(anchor.map(dis).filter(Boolean)); return g.some(j=>ss.has(sec(j))) ? 0 : g.some(j=>ds.has(dis(j))) ? 1 : 2; };
          const us = units().filter(g=>!g.some(j=>day.includes(j)) && nearMin(g, anchor) <= 25).map(g=>[g, tier(g), near(g, anchor)]).sort((p1,p2)=>p1[1]-p2[1] || p1[2]-p2[2]);
          let added = false;
          for(const [g] of us){ const p2 = simulate(day.concat(g)); if(p2){ day = day.concat(g); plan = p2; added = true; break; } }
          if(!added) break;
        }
        plan.forEach(([j, s0])=>{ left.splice(left.indexOf(j), 1); put(j, s0, durOf(j)); });
      } else if(!at && t === toMin(o.from) && !x.mine.length && left.length){
        // nothing fits a clear day: a job longer than a day starts here and carries on (never in a gap)
        left.sort((a,b)=>far(b)-far(a)); carry = {job:left.shift(), left:0}; carry.left = durOf(carry.job); runLong();
      }
      rows.forEach((r,i)=>{ const f = i ? rows[i-1].job : from0; r.drive = f && f!==r.job ? drive(f, r.job) : null; });
      if(rows.length) days.push({date:d, rows, finish:T(t), existing:x.mine.length, off:x.blocks.map(blockTxt).join(', ')});
    }
    days.forEach(d=> d.rows.forEach(r=> r.of = parts.get(r.job.id)));
    if(carry) left.push(carry.job);
    return {days, skipped, left};
  }
  // book one job from a date and time, carrying on over the next working days if it's longer than the day
  async function bookSpread(j, date, calId, start, o){
    o = Object.assign({from:'08:30', to:'16:30', days:['1','2','3','4','5'], skipRounds:true}, o||{});
    const cal = calId || j.calendar_id || (defCal()||{}).id;
    const dur = j.duration_min||30, startM = start ? toMin(start) : toMin(o.from), endM = toMin(o.to);
    const info = await diaryOf(cal, date, addDays(date, 90));
    const x0 = info(date);
    // fits in one go (or no time given): an ordinary booking
    if(!start || (startM + dur <= endM && x0.fit(startM, dur, endM) === startM)) return book([j], date, cal, start);
    const T = m => `${pad(Math.floor(m/60))}:${pad(m%60)}`;
    const rows = []; let leftM = dur;
    const add = (d, s0, m) => rows.push({job_id:j.id, account_id:j.account_id, date:d, start_time:T(s0), duration_min:m, calendar_id:cal, price:rows.length ? 0 : j.price, extra:rows.length > 0, created_by_name:ME.name});
    // the first day from the time chosen, through its free stretches
    { let t = startM; while(leftM > 0){ let [ws, we] = x0.windowAt(t, endM); if(ws > t) ws = up5m(ws + drive(BASE_PT, j).min); if(we - ws < 30) break; const m = Math.min(leftM, we - ws); add(date, ws, m); leftM -= m; t = we; } }
    for(let d = addDays(date, 1); leftM > 0 && d <= addDays(date, 90); d = addDays(d, 1)){
      if(!o.days.includes(String(pd(d).getDay()))) continue;
      const x = info(d); if(x.hol || x.off || x.allDay || (o.skipRounds && x.round)) continue;
      let t = Math.max(toMin(o.from), x.busyTo);
      const [fs, fe] = x.windowAt(t, endM); if(fe - fs < Math.min(leftM, 180)) continue;   // carry on in a decent block, not a gap
      while(leftM > 0){ let [ws, we] = x.windowAt(t, endM); if(ws > t) ws = up5m(ws + drive(BASE_PT, j).min); if(we - ws < 30) break; const m = Math.min(leftM, we - ws); add(d, ws, m); leftM -= m; t = we; }
    }
    if(!rows.length) return book([j], date, cal, start);
    const {error} = await sb.from('visits').insert(rows);
    if(error) throw error;
    kick();
    return rows;
  }
  function spreadHTML(selJobs){
    const o = spread, P = o.plan;
    const mins = selJobs.reduce((s,j)=>s+(j.duration_min||30),0);
    return `<section class="card" id="spBox"><h2>Spread ${selJobs.length} job${selJobs.length===1?'':'s'} over days</h2>
      <p class="hint">Fills the calendar's free days from the start date, grouping jobs by area and booking each day in driving order. The first job starts at the day's start; each job after it allows the drive from the last one (and after any time off); jobs finish by the finish time. ${fmtHrs(mins/60)} of work on site before driving.</p>
      <div class="fields" style="margin-top:8px">
        <label class="f">Start from<input type="date" id="spStart" value="${o.start}"></label>
        <label class="f">Calendar<select id="spCal">${calOpts(o.cal)}</select></label>
        <label class="f">Day starts<input type="time" id="spFrom" value="${o.from}"></label>
        <label class="f">Finish by<input type="time" id="spTo" value="${o.to}"></label>
      </div>
      <div class="jb-weekbar" style="flex-wrap:wrap;margin-top:6px"><span>Working days</span>${WD.map(([v,l])=>`<label class="hint" style="margin:0 6px 0 0"><input type="checkbox" data-spday="${v}" ${o.days.includes(v)?'checked':''}> ${l}</label>`).join('')}
        <label class="hint" style="margin:0"><input type="checkbox" id="spRounds" ${o.skipRounds?'checked':''}> Skip round days</label></div>
      <div class="vb-actions" style="margin-top:8px"><button class="btn" type="button" id="spCancel">Close</button><button class="btn ${P?'':'pri'}" type="button" id="spPlan">${P?'Plan again':'Plan the days'}</button>${P && P.days.length ? `<button class="btn pri" type="button" id="spBook">Book ${new Set(P.days.flatMap(d=>d.rows.map(r=>r.job.id))).size} jobs on ${P.days.length} day${P.days.length===1?'':'s'}</button>` : ''}</div>
      ${P ? `<div style="margin-top:12px">
        ${P.left.length ? `<p class="note w">${P.left.length} job${P.left.length===1?'':'s'} didn't fit in the next 6 months with these settings.</p>` : ''}
        ${P.days.map(d=>`<div class="jb-grp"><div class="jb-dh"><b>${fmtDay(d.date)}</b><small>${d.rows.length} job${d.rows.length===1?'':'s'} · ${d.rows[0].time}–${d.finish} · ${gbp(d.rows.reduce((s,r)=>s+(r.extra?0:+r.job.price||0),0))}${d.existing?` · after ${d.existing} already booked`:''}${d.off?` · ⛔ ${esc(d.off)}`:''}</small></div>
          ${d.rows.map(r=>`<div class="jb-j"><span class="m"><b>${r.time} · ${esc(r.job.title || r.job.line || (r.job.accounts||{}).name || '')}${r.of>1?` <span class="jb-rtag">Day ${r.part} of ${r.of}</span>`:''}</b><small>${r.drive ? `🚐 ${r.drive.min} min drive · ` : ''}${esc((r.job.accounts||{}).name||'')} · ${esc(where(r.job))} · ${fmtHrs(r.mins/60)}${r.of>1?` here, ${fmtHrs((r.job.duration_min||30)/60)} in all`:''}</small></span><span class="v">${r.extra?'<small>same job</small>':gbp(+r.job.price||0)}</span></div>`).join('')}</div>`).join('')}
        ${P.skipped.length ? `<p class="hint">Skipped: ${P.skipped.map(([d,w])=>`${fmtDay(d)} (${esc(w)})`).join(', ')}</p>` : ''}
      </div>` : ''}
    </section>`;
  }
  function wireSpread(){
    const read = () => { spread.start = $('spStart').value || spread.start; spread.cal = $('spCal').value; spread.from = $('spFrom').value || '08:30'; spread.to = $('spTo').value || '16:30';
      spread.days = [...root().querySelectorAll('[data-spday]')].filter(c=>c.checked).map(c=>c.dataset.spday); spread.skipRounds = $('spRounds').checked; };
    root().querySelectorAll('#spBox input, #spBox select').forEach(e=> e.onchange = ()=>{ read(); spread.plan = null; render(); });
    $('spCancel').onclick = ()=>{ spread = null; render(); };
    $('spPlan').onclick = async ()=>{
      read();
      if(!spread.days.length){ flash('Tick at least one working day'); return; }
      if(toMin(spread.to) - toMin(spread.from) < 60){ flash('Leave at least an hour in the day'); return; }
      $('spPlan').disabled = true; $('spPlan').textContent = 'Planning…';
      try{ spread.plan = await makePlan(dueJobs().filter(j=>sel.has(j.id)), spread); }catch(e){ flash('Could not plan: ' + (e.message||e)); }
      render();
    };
    const bk = $('spBook'); if(bk) bk.onclick = async ()=>{
      const P = spread.plan, cal = spread.cal;
      bk.disabled = true; bk.textContent = 'Booking…';
      const rows = []; P.days.forEach(d=> d.rows.forEach(r=> rows.push({job_id:r.job.id, account_id:r.job.account_id, date:d.date, start_time:r.time, duration_min:r.mins, calendar_id:cal || r.job.calendar_id || (defCal()||{}).id || null, price:r.extra ? 0 : r.job.price, extra:r.extra, created_by_name:ME.name})));
      const {error} = await sb.from('visits').insert(rows);
      if(error){ flash('Could not book: ' + error.message); bk.disabled = false; bk.textContent = 'Try again'; return; }
      kick();
      flash(`Booked ${new Set(rows.map(r=>r.job_id)).size} jobs on ${P.days.length} day${P.days.length===1?'':'s'}, ${fmtDay(P.days[0].date)} to ${fmtDay(P.days[P.days.length-1].date)}`);
      sel.clear(); spread = null; week = monday(P.days[0].date); sub = 'week';
      await refresh();
    };
  }
  // open To book with these jobs ticked and the planner open (from a portfolio's Accepted work)
  function planFor(ids){ sel = new Set(ids); spread = spreadDefaults(); sub = 'due'; horizon = 56; if(typeof show==='function') show('jobs'); }

  /* ---------- Day picker: the calendar's next few weeks, to choose a date for one job ----------
     Shows each working day with what's already booked, when it's free from, how far the job is from
     the nearest job already that day, and round days. Picking a day fills the date and time. */
  async function dayPicker(host, o){
    if(!host) return;
    const cal = o.cal() || (defCal()||{}).id, job = o.job(), from = o.start || addDays(today(), 1);
    const startOfDay = '08:30', endOfDay = '16:30', n = 28;
    host.innerHTML = `<p class="hint" style="margin:0">Loading ${esc(calName(cal) || 'the')} diary…</p>`;
    const end = addDays(from, n);
    let info; try{ info = await diaryOf(cal, from, end); }catch(e){ host.innerHTML = `<p class="hint">Could not load the diary: ${esc(e.message||e)}</p>`; return; }
    const dur = job.duration_min || 30, dayLen = toMin(endOfDay) - toMin(startOfDay);
    const days = [];
    for(let d = from; d <= end; d = addDays(d, 1)){
      const wd = pd(d).getDay(); if(wd===0 || wd===6) continue;
      const x = info(d), mine = x.mine;
      const nearest = mine.length && job.postcode ? Math.min(...mine.map(v=>drive(v.jobs||{}, job).min)) : null;
      const freeM0 = mine.length ? Math.max(toMin(startOfDay), x.busyTo + (nearest || 0)) : toMin(startOfDay);
      const fs = x.fit(freeM0, dur > dayLen ? 30 : dur, toMin(endOfDay), job.postcode ? drive(BASE_PT, job).min : 0);
      const freeM = fs >= 0 ? fs : freeM0;
      const room = fs >= 0 ? (()=>{ const [ws, we] = x.windowAt(freeM, toMin(endOfDay)); return we - ws; })() : 0;
      // a job longer than the day starts here and carries on over the next working days
      const multi = dur > room ? 1 + Math.ceil((dur - room) / dayLen) : 1;
      const fits = !x.hol && !x.off && !x.round && !x.allDay && (dur <= room || (dur > dayLen && !mine.length));
      days.push({d, mine:mine.length, round:x.round, allDay:x.allDay, freeM, nearest, fits, hol:x.hol, multi, off:x.off, part:x.blocks.filter(b=>!b.all).map(blockTxt).join(', ')});
    }
    // best fits: free days that already have work nearby, then empty days
    const ranked = days.filter(x=>x.fits).sort((a,b)=> (a.nearest===null) - (b.nearest===null) || (a.nearest||0)-(b.nearest||0) || a.d.localeCompare(b.d));
    const best = new Set(ranked.slice(0,3).map(x=>x.d));
    const t = m => `${pad(Math.floor(m/60))}:${pad(m%60)}`;
    const cur = o.date();
    host.innerHTML = `<div class="jb-pick">
      <div class="jb-pickh"><b>${esc(calName(cal)||'Diary')} · next 4 weeks</b><small class="hint">${fmtHrs(dur/60)} job${job.postcode?' · '+esc(job.postcode):''}. Tap a day to pick it.${dur > dayLen ? ' Longer than a day, so it carries on over the next working days (skipping rounds and bank holidays).' : ''}</small></div>
      <div class="jb-pickg">${days.map(x=>{
        const why = (x.hol ? esc(x.hol) : x.off ? '⛔ ' + esc(x.off) : x.round ? `${esc(x.round)} round` : x.allDay ? 'All-day booking' : !x.fits ? (x.mine ? 'Not enough time left' : 'Full') : x.mine ? `${x.mine} booked · free from ${t(up5m(x.freeM))}` : 'Free all day') + (x.fits && x.multi>1 ? ` · runs over ${x.multi} days` : '');
        const near = (x.part && !x.off && !x.hol ? `<small>⛔ ${esc(x.part)}</small>` : '') + (x.nearest!==null && !x.round ? `<small>${x.nearest<=5?'Same area':`≈ ${x.nearest} min from a job that day`}</small>` : '');
        return `<button type="button" class="jb-pd ${x.round||x.hol||x.off?'rnd':''} ${!x.fits?'full':''} ${best.has(x.d)?'best':''} ${cur===x.d?'on':''}" data-pd="${x.d}" data-pt="${x.fits ? t(up5m(x.freeM)) : ''}">
          <b>${fmtDay(x.d)}</b><small>${why}</small>${near}${best.has(x.d)?'<i>Good fit</i>':''}</button>`; }).join('')}</div>
      <div class="jb-pickf"><button class="linkbtn" type="button" data-pnav="-1" ${from<=addDays(today(),1)?'hidden':''}>‹ Earlier</button><span style="flex:1"></span><button class="linkbtn" type="button" data-pnav="1">Later ›</button></div></div>`;
    host.querySelectorAll('[data-pd]').forEach(b=> b.onclick = ()=>{ o.pick(b.dataset.pd, b.dataset.pt); host.querySelectorAll('[data-pd]').forEach(x=>x.classList.toggle('on', x===b)); });
    host.querySelectorAll('[data-pnav]').forEach(b=> b.onclick = ()=>{ let s2 = addDays(from, +b.dataset.pnav * n); if(s2 < addDays(today(),1)) s2 = addDays(today(),1); dayPicker(host, Object.assign({}, o, {start:s2})); });
  }
  const up5m = m => Math.ceil(m/5)*5;

  /* ---------- Time off: holidays, days off, time off in a day, regular commitments ----------
     Blocked time is kept out of the planners and the day picker, shown in the Diary and copied to the
     person's Google Calendar. */
  const BT = [['holiday','Holiday'],['off','Day off'],['part','Time off in a day'],['regular','Regular (repeats)']];
  const typeOf = b => b.repeat_weeks ? 'regular' : !b.all_day ? 'part' : b.kind==='holiday' ? 'holiday' : 'off';
  function blockWhen(b){
    const times = b.all_day ? (b.start_date===b.end_date ? 'all day' : `${fmtDay(b.start_date)} to ${fmtDay(b.end_date)}`) : `${hm(b.start_time)}–${hm(b.end_time)}`;
    if(b.repeat_weeks){ const wd = pd(b.start_date).toLocaleDateString('en-GB', {weekday:'long'});
      return `${b.repeat_weeks===1 ? `Every ${wd}` : `Every ${b.repeat_weeks} weeks on ${wd}`}${b.all_day && b.start_date===b.end_date ? '' : ', ' + times} · from ${fmtDate(b.start_date)}${b.repeat_until ? ' until ' + fmtDate(b.repeat_until) : ''}`; }
    return b.all_day ? (b.start_date===b.end_date ? `${fmtDay(b.start_date)} ${fmtDate(b.start_date).slice(-4)} · all day` : `${fmtDate(b.start_date)} to ${fmtDate(b.end_date)} · ${daysBetween(b.start_date, b.end_date)+1} days`) : `${fmtDay(b.start_date)} ${fmtDate(b.start_date).slice(-4)} · ${times}`;
  }
  const blockLive = b => (b.repeat_weeks ? (!b.repeat_until || b.repeat_until >= today()) : b.end_date >= today());
  function viewOff(){
    const f = blockForm;
    const live = blocks.filter(blockLive);
    const form = f ? (()=>{ const t = f.type;
      return `<section class="card" id="boBox"><h2>${f.id ? 'Change time off' : 'Block time off'}</h2>
      <div class="fields" style="margin-top:8px">
        <label class="f">Who<select id="boCal">${calOpts(f.calendar_id)}</select></label>
        <label class="f">What<select id="boType">${BT.map(([k,l])=>`<option value="${k}" ${t===k?'selected':''}>${l}</option>`).join('')}</select></label>
        <label class="f">Name<input id="boTitle" value="${esc(f.title||'')}" placeholder="${t==='regular'?'e.g. Networking':t==='part'?'e.g. Dentist':t==='holiday'?'Holiday':'Day off'}"></label>
        <label class="f">${t==='holiday'?'From':t==='regular'?'Starting':'Date'}<input type="date" id="boStart" value="${f.start_date||''}"></label>
        ${t==='holiday' ? `<label class="f">To (last day off)<input type="date" id="boEnd" value="${f.end_date||f.start_date||''}"></label>` : ''}
        ${t==='regular' ? `<label class="f">All day<select id="boAll"><option value="0" ${!f.all_day?'selected':''}>No, set times</option><option value="1" ${f.all_day?'selected':''}>Yes, the whole day</option></select></label>` : ''}
        ${t==='part' || (t==='regular' && !f.all_day) ? `<label class="f">From<input type="time" id="boFrom" value="${hm(f.start_time)||'09:00'}"></label><label class="f">To<input type="time" id="boTo" value="${hm(f.end_time)||'10:00'}"></label>` : ''}
        ${t==='regular' ? `<label class="f">Repeats<select id="boEvery">${[1,2,3,4].map(n=>`<option value="${n}" ${+f.repeat_weeks===n?'selected':''}>${n===1?'Every week':`Every ${n} weeks`}</option>`).join('')}</select><small class="hint">On the same day of the week as the start date</small></label>
          <label class="f">Until (optional)<input type="date" id="boUntil" value="${f.repeat_until||''}"><small class="hint">Leave empty to keep it going</small></label>` : ''}
        <label class="f wide">Notes<input id="boNotes" value="${esc(f.notes||'')}" placeholder="Optional"></label>
      </div>
      <div class="vb-actions" style="margin-top:8px">${f.id ? `<button class="btn del" type="button" id="boDel">Delete</button>` : ''}<button class="btn" type="button" id="boCancel">Cancel</button><button class="btn pri" type="button" id="boSave">${f.id ? 'Save' : 'Block it off'}</button></div>
    </section>`; })() : '';
    const clash = blockClash ? `<section class="card"><p class="note w" style="margin:0"><b>${blockClash.n} booking${blockClash.n===1?' is':'s are'} already in that time.</b> Move ${blockClash.n===1?'it':'them'} in the Diary.</p>
      <div class="qlist" style="margin-top:8px">${blockClash.list.slice(0,30).map(v=>`<div class="jb-j"><span class="m"><b>${fmtDay(v.date)} ${fmtDate(v.date).slice(-4)}${v.start_time?' · '+hm(v.start_time):''}</b><small>${esc(v.round_date_id ? 'Window round' : `${(v.accounts||{}).name||''} – ${SVC_SHORT[(v.jobs||{}).service]||''}`)}</small></span><span class="v"><button class="btn sm" type="button" data-bogo="${v.date}">Open the week</button></span></div>`).join('')}</div>
      <div class="vb-actions" style="margin-top:6px"><button class="btn sm" type="button" id="boClashX">OK</button></div></section>` : '';
    return `${clash}${form}
    <section class="card"><div class="svc-head"><div><h2 style="margin:0">Time off</h2><p class="hint" style="margin:4px 0 0">Holidays, days off and regular commitments. Nothing is planned into this time, it shows in the Diary, and it goes into their Google Calendar.</p></div>
      ${f ? '' : `<div class="vb-actions"><button class="btn pri" type="button" id="boNew">+ Block time off</button></div>`}</div>
      ${cals.map(c=>{ const l = live.filter(b=>b.calendar_id===c.id).sort((a,b)=> (!!b.repeat_weeks - !!a.repeat_weeks) || a.start_date.localeCompare(b.start_date));
        return l.length ? `<div class="jb-grp"><div class="jb-dh"><b>${calDot(c.id)}${esc(c.name)}</b><small>${l.length}</small></div>
          ${l.map(b=>`<div class="jb-j" data-boedit="${b.id}"><span class="m"><b>⛔ ${esc(blockName(b))}${b.repeat_weeks?' <span class="jb-rtag">Repeats</span>':''}</b><small>${esc(blockWhen(b))}${b.notes?' · '+esc(b.notes):''}${b.gcal_error?` · <span class="jb-od">Not in Google Calendar: ${esc(b.gcal_error)}</span>`:''}</small></span><span class="v"><button class="btn sm" type="button">Change</button></span></div>`).join('')}</div>` : ''; }).join('') || '<p class="hint" style="margin-top:8px">No time off booked.</p>'}
    </section>`;
  }
  function readBlockForm(){
    const f = blockForm, t = $('boType').value;
    f.calendar_id = $('boCal').value; f.type = t; f.title = $('boTitle').value.trim(); f.notes = $('boNotes').value.trim();
    f.start_date = $('boStart').value; f.end_date = $('boEnd') ? $('boEnd').value : f.start_date;
    if($('boAll')) f.all_day = $('boAll').value==='1'; else f.all_day = t==='holiday' || t==='off';
    if($('boFrom')){ f.start_time = $('boFrom').value; f.end_time = $('boTo').value; }
    f.repeat_weeks = t==='regular' && $('boEvery') ? +$('boEvery').value : null;
    f.repeat_until = t==='regular' && $('boUntil') ? $('boUntil').value || null : null;
  }
  // bookings already in a block's time (the next 6 months of a repeating one)
  async function findClashes(b){
    const to = b.repeat_weeks ? (b.repeat_until && b.repeat_until < addDays(today(), 183) ? b.repeat_until : addDays(today(), 183)) : addDays(b.end_date, 0);
    const from = b.start_date > today() ? b.start_date : today();
    if(to < from) return [];
    const {data} = await sb.from('visits').select('date,start_time,duration_min,round_date_id,jobs(service),accounts(name)').eq('calendar_id', b.calendar_id).eq('status','booked').gte('date', from).lte('date', to).order('date').limit(2000);
    const keep = blocks; blocks = [b];
    const out = (data||[]).filter(v=>{ const bl = blocksOn(v.date, b.calendar_id); if(!bl.length) return false; if(bl[0].all || !v.start_time) return true;
      const s0 = toMin(v.start_time), e0 = s0 + (v.duration_min||30); return bl.some(x=> s0 < x.to && e0 > x.from); });
    blocks = keep;
    return out;
  }
  let blocksRetried = false;
  function wireOff(){
    if(!blocksRetried && blocks.some(b=>b.gcal_dirty)){ blocksRetried = true; kickBlocks(); }   // anything not yet in Google Calendar
    if($('boNew')) $('boNew').onclick = ()=>{ blockForm = {type:'holiday', calendar_id:(defCal()||{}).id, start_date:addDays(today(),1), end_date:addDays(today(),1), all_day:true, repeat_weeks:1}; blockClash = null; render(); };
    root().querySelectorAll('[data-boedit]').forEach(r=> r.onclick = ()=>{ const b = blocks.find(x=>x.id===r.dataset.boedit); if(!b) return; blockForm = Object.assign({}, b, {type:typeOf(b)}); blockClash = null; render(); window.scrollTo(0,0); });
    if($('boClashX')) $('boClashX').onclick = ()=>{ blockClash = null; render(); };
    root().querySelectorAll('[data-bogo]').forEach(b=> b.onclick = async ()=>{ week = monday(b.dataset.bogo); sub = 'week'; blockClash = null; try{ await loadWeek(); }catch(e){} render(); });
    if(!$('boBox')) return;
    $('boType').onchange = ()=>{ readBlockForm(); const t = blockForm.type; if(t==='holiday'||t==='off') blockForm.all_day = true; if(t==='part') blockForm.all_day = false; if(t==='regular' && !blockForm.repeat_weeks) blockForm.repeat_weeks = 1; render(); };
    if($('boAll')) $('boAll').onchange = ()=>{ readBlockForm(); render(); };
    $('boCancel').onclick = ()=>{ blockForm = null; render(); };
    if($('boDel')) $('boDel').onclick = async ()=>{
      if(!confirm('Delete this time off? It comes out of the Google Calendar too.')) return;
      const {error} = await sb.from('diary_blocks').delete().eq('id', blockForm.id);
      if(error){ flash('Could not delete: ' + error.message); return; }
      kickBlocks(); blockForm = null; await loadBase(); render(); flash('Time off deleted');
    };
    $('boSave').onclick = async ()=>{
      readBlockForm(); const f = blockForm, t = f.type;
      if(!f.start_date){ flash('Pick a date'); return; }
      if(t==='holiday' && (!f.end_date || f.end_date < f.start_date)){ flash('The last day off is before the first'); return; }
      if(!f.all_day && (!f.start_time || !f.end_time || f.end_time <= f.start_time)){ flash('The end time needs to be after the start time'); return; }
      if(f.repeat_until && f.repeat_until < f.start_date){ flash('"Until" is before the start date'); return; }
      const row = {calendar_id:f.calendar_id, kind: t==='holiday' ? 'holiday' : f.all_day ? 'off' : 'busy', title:f.title || null, all_day:!!f.all_day,
        start_date:f.start_date, end_date: t==='holiday' ? f.end_date : f.start_date, start_time: f.all_day ? null : f.start_time, end_time: f.all_day ? null : f.end_time,
        repeat_weeks: t==='regular' ? (f.repeat_weeks||1) : null, repeat_until: t==='regular' ? f.repeat_until : null, notes:f.notes || null};
      $('boSave').disabled = true;
      const r = f.id ? await sb.from('diary_blocks').update(row).eq('id', f.id).select().single() : await sb.from('diary_blocks').insert(Object.assign(row, {created_by_name:ME.name})).select().single();
      if(r.error){ flash('Could not save: ' + r.error.message); $('boSave').disabled = false; return; }
      kickBlocks();
      const list = await findClashes(r.data);
      blockForm = null; blockClash = list.length ? {n:list.length, list} : null;
      await loadBase(); render();
      flash(`${blockName(r.data)} ${f.id ? 'saved' : 'blocked off'} for ${calName(r.data.calendar_id)}`);
    };
  }

  /* ---------- Rounds ---------- */
  // A round has a next date and repeats every N weeks from it. The Portal keeps about 6 months of round
  // dates planned: each is one event in Google Calendar, and every customer on the round is booked on it.
  const HORIZON = 26*7;
  const stepDate = (d, r) => { if(r.monthly){ const x = pd(d); x.setMonth(x.getMonth()+1); return ymd(x); } return addDays(d, 7*(r.frequency_weeks||4)); };
  function cycleDates(r){
    if(!r.next_date || !r.active) return [];
    const out = [], end = addDays(today(), HORIZON); let d = r.next_date, g = 0;
    while(d < today() && g++ < 600) d = stepDate(d, r);
    while(d <= end && g++ < 1200){ out.push(d); d = stepDate(d, r); }
    return out;
  }
  const rdKey = rd => rd.moved_from || rd.date;
  // which of a round's dates a customer is booked on: every one for a customer on the round's own frequency,
  // every 2nd for 8 weeks on a 4-weekly round, every 3rd for 12 weeks, and just the next one for a one-off
  function roundEvery(j, r){
    const rf = r.monthly ? 4 : (r.frequency_weeks||4);
    if(!j.frequency_weeks && !j.monthly) return 0;            // one-off
    if(j.monthly) return 1;
    return Math.max(1, Math.round(j.frequency_weeks / rf));
  }
  function wantedFor(j, r, rds){
    const live = rds.filter(d=>d.status==='planned').sort((a,b)=>rdKey(a).localeCompare(rdKey(b)));
    if(!live.length) return new Set();
    const k = roundEvery(j, r), rf = r.monthly ? 4 : (r.frequency_weeks||4);
    // line the customer up with their next due date (the round date nearest to it, never earlier than half a round before)
    const from = j.next_due ? addDays(j.next_due, -Math.floor(rf*7/2)) : today();
    const ai = live.findIndex(d=>rdKey(d) >= from);
    if(ai < 0) return new Set();
    if(k===0) return new Set([live[ai].id]);
    const anchor = rdKey(live[ai]);
    return new Set(live.filter(d=>{ const diff = daysBetween(anchor, rdKey(d)); return diff >= 0 && Math.round(diff/(7*rf)) % k === 0; }).map(d=>d.id));
  }
  const everyTxt = (j, r) => { const k = roundEvery(j, r); return k===0 ? 'next round only' : k===1 ? 'every round' : `every ${k===2?'2nd':k===3?'3rd':k+'th'} round`; };
  const ignoreDup = e => e && e.code !== '23505' ? e : null;
  // bring a round's dates and bookings into line with its settings and customers
  async function planRound(r){
    if(!r) return;
    const q1 = await sb.from('round_dates').select('*').eq('round_id', r.id).gte('date', today()).order('date');
    if(q1.error) throw q1.error;
    let rds = q1.data;
    const want = new Set(cycleDates(r));
    const stale = rds.filter(rd=>!want.has(rdKey(rd)));
    if(stale.length){
      const ids = stale.map(x=>x.id);
      const d1 = await sb.from('visits').delete().in('round_date_id', ids).eq('status','booked'); if(d1.error) throw d1.error;
      const left = await sb.from('visits').select('round_date_id').in('round_date_id', ids); if(left.error) throw left.error;
      const keep = new Set(left.data.map(v=>v.round_date_id));
      const gone = ids.filter(id=>!keep.has(id));
      if(gone.length){ const d2 = await sb.from('round_dates').delete().in('id', gone); if(d2.error) throw d2.error; }
      rds = rds.filter(rd=>!stale.includes(rd));
    }
    const have = new Set(rds.map(rdKey));
    const add = [...want].filter(d=>!have.has(d)).map(d=>({round_id:r.id, date:d, start_time:r.start_time||'08:30', calendar_id:r.calendar_id || (defCal()||{}).id || null}));
    if(add.length){ const {error} = await sb.from('round_dates').insert(add); if(ignoreDup(error)) throw error; }
    const q2 = await sb.from('round_dates').select('*').eq('round_id', r.id).gte('date', today()).eq('status','planned').order('date');
    if(q2.error) throw q2.error;
    rds = q2.data;
    if(!rds.length) return;
    const js = jobs.filter(j=>j.round_id===r.id && j.status==='active').sort((a,b)=>(a.round_order??1e9)-(b.round_order??1e9));
    const jid = new Set(js.map(j=>j.id));
    const qv = await sb.from('visits').select('id,job_id,round_date_id,date,start_time,duration_min,calendar_id,status,price,detached').in('round_date_id', rds.map(x=>x.id));
    if(qv.error) throw qv.error;
    const vs = qv.data;
    const wantJ = new Map(js.map(j=>[j.id, wantedFor(j, r, rds)]));
    // customers taken off the round (or paused), or not due on that date any more, come off it
    const drop = vs.filter(v=>v.status==='booked' && !v.detached && (!jid.has(v.job_id) || !wantJ.get(v.job_id).has(v.round_date_id))).map(v=>v.id);
    if(drop.length){ const {error} = await sb.from('visits').delete().in('id', drop); if(error) throw error; }
    const ins = [];
    for(const rd of rds){
      const mine = vs.filter(v=>v.round_date_id===rd.id && !drop.includes(v.id));
      for(const j of js) if(wantJ.get(j.id).has(rd.id) && !mine.some(v=>v.job_id===j.id))
        ins.push({job_id:j.id, account_id:j.account_id, round_date_id:rd.id, date:rd.date, duration_min:j.duration_min||30, calendar_id:rd.calendar_id, price:j.price, created_by_name:ME.name});
    }
    if(ins.length){ const {error} = await sb.from('visits').insert(ins); if(ignoreDup(error)) throw error; }
    // times: the round's start, then each customer's job length plus the drive to the next, in driving order
    const qv2 = await sb.from('visits').select('id,job_id,round_date_id,date,start_time,calendar_id,status,price,surcharge,detached').in('round_date_id', rds.map(x=>x.id)).neq('status','cancelled');
    if(qv2.error) throw qv2.error;
    for(const rd of rds){
      let t = hm(rd.start_time) || '08:30', prev = null;
      for(const j of js){
        const v = qv2.data.find(x=>x.round_date_id===rd.id && x.job_id===j.id); if(!v || v.detached) continue;
        if(prev) t = up5(addMin(t, (prev.duration_min||30) + drive(prev, j).min));
        prev = j;
        if(v.status!=='booked') continue;
        const patch = {};
        if(hm(v.start_time)!==t) patch.start_time = t;
        if(v.date!==rd.date) patch.date = rd.date;
        if(v.calendar_id!==rd.calendar_id) patch.calendar_id = rd.calendar_id;
        if(+v.price!==round2(+j.price + (+v.surcharge||0))) patch.price = round2(+j.price + (+v.surcharge||0));   // the first clean also carries its surcharge
        if(Object.keys(patch).length){ const {error} = await sb.from('visits').update(patch).eq('id', v.id); if(error) throw error; }
      }
    }
    kick();
  }
  async function planSafely(r){ try{ await planRound(r); }catch(e){ flash('Could not plan the round dates: ' + (e.message||e)); } }
  // keep every round planned about 6 months ahead (run when the Jobs page opens)
  let planned = false;
  async function planAll(){
    if(planned) return; planned = true;
    for(const r of rounds.filter(x=>x.active && x.next_date)){
      const last = roundDates.filter(d=>d.round_id===r.id).map(d=>d.date).sort().pop();
      if(!last || last < addDays(today(), HORIZON - 7*(r.frequency_weeks||4))) await planSafely(r);
    }
  }

  function roundStats(r){
    const l = jobs.filter(j=>j.round_id===r.id && j.status==='active');
    const next = roundDates.filter(d=>d.round_id===r.id && d.status==='planned' && d.date>=today()).map(d=>d.date).sort()[0];
    return {l, n:l.length, val:l.reduce((s,j)=>s+(+j.price||0),0), next};
  }
  function roundForm_(r){
    return `<div class="fields">
      <label class="f wide">Area<input id="rdName" value="${esc(r.name||'')}" placeholder="e.g. Hessle, Anlaby, Cottingham"></label>
      <label class="f">Next round date<input type="date" id="rdNext" value="${r.next_date||''}"></label>
      <label class="f">How often<select id="rdFreq">${freqOpts(r.id ? r : {frequency_weeks:4}, true)}</select></label>
      <label class="f">Calendar<select id="rdCal">${calOpts(r.calendar_id || (defCal()||{}).id)}</select></label>
      <label class="f">Start time<input type="time" id="rdTime" value="${hm(r.start_time)||'08:30'}"></label>
      <label class="f wide">Notes<input id="rdNotes" value="${esc(r.notes||'')}" placeholder="Where to park the van, key safe codes for the area…"></label>
    </div>`;
  }
  function viewRounds(){
    if(openRound) return viewRound(rounds.find(r=>r.id===openRound));
    const act = rounds.filter(r=>r.active), old = rounds.filter(r=>!r.active);
    return `<section class="card"><div class="svc-head"><h2>Window cleaning rounds</h2>${roundForm ? '' : `<button class="btn sm pri" type="button" id="rdNew">New round</button>`}</div>
      <p class="hint" style="margin-top:6px">One round per area, done every 4 weeks on the same day. Put in the next date for the round and it's planned every 4 weeks from then, about 6 months ahead, and each date goes into Google Calendar. Customers added to the round are booked on every future date. Everything else is ad hoc: book it from To book, or press + Add on a day in the Diary.</p>
      ${roundForm ? `<div class="ac-cform" style="padding:10px 0">${roundForm_({next_date:today()})}<div class="vb-actions"><button class="btn sm" type="button" id="rdCancel">Cancel</button><button class="btn sm pri" type="button" id="rdSave">Create round</button></div></div>` : ''}
      <div class="qlist" style="margin-top:8px">${act.map(r=>{ const s = roundStats(r);
        return `<div class="qitem"><div class="m"><b>${esc(r.name)}</b><small>${freqLabel(r.frequency_weeks, r.monthly)} · ${calDot(r.calendar_id)}${esc(calName(r.calendar_id))} · from ${hm(r.start_time)}</small><small>${s.n} customer${s.n===1?'':'s'} · ${s.next ? '<b>next '+fmtDay(s.next)+'</b>' : 'no date set'}</small></div>
          <div class="v">${gbp(s.val)}<small style="display:block;color:var(--muted);font-size:.72rem">per round</small></div>
          <div class="qacts"><button class="btn sm" type="button" data-rdopen="${r.id}">Open</button></div></div>`; }).join('') || (roundForm ? '' : '<p class="hint">No rounds yet.</p>')}
      ${old.length ? `<details><summary class="hint">Stopped rounds (${old.length})</summary>${old.map(r=>`<div class="qitem"><div class="m"><b>${esc(r.name)}</b></div><div class="qacts"><button class="btn sm" type="button" data-rdopen="${r.id}">Open</button></div></div>`).join('')}</details>` : ''}
      </div></section>`;
  }
  let rdMove = null;
  function viewRound(r){
    if(!r){ openRound = null; return viewRounds(); }
    const l = jobs.filter(j=>j.round_id===r.id && j.status!=='ended').sort((a,b)=>(a.round_order??1e9)-(b.round_order??1e9));
    const free = jobs.filter(j=>!j.round_id && j.status==='active' && j.service==='windows');
    const s = roundStats(r);
    const dates = roundDates.filter(d=>d.round_id===r.id && d.date>=today()).sort((a,b)=>a.date.localeCompare(b.date));
    const act = l.filter(j=>j.status==='active'), wants = new Map(act.map(j=>[j.id, wantedFor(j, r, dates)]));
    const onDate = d => act.filter(j=>wants.get(j.id).has(d.id));
    return `<section class="card">
      <button class="linkbtn" type="button" id="rdBack">← All rounds</button>
      <div class="svc-head" style="margin-top:6px"><h2>${esc(r.name)}</h2><span class="hint">${s.n} customers · ${gbp(s.val)} per round</span></div>
      <div style="margin-top:10px">${roundForm_(r)}</div>
      <div class="vb-actions" style="margin-top:8px"><button class="btn sm ${r.active?'del':''}" type="button" id="rdStop">${r.active?'Stop round':'Restart round'}</button><button class="btn sm pri" type="button" id="rdUpd">Save round</button></div>
    </section>
    <section class="card"><h2>Round dates</h2>
      ${!r.next_date ? `<p class="hint">Put in the next round date above and press Save round: it's then planned every ${r.monthly?'month':(r.frequency_weeks||4)+' weeks'} and added to ${esc(calName(r.calendar_id)||'the')} calendar.</p>` : !r.active ? `<p class="hint">This round is stopped, so no dates are planned.</p>` : ''}
      <div class="qlist" style="margin-top:8px">${dates.map(d=>`<div class="qitem ${d.status==='cancelled'?'jb-acj ended':''}"><div class="m"><b>${fmtDay(d.date)} ${pd(d.date).getFullYear()}</b><small>${d.status==='cancelled' ? 'Cancelled' : `${calDot(d.calendar_id)}${esc(calName(d.calendar_id))} · from ${hm(d.start_time)} · ${onDate(d).length} customer${onDate(d).length===1?'':'s'} · ${gbp(onDate(d).reduce((a,j)=>a+(+j.price||0),0))}`}${d.moved_from?` · moved from ${fmtDay(d.moved_from)}`:''}${d.gcal_error?` · <span class="jb-err">Calendar: ${esc(d.gcal_error)}</span>`:''}</small></div>
        <div class="qacts">${d.status==='cancelled' ? `<button class="btn sm" type="button" data-rdrestore="${d.id}">Restore</button>` : `<button class="btn sm" type="button" data-rdmove="${d.id}">Move</button><button class="btn sm" type="button" data-rdcancel="${d.id}">Cancel</button>`}</div>
        ${rdMove===d.id ? `<div class="fields jb-move wide"><label class="f">New date<input type="date" id="rmDate" value="${d.date}"></label><label class="f">Start time<input type="time" id="rmTime" value="${hm(d.start_time)}"></label>
          <div class="vb-actions wide"><button class="btn sm" type="button" id="rmCancel">Close</button><button class="btn sm pri" type="button" id="rmSave">Move round</button></div><p class="hint wide">Only this date moves; the next one stays ${r.monthly?'a month':(r.frequency_weeks||4)+' weeks'} after the original date.</p></div>` : ''}</div>`).join('') || (r.next_date && r.active ? '<p class="hint">Planning…</p>' : '')}</div>
    </section>
    <section class="card"><h2>Customers in driving order</h2>
      <div class="qlist" style="margin-top:8px">${l.map((j,i)=>`<div class="qitem jb-ri"><span class="jb-n">${i+1}</span><div class="m"><b><button class="linkbtn" type="button" data-goacc="${j.account_id}">${esc((j.accounts||{}).name||'')}</button></b><small>${esc(where(j))}${j.title?' · '+esc(j.title):''}</small><small>${freqLabel(j.frequency_weeks, j.monthly)} · ${everyTxt(j, r)}</small>${j.status==='paused'?'<small>Paused: not booked on round dates</small>':''}${i>0 ? `<small>🚐 ${esc(driveTxt(drive(l[i-1], j)))}</small>` : ''}</div>
        <div class="v">${gbp(+j.price||0)}</div>
        <div class="qacts"><button class="btn sm" type="button" data-up="${j.id}" ${i?'':'disabled'} aria-label="Move up">↑</button><button class="btn sm" type="button" data-down="${j.id}" ${i<l.length-1?'':'disabled'} aria-label="Move down">↓</button><button class="btn sm" type="button" data-rdrm="${j.id}">Remove</button></div></div>`).join('') || '<p class="hint">No customers on this round yet.</p>'}</div>
      <div class="fields one" style="margin-top:10px"><label class="f">Add a customer's window cleaning job<select id="rdAdd"><option value="">${free.length ? 'Choose…' : 'No window cleaning jobs without a round'}</option>${free.map(j=>`<option value="${j.id}">${esc((j.accounts||{}).name||'')} – ${esc(where(j))} (${gbp(+j.price||0)})</option>`).join('')}</select></label></div>
      <p class="hint">To add someone new, open their account → Jobs → Add job, and pick this round. They're booked on every future round date straight away.</p>
    </section>`;
  }
  async function saveOrder(l){
    for(let i=0;i<l.length;i++){ if(l[i].round_order!==i+1){ const {error} = await sb.from('jobs').update({round_order:i+1}).eq('id', l[i].id); if(error) throw error; l[i].round_order = i+1; } }
  }
  function roundVals(){ const f = readFreq($('rdFreq').value); return {name:$('rdName').value.trim(), next_date:$('rdNext').value||null, monthly:f.monthly, frequency_weeks:f.frequency_weeks||4, calendar_id:$('rdCal').value||null, start_time:$('rdTime').value||'08:30', notes:$('rdNotes').value.trim()||null}; }
  async function replan(r, msg){ await loadBase(); await planSafely(rounds.find(x=>x.id===r.id) || r); await loadBase(); if(msg) flash(msg); render(); }
  function wireRounds(){
    if(!openRound){
      if($('rdNew')) $('rdNew').onclick = ()=>{ roundForm = true; render(); };
      if($('rdCancel')) $('rdCancel').onclick = ()=>{ roundForm = false; render(); };
      if($('rdSave')) $('rdSave').onclick = async ()=>{ const v = roundVals(); if(!v.name){ flash('Give the round an area name'); return; }
        $('rdSave').disabled = true;
        const {data, error} = await sb.from('rounds').insert(v).select().single(); if(error){ flash(error.message); $('rdSave').disabled = false; return; }
        roundForm = false; openRound = data.id; await replan(data, v.next_date ? `${v.name} planned from ${fmtDay(v.next_date)}` : 'Round created'); };
      root().querySelectorAll('[data-rdopen]').forEach(b=> b.onclick = ()=>{ openRound = b.dataset.rdopen; rdMove = null; render(); });
      return;
    }
    const r = rounds.find(x=>x.id===openRound); if(!r) return;
    const l = jobs.filter(j=>j.round_id===r.id && j.status!=='ended').sort((a,b)=>(a.round_order??1e9)-(b.round_order??1e9));
    $('rdBack').onclick = ()=>{ openRound = null; rdMove = null; render(); };
    $('rdUpd').onclick = async ()=>{ const v = roundVals(); if(!v.name){ flash('Give the round an area name'); return; }
      $('rdUpd').disabled = true;
      const {error} = await sb.from('rounds').update(v).eq('id', r.id); if(error){ flash(error.message); $('rdUpd').disabled = false; return; }
      // customers on the round follow its calendar (each keeps their own frequency); future round dates follow its start time and calendar
      const e2 = (await sb.from('jobs').update({calendar_id:v.calendar_id}).eq('round_id', r.id)).error;
      const e3 = (await sb.from('round_dates').update({start_time:v.start_time, calendar_id:v.calendar_id}).eq('round_id', r.id).eq('status','planned').gte('date', today()).is('moved_from', null)).error;
      if(e2 || e3) flash((e2||e3).message);
      await replan({...r, ...v}, 'Round saved'); };
    $('rdStop').onclick = async ()=>{ const {error} = await sb.from('rounds').update({active:!r.active}).eq('id', r.id); if(error) flash(error.message); await replan({...r, active:!r.active}, r.active ? 'Round stopped: future dates removed' : 'Round restarted'); };
    root().querySelectorAll('[data-up],[data-down]').forEach(b=> b.onclick = async ()=>{
      const id = b.dataset.up || b.dataset.down, i = l.findIndex(j=>j.id===id), k = b.dataset.up ? i-1 : i+1;
      if(k<0 || k>=l.length) return; [l[i], l[k]] = [l[k], l[i]];
      try{ await saveOrder(l); }catch(e){ flash(e.message); } render(); clearTimeout(reorderT); reorderT = setTimeout(()=> replan(r), 1500); });
    root().querySelectorAll('[data-rdrm]').forEach(b=> b.onclick = async ()=>{ const {error} = await sb.from('jobs').update({round_id:null, round_order:null}).eq('id', b.dataset.rdrm); if(error) flash(error.message); await replan(r, 'Taken off the round and its future dates'); });
    $('rdAdd').onchange = async e=>{ const id = e.target.value; if(!id) return;
      // each customer keeps their own frequency: 4 weeks = every round, 8 = every 2nd, 12 = every 3rd, one-off = next round only
      const {error} = await sb.from('jobs').update({round_id:r.id, round_order:l.length+1, calendar_id:r.calendar_id}).eq('id', id);
      if(error) flash(error.message); await replan(r, r.next_date ? 'Added and booked on the future round dates' : 'Added to the round'); };
    root().querySelectorAll('[data-rdmove]').forEach(b=> b.onclick = ()=>{ rdMove = rdMove===b.dataset.rdmove ? null : b.dataset.rdmove; render(); });
    if($('rmSave')){
      $('rmCancel').onclick = ()=>{ rdMove = null; render(); };
      $('rmSave').onclick = async ()=>{ const d = roundDates.find(x=>x.id===rdMove), nd = $('rmDate').value, nt = $('rmTime').value || hm(d.start_time);
        if(!nd){ flash('Pick a date'); return; }
        const {error} = await sb.from('round_dates').update({date:nd, start_time:nt, moved_from: d.moved_from || (nd!==d.date ? d.date : null)}).eq('id', d.id);
        if(error){ flash(error.code==='23505' ? 'There\'s already a round date there' : error.message); return; }
        const e2 = (await sb.from('visits').update({date:nd}).eq('round_date_id', d.id).eq('status','booked').eq('detached', false)).error; if(e2) flash(e2.message);
        rdMove = null; await replan(r, `Round moved to ${fmtDay(nd)}`); };
    }
    root().querySelectorAll('[data-rdcancel]').forEach(b=> b.onclick = async ()=>{
      if(!confirmInline('rc'+b.dataset.rdcancel, 'Press Cancel again: nobody on the round is done that day. The next date stays where it is.')) return;
      const e1 = (await sb.from('round_dates').update({status:'cancelled'}).eq('id', b.dataset.rdcancel)).error;
      const e2 = (await sb.from('visits').update({status:'cancelled'}).eq('round_date_id', b.dataset.rdcancel).eq('status','booked')).error;
      if(e1 || e2) flash((e1||e2).message); kick(); await loadBase(); render(); });
    root().querySelectorAll('[data-rdrestore]').forEach(b=> b.onclick = async ()=>{
      const e1 = (await sb.from('round_dates').update({status:'planned'}).eq('id', b.dataset.rdrestore)).error;
      const e2 = (await sb.from('visits').update({status:'booked'}).eq('round_date_id', b.dataset.rdrestore).eq('status','cancelled')).error;
      if(e1 || e2) flash((e1||e2).message); await replan(r, 'Round date restored'); });
  }
  let reorderT = null;

  /* ---------- All jobs ---------- */
  function viewAll(){
    const s = q.trim().toLowerCase();
    const l = jobs.filter(j=>(showEnded || j.status!=='ended') && (!s || [(j.accounts||{}).name, j.line, j.postcode, j.title, SVC[j.service], 'jb-'+j.job_no].join(' ').toLowerCase().includes(s)))
      .sort((a,b)=>(a.next_due||'9999').localeCompare(b.next_due||'9999'));
    return `<section class="card">
      <div class="fields"><label class="f wide">Search<input id="jbQ" type="search" value="${esc(q)}" placeholder="Customer, address, postcode or job no."></label>
        <label class="ck" style="align-self:end"><input type="checkbox" id="jbEnded" ${showEnded?'checked':''}> Show finished jobs</label></div>
      <p class="hint">Add jobs from the customer's account (Accounts → customer → Jobs).</p>
      <div class="qlist">${l.map(j=>`<button type="button" class="ac-row" data-openacc="${j.account_id}">
        <span class="ac-n"><b>${esc((j.accounts||{}).name||'')}</b><small>JB-${j.job_no} · ${esc(SVC_SHORT[j.service])} · ${esc(where(j))}</small></span>
        <span class="ac-c"><small>${freqLabel(j.frequency_weeks, j.monthly)}</small><small>${calDot(j.calendar_id)}${esc(calName(j.calendar_id))}${j.round_id?' · '+esc((rounds.find(r=>r.id===j.round_id)||{}).name||''):''}</small></span>
        <span class="ac-q"><small>${gbp(+j.price||0)}</small><small>${dueText(j)}</small></span>
        <span class="pill ${j.status==='active'?'accepted':j.status==='paused'?'sent':'draft'}">${j.status==='active'?'Active':j.status==='paused'?'Paused':'Finished'}</span></button>`).join('') || '<p class="hint">No jobs yet.</p>'}</div></section>`;
  }
  function wireAll(){
    const re = ()=>{ const el = document.activeElement, pos = el && el.selectionStart; render(); const i = $('jbQ'); if(i && el && el.id==='jbQ'){ i.focus(); try{ i.setSelectionRange(pos,pos); }catch(e){} } };
    $('jbQ').oninput = e=>{ q = e.target.value; re(); };
    $('jbEnded').onchange = e=>{ showEnded = e.target.checked; render(); };
    root().querySelectorAll('[data-openacc]').forEach(b=> b.onclick = ()=>{ goJobsTab(b.dataset.openacc); ACCOUNTS.open(b.dataset.openacc); });
  }

  /* =====================================================================
     Account page: the customer's jobs and visits (rendered inside ACCOUNTS)
     ===================================================================== */
  let acc = {editing:null, prefill:null, bookFor:null, bookExtra:false}, accVisits = [];
  async function loadAccount(id){
    if(!cals.length || !loaded){ try{ await loadBase(); }catch(e){} }
    const [j, v] = await Promise.all([
      sb.from('jobs').select('*').eq('account_id', id).order('created_at'),
      sb.from('visits').select('*').eq('account_id', id).neq('status','cancelled').order('date', {ascending:false}).limit(200)
    ]);
    if(j.error) throw j.error; if(v.error) throw v.error;
    return {jobs:j.data, visits:v.data};
  }
  function guessSvc(s){ s = String(s||'').toLowerCase(); return /window/.test(s) ? 'windows' : /gutter|fascia|soffit/.test(s) ? 'gutters' : /roof|moss/.test(s) ? 'roof' : /render|soft wash/.test(s) ? 'render' : /solar|panel/.test(s) ? 'solar' : /pressure|patio|drive|jet/.test(s) ? 'pressure' : 'other'; }
  // names: the quote sections this job is for (all of them when not given); withFixed: include travel/access
  // a regular window quote's First Clean Surcharge comes off the per-visit price and is charged on the first clean only
  function surchargeOf(qt, names, wf){
    if(!wf) return 0;
    const opt = optionsOf(qt), vat = 1 + (opt.vatRate||0)/100;
    return Math.round((qt.lines||[]).filter(g=>/^Windows/.test(g.name) && (!names || names.includes(g.name)))
      .reduce((t,g)=>t + fcSplit(g.lines||[]).once, 0) * vat * 100) / 100;
  }
  function withSurcharge(p, qt, names){
    const fs = surchargeOf(qt, names, p.frequency_weeks);
    return fs > 0 ? {...p, price:Math.max(0, Math.round((p.price - fs)*100)/100), first_surcharge:fs} : p;
  }
  // the quote's job sheet for this job: just the sections it covers (and the travel / set-up lines on the first job)
  const SEC_KEY = {Windows:'windows', Gutters:'gutters', 'Roof cleaning':'roof', 'Pressure washing':'pressure', 'Render soft wash':'render', 'Solar panels':'solar'};
  const secOf = n => Object.keys(SEC_KEY).find(k=> String(n||'').startsWith(k)) || '';
  function jobSheet(qt, names, withFixed){
    const ws = qt.worksheet, keep = n => !names || names.includes(n) || (withFixed!==false && !secOf(n));
    const base = {quote_no:qt.quote_no, quote_id:qt.id, sections:names||null};
    if(!ws) return Object.assign(base, {legacy:true, groups:(qt.lines||[]).filter(g=>keep(g.name))});
    const secs = names ? names.map(secOf) : null;
    const inputs = Object.fromEntries(Object.entries(ws.inputs||{}).filter(([k])=> !secs || secs.some(x=>SEC_KEY[x]===k)));
    const tasks = (ws.tasks||[]).filter(t=> !secs || !secOf(t.label) && !/^Tower/.test(t.label) || secs.includes(secOf(t.label)) || (/^Tower/.test(t.label) && secs.includes('Roof cleaning')));
    return Object.assign(base, ws, {groups:(ws.groups||[]).filter(g=>keep(g.name)), materials:(ws.materials||[]).filter(m=>keep(m.group)), inputs, tasks,
      onsite_h: names ? Math.round(tasks.reduce((t,x)=>t+x.hours,0)*100)/100 : ws.onsite_h});
  }
  function sheetExtras(sheet){
    const x = {quote_detail:sheet};
    if(sheet && +sheet.onsite_h > 0) x.duration_min = Math.max(15, Math.ceil(sheet.onsite_h*60/5)*5);
    if(sheet && sheet.job_notes) x.notes = sheet.job_notes;
    return x;
  }
  function prefillFromQuote(qt, names, withFixed){
    const p = prefillFromQuote0(qt, names, withFixed);
    return Object.assign(p, withDiscount(p, qt, names && names.length ? names : null, withFixed), sheetExtras(jobSheet(qt, names && names.length ? names : null, withFixed)));
  }
  // the quote's discounts for the sections this job covers (amounts before VAT on the quote; the job is priced with VAT)
  function quoteDiscount(qt, names, withFixed, regular){
    const opt = optionsOf(qt), f = (qt.state||{}).form||{}, vat = 1 + (opt.vatRate||0)/100, parts = []; let off = 0;
    const keyOf = n => (DISC.find(([, m])=>m(n))||[])[0];
    const take = (s, scale)=>{ const d = round2(((+s.pre||0) - (+s.sub||0)) * scale); if(!(d > 0.004)) return; off += d;
      const k = keyOf(s.name), why = k ? String(f['ds'+k+'R']||'').trim() : '', v = k ? +f['ds'+k+'V']||0 : 0, pct = k && f['ds'+k+'T']!=='gbp';
      parts.push(`${why || 'Discount'} (${v ? (pct ? `${v}% off` : `${gbp(v * vat)} off`) : `${gbp(d * vat)} off`} ${s.name})`); };
    opt.sections.filter(s=>!names || names.includes(s.name)).forEach(s=>{
      let sc = 1;
      // on a regular window clean, the share of the discount that came off the First Clean Surcharge stays with the surcharge
      if(regular && /^Windows/.test(s.name) && +s.pre > 0){ const g = (qt.lines||[]).find(x=>x.name===s.name);
        const raw = g ? (g.lines||[]).filter(l=>l.label===FCS).reduce((t,l)=>t+(+l.amt||0),0) : 0; sc = Math.max(0, 1 - raw / s.pre); }
      take(s, sc); });
    if(withFixed!==false) (opt.fixed||[]).forEach(s=>take(s, 1));
    if(+opt.adj < 0){ off += -opt.adj; parts.push(`Discount (${gbp(-opt.adj * vat)} off the whole quote)`); }   // pickPrice takes it off every job from the quote
    return {off:round2(off * vat), note:parts.join(' + ')};
  }
  function withDiscount(p, qt, names, withFixed){
    const d = quoteDiscount(qt, names, withFixed, !!p.frequency_weeks);
    if(!(d.off > 0)) return {};
    return {base_price:round2((+p.price||0) + d.off), discount_type:'gbp', discount_value:d.off, discount_note:d.note, discount_ask:true};
  }
  function prefillFromQuote0(qt, names, withFixed){
    const f = ((qt.state||{}).form||{});
    if(names && names.length){
      const opt = optionsOf(qt), p = pickPrice(opt, names, withFixed);
      const svc = guessSvc(names[0]), wf = names.some(n=>/^Windows/.test(n)) && f['on-wn'] ? (+f.wnFreq || null) : null;
      return withSurcharge({service:svc, title:names.join(', '), price:p.total, line:qt.address||'', postcode:qt.postcode||'', quote_id:qt.id, portfolio_site_id:qt.portfolio_site_id||null, frequency_weeks:wf,
        quote_sections: p.all ? null : names}, qt, names);
    }
    const groups = (qt.lines||[]).map(g=>g.name).filter(Boolean);
    const svc = guessSvc(groups[0]||'');
    const wf = svc==='windows' && f['on-wn'] ? (+f.wnFreq || null) : null;   // window quotes say how often
    return withSurcharge({service:svc, title:groups.join(', '), price:+qt.total||0, line:qt.address||'', postcode:qt.postcode||'', quote_id:qt.id, portfolio_site_id:qt.portfolio_site_id||null, frequency_weeks:wf}, qt, null);
  }
  // job discounts: price is what's charged; base_price is the price before the discount
  function jobNet(base, type, val){ base = +base||0; val = Math.max(0, +val||0); if(!val) return base;
    const off = type==='pct' ? base*Math.min(val,100)/100 : Math.min(val, base); return Math.round((base-off)*100)/100; }
  function discText(j){ if(!(+j.discount_value>0) || !j.discount_type) return '';
    const what = j.discount_type==='pct' ? `${+j.discount_value}% off` : `${gbp(+j.discount_value)} off`;
    return `${what} ${gbp(+j.base_price||0)}${j.discount_first_only?' · first visit only':''}${j.discount_note?' · '+j.discount_note:''}`; }
  function jobForm(d, j){
    const props = d.props || [];
    const pickAddr = props.find(p=>p.id===j.address_id) || (j.line ? props.find(p=>(p.line||'').toLowerCase()===String(j.line).toLowerCase()) : null) || (!j.id && props.length===1 ? props[0] : null);
    return `<div class="fields ac-cform jb-form" style="padding:10px 0;border-bottom:1px solid var(--line)">
      ${j.quote_detail && !j.id ? `<details class="wide jb-carry"><summary>Carried over from the quote: ${(j.quote_detail.groups||[]).reduce((t,g)=>t+(g.lines||[]).length,0)} priced lines${(j.quote_detail.materials||[]).length?`, ${j.quote_detail.materials.length} materials`:''}${j.quote_detail.onsite_h?`, about ${fmtHrs(j.quote_detail.onsite_h)} on site`:''}</summary>${sheetHTML(j.quote_detail, null)}</details>` : ''}
      ${j.portfolio_site_id && !j.id ? `<p class="hint wide" style="margin:0">For a portfolio property – this job shows on the property's page, and the property's status follows its visits.</p>` : ''}
      ${props.length ? `<label class="f wide">Address<select id="jfAddr"><option value="">Type an address below</option>${props.map(p=>`<option value="${p.id}" ${pickAddr&&pickAddr.id===p.id?'selected':''}>${esc([p.line,p.postcode].filter(Boolean).join(', '))}</option>`).join('')}</select></label>` : ''}
      <label class="f">Address line<input id="jfLine" value="${esc(pickAddr ? pickAddr.line||'' : j.line||'')}"></label>
      <label class="f">Postcode<input id="jfPc" value="${esc(pickAddr ? pickAddr.postcode||'' : j.postcode||'')}"></label>
      <label class="f">Service<select id="jfSvc">${Object.entries(SVC).map(([k,v])=>`<option value="${k}" ${(j.service||'windows')===k?'selected':''}>${v}</option>`).join('')}</select></label>
      <label class="f">Price before discount (£)<input id="jfPrice" type="number" step="0.01" min="0" inputmode="decimal" value="${j.base_price!=null?+j.base_price:j.price!=null?+j.price:''}"></label>
      <label class="f">Discount<span class="inrow"><select id="jfDT" aria-label="Discount type" style="flex:0 0 64px;width:64px"><option value="pct" ${j.discount_type!=='gbp'?'selected':''}>%</option><option value="gbp" ${j.discount_type==='gbp'?'selected':''}>£</option></select><input id="jfDV" type="number" step="0.5" min="0" inputmode="decimal" value="${+j.discount_value||0}"></span></label>
      <label class="f">Discount reason<input id="jfDR" value="${esc(j.discount_note||'')}" placeholder="e.g. Neighbour discount"></label>
      <div class="f"><span>Charged per visit</span><b id="jfNet" style="font-size:1.05rem;color:var(--ink)"></b></div>
      <div class="f wide jf-dscope"><span>Regular job – apply the discount to</span><span class="inrow" style="gap:16px;flex-wrap:wrap">
        <label class="ck"><input type="radio" name="jfDS" value="all" ${j.id && !j.discount_first_only ? 'checked' : ''}> Every visit</label>
        <label class="ck"><input type="radio" name="jfDS" value="first" ${j.id && j.discount_first_only ? 'checked' : ''}> The first visit only</label></span>
        ${!j.id ? `<small class="hint">${j.discount_ask ? 'Carried over from the quote. ' : ''}Choose one before saving.</small>` : ''}</div>
      <label class="f jf-fcs">First Clean Surcharge (£)<input id="jfFcs" type="number" step="0.01" min="0" inputmode="decimal" value="${+j.first_surcharge>0 ? +j.first_surcharge : ''}" placeholder="0"><small class="hint">Added to the first clean only</small></label>
      <label class="f wide">What's included<input id="jfTitle" value="${esc(j.title||'')}" placeholder="e.g. Front & back, conservatory, frames every 3rd clean"></label>
      <label class="f">How often<select id="jfFreq">${freqOpts(j)}</select></label>
      <label class="f">Next due<input id="jfDue" type="date" value="${j.next_due||''}"></label>
      ${!j.id ? `<label class="f">First visit (optional)<input id="jfV1" type="date"><small class="hint">Books it straight away · <button class="linkbtn" type="button" id="jfV1p">Pick from the diary</button></small></label><label class="f">First visit time<input id="jfV1t" type="time"></label><div class="wide" id="jfPick" hidden></div>` : ''}
      <label class="f">Round<select id="jfRound">${roundOpts(j.round_id)}</select><small class="hint">On a 4-weekly round: 8 weeks = every 2nd round, 12 = every 3rd</small></label>
      <label class="f">Calendar<select id="jfCal">${calOpts(j.calendar_id || (defCal()||{}).id)}</select></label>
      <label class="f">Takes (minutes)<input id="jfDur" type="number" min="5" step="5" value="${j.duration_min||30}"></label>
      ${j.id ? `<label class="f">Status<select id="jfStatus">${[['active','Active'],['paused','Paused'],['ended','Finished']].map(([k,v])=>`<option value="${k}" ${j.status===k?'selected':''}>${v}</option>`).join('')}</select></label>` : ''}
      <label class="f wide">Access notes<input id="jfNotes" value="${esc(j.notes||'')}" placeholder="Gate code, side access, dog, where the tap is…"></label>
      <div class="vb-actions wide">${j.id ? `<button class="btn sm del" type="button" id="jfDel">Delete job</button>` : ''}<button class="btn sm" type="button" id="jfCancel">Cancel</button><button class="btn sm pri" type="button" id="jfSave">${j.id?'Save job':'Add job'}</button></div>
    </div>`;
  }
  function accountHTML(d){
    if(pendingProp && pendingProp.acc===d.acc.id){ acc.editing = 'new'; acc.prefill = pendingProp.p; acc.bookFor = null; pendingProp = null; }
    const J = d.jobsData || {jobs:[], visits:[]};
    const up = J.visits.filter(v=>v.status==='booked').sort((a,b)=>(a.date+(a.start_time||'')).localeCompare(b.date+(b.start_time||'')));
    const past = J.visits.filter(v=>v.status!=='booked');
    const jobName = id => { const j = J.jobs.find(x=>x.id===id); return j ? `${SVC_SHORT[j.service]}${j.line?' · '+j.line:''}` : ''; };
    // a job that already has visits booked shows the next one, not "due", so it doesn't look like it still needs booking
    const bookedOf = id => up.filter(v=>v.job_id===id);
    const doneOf = id => past.filter(v=>v.job_id===id && v.status==='done');
    const jobState = j => { if(j.status!=='active') return j.status==='paused'?'Paused':'Finished';
      const b = bookedOf(j.id); if(!b.length) return dueText(j) + ' · not booked';
      return `Booked ${fmtDay(b[0].date)}${b.length>1?` (+${b.length-1} more)`:''}`; };
    const vrow = v => `<div class="jb-v ${v.status}"><div class="jb-t">${fmtDay(v.date)}<small>${v.start_time?hm(v.start_time):''}</small></div>
      <div class="m">${calDot(v.calendar_id)}<b>${esc(jobName(v.job_id))}${v.extra?' <span class="hint">· another visit</span>':''}</b><small>${esc(calName(v.calendar_id))}${v.done_by_name&&v.status==='done'?' · done by '+esc(v.done_by_name):''}${v.notes?' · '+esc(v.notes):''}</small></div>
      <div class="v">${gbp(+v.price||0)}${+v.surcharge>0?`<small>incl. ${gbp(+v.surcharge)} first clean</small>`:''}${+v.discount>0?`<small>less ${gbp(+v.discount)} discount</small>`:''}${v.status!=='booked'?`<small class="pill ${v.status==='done'?'accepted':'declined'}">${VST[v.status]}</small>`:''}</div>
      <div class="qacts">${v.status==='booked' ? `<button class="btn sm pri" type="button" data-vdone="${v.id}">Done</button><button class="btn sm" type="button" data-vmove="${v.id}">Move</button>` : `<button class="btn sm" type="button" data-vundo="${v.id}">Undo</button>`}</div>
      ${moving===v.id ? `<div class="fields jb-move wide"><label class="f">Date<input type="date" id="mvDate" value="${v.date}"></label><label class="f">Time<input type="time" id="mvTime" value="${hm(v.start_time)}"></label><label class="f">Calendar<select id="mvCal">${calOpts(v.calendar_id)}</select></label><label class="f">Note<input id="mvNote" value="${esc(v.notes||'')}"></label>
        <div class="vb-actions wide"><button class="btn sm del" type="button" id="mvDel">Cancel booking</button><button class="btn sm" type="button" id="mvCancel">Close</button><button class="btn sm pri" type="button" id="mvSave">Save</button></div></div>` : ''}</div>`;
    return `<section class="card">
      <div class="svc-head"><h2>Jobs</h2>${acc.editing ? '' : `<button class="btn sm pri" type="button" id="jaNew">+ Add job</button>`}</div>
      <div class="qlist" style="margin-top:8px">
      ${acc.editing==='new' ? jobForm(d, acc.prefill || {}) : ''}
      ${J.jobs.map(j=> acc.editing===j.id ? jobForm(d, j) : `<div class="qitem jb-acj ${j.status}"><div class="m"><b>${esc(SVC[j.service])}${j.title?` <span class="hint">· ${esc(j.title)}</span>`:''}</b><small>JB-${j.job_no} · ${esc(where(j)||'no address')}</small>
          <small>${freqLabel(j.frequency_weeks, j.monthly)}${j.round_id?' · '+esc((rounds.find(r=>r.id===j.round_id)||{}).name||'round'):''} · ${calDot(j.calendar_id)}${esc(calName(j.calendar_id))} · <b class="${j.status==='active'&&!bookedOf(j.id).length&&(!j.next_due||j.next_due<=addDays(today(),horizon))?'jb-od':''}">${jobState(j)}</b></small>${j.notes?`<small>Access: ${esc(j.notes)}</small>`:''}</div>
          <div class="v">${gbp(+j.price||0)}${discText(j)?`<small>${esc(discText(j))}</small>`:''}${+j.first_surcharge>0?`<small>+ ${gbp(+j.first_surcharge)} first clean</small>`:''}</div>
          <div class="qacts">${j.status==='active' ? `${!bookedOf(j.id).length ? `<button class="btn sm pri" type="button" data-jbook="${j.id}">${doneOf(j.id).length?'Book next':'Book'}</button>` : ''}${bookedOf(j.id).length || doneOf(j.id).length ? `<button class="btn sm" type="button" data-jextra="${j.id}" title="Another visit for the same work – the report stays open">+ Another visit</button>` : ''}` : ''}${j.quote_detail ? `<button class="btn sm" type="button" data-jsheet="${j.id}">Job sheet</button>` : ''}<button class="btn sm" type="button" data-jrep="${j.id}">Report</button><button class="btn sm" type="button" data-jedit="${j.id}">Edit</button></div>
          ${acc.bookFor===j.id ? `<div class="fields jb-move wide"><p class="hint wide" style="margin:0">${acc.bookExtra ? 'Another visit for the same work (e.g. a second day to finish). The job\'s report and photos stay open.' : doneOf(j.id).length ? 'The next visit. The report and photos so far are filed into the work history when you book it.' : 'The first visit for this job.'}</p><label class="f">Date<input type="date" id="jbDate" value="${j.next_due && j.next_due>today() ? j.next_due : addDays(today(),1)}"></label><label class="f">Time<input type="time" id="jbTime"></label><label class="f">Calendar<select id="jbCal">${calOpts(j.calendar_id || (defCal()||{}).id)}</select></label><div class="wide" id="jbPick"></div>
            <div class="vb-actions wide"><button class="btn sm" type="button" id="jbCancel">Cancel</button><button class="btn sm pri" type="button" id="jbGo">${acc.bookExtra?'Add visit':'Book visit'}</button></div></div>` : ''}</div>`).join('')}
      ${!J.jobs.length && acc.editing!=='new' ? `<p class="hint">No jobs yet. Add their regular window clean or a one-off job here${d.quotes.some(q=>q.status==='accepted') ? ', or press Make job on an accepted quote' : ''}.</p>` : ''}
      </div></section>
      <section class="card"><h2>Booked</h2><div class="qlist" style="margin-top:8px">${up.map(vrow).join('') || '<p class="hint">Nothing booked.</p>'}</div></section>
      ${past.length ? `<section class="card"><h2>History</h2><div class="qlist" style="margin-top:8px">${past.slice(0,30).map(vrow).join('')}</div></section>` : ''}`;
  }
  function wireAccount(d, reload){
    const el = $('view-accounts');
    const J = d.jobsData || {jobs:[], visits:[]};
    accVisits = J.visits;
    const again = async soft=>{ if(soft===true){ ACCOUNTS.rerender(); return; } await reload(); };
    if($('jaNew')) $('jaNew').onclick = ()=>{ acc.editing = 'new'; acc.prefill = null; again(true); };
    el.querySelectorAll('[data-jedit]').forEach(b=> b.onclick = ()=>{ acc.editing = b.dataset.jedit; acc.bookFor = null; again(true); });
    el.querySelectorAll('[data-jrep]').forEach(b=> b.onclick = ()=> report(b.dataset.jrep));
    el.querySelectorAll('[data-jsheet]').forEach(b=> b.onclick = ()=> showSheet(b.dataset.jsheet));
    el.querySelectorAll('[data-jbook]').forEach(b=> b.onclick = ()=>{ acc.bookFor = acc.bookFor===b.dataset.jbook && !acc.bookExtra ? null : b.dataset.jbook; acc.bookExtra = false; again(true); });
    el.querySelectorAll('[data-jextra]').forEach(b=> b.onclick = ()=>{ acc.bookFor = acc.bookFor===b.dataset.jextra && acc.bookExtra ? null : b.dataset.jextra; acc.bookExtra = true; again(true); });
    if($('jbGo')){
      const bj = J.jobs.find(x=>x.id===acc.bookFor);
      const po = {cal:()=>$('jbCal').value, job:()=>bj||{}, date:()=>$('jbDate').value, start: bj && bj.next_due && bj.next_due > today() ? monday(bj.next_due) < addDays(today(),1) ? addDays(today(),1) : monday(bj.next_due) : addDays(today(),1),
        pick:(d, tm)=>{ $('jbDate').value = d; $('jbTime').value = tm || ''; }};
      dayPicker($('jbPick'), po);
      $('jbCal').onchange = ()=> dayPicker($('jbPick'), po);
      $('jbCancel').onclick = ()=>{ acc.bookFor = null; again(true); };
      $('jbGo').onclick = async ()=>{ const j = J.jobs.find(x=>x.id===acc.bookFor); if(!j || !$('jbDate').value) return;
        $('jbGo').disabled = true;
        try{ if(acc.bookExtra) await book([j], $('jbDate').value, $('jbCal').value, $('jbTime').value, true);
          else { const r = await bookSpread(j, $('jbDate').value, $('jbCal').value, $('jbTime').value); if(Array.isArray(r) && r.length > 1){ flash(`Booked over ${r.length} days, ${fmtDay(r[0].date)} to ${fmtDay(r[r.length-1].date)}`); acc.bookFor = null; loaded = false; await again(); return; } }
          flash(`${acc.bookExtra?'Another visit added':'Booked'} for ${fmtDay($('jbDate').value)}`); acc.bookFor = null; acc.bookExtra = false; }catch(e){ flash('Could not book: ' + e.message); }
        loaded = false; await again(); };
    }
    if($('jfV1')){
      const po = {cal:()=>$('jfCal').value, job:()=>({postcode:fmtPc($('jfPc').value)||'', duration_min:Math.max(5, +$('jfDur').value||30)}), date:()=>$('jfV1').value,
        pick:(dd, tm)=>{ $('jfV1').value = dd; $('jfV1t').value = tm || ''; }};
      const open = e=>{ if(e && e.preventDefault && e.target===$('jfV1')) e.preventDefault(); const h = $('jfPick'); if(!h.hidden && e && e.target===$('jfV1p')){ h.hidden = true; return; } h.hidden = false; dayPicker(h, po); };
      $('jfV1p').onclick = open; $('jfV1').addEventListener('mousedown', open); $('jfV1').addEventListener('focus', ()=>{ if($('jfPick').hidden) open(); });
      $('jfCal').addEventListener('change', ()=>{ if(!$('jfPick').hidden) dayPicker($('jfPick'), po); });
      $('jfDur').addEventListener('change', ()=>{ if(!$('jfPick').hidden) dayPicker($('jfPick'), po); });
    }
    if($('jfAddr')) $('jfAddr').onchange = e=>{ const p = (d.props||[]).find(x=>x.id===e.target.value); if(p){ $('jfLine').value = p.line||''; $('jfPc').value = p.postcode||''; } };
    if($('jfRound')) $('jfRound').onchange = e=>{ const r = rounds.find(x=>x.id===e.target.value); if(r){ if(!$('jfFreq').value) $('jfFreq').value = r.monthly ? 'm' : String(r.frequency_weeks); if(r.calendar_id) $('jfCal').value = r.calendar_id; if($('jfSvc').value!=='windows') $('jfSvc').value = 'windows'; } };
    if($('jfSave')){
      const dScope = ()=>{ const r = document.querySelector('input[name="jfDS"]:checked'); return r ? r.value : ''; };
      const showNet = ()=>{ const b = +$('jfPrice').value||0, n = jobNet(b, $('jfDT').value, $('jfDV').value), reg = !!$('jfFreq').value;
        const w = document.querySelector('.jf-dscope'); if(w) w.hidden = !(reg && n<b);
        $('jfNet').textContent = reg && n<b && dScope()==='first' ? `${gbp(n)} first visit, then ${gbp(b)}` : gbp(n) + (n<b ? ` (${gbp(b-n)} off)` : ''); };
      ['jfPrice','jfDT','jfDV','jfFreq'].forEach(id=>{ $(id).addEventListener('input', showNet); $(id).addEventListener('change', showNet); });
      document.querySelectorAll('input[name="jfDS"]').forEach(r=> r.addEventListener('change', showNet)); showNet();
      const showFcs = ()=>{ const w = document.querySelector('.jf-fcs'); if(w) w.hidden = !$('jfFreq').value && !(+$('jfFcs').value>0); };
      $('jfFreq').addEventListener('change', showFcs); showFcs();
      $('jfCancel').onclick = ()=>{ acc.editing = null; acc.prefill = null; again(true); };
      $('jfSave').onclick = async ()=>{
        const id = acc.editing, old = J.jobs.find(x=>x.id===id) || {};
        const v = {account_id:d.acc.id, address_id:($('jfAddr')||{}).value||null, line:$('jfLine').value.trim()||null, postcode:fmtPc($('jfPc').value)||null,
          service:$('jfSvc').value, title:$('jfTitle').value.trim()||null, ...jobPrice(), ...readFreq($('jfFreq').value),
          first_surcharge:Math.max(0, Math.round((+$('jfFcs').value||0)*100)/100), next_due:$('jfDue').value||null, round_id:$('jfRound').value||null, calendar_id:$('jfCal').value||null, duration_min:Math.max(5, +$('jfDur').value||30), notes:$('jfNotes').value.trim()||null};
        if($('jfStatus')) v.status = $('jfStatus').value;
        if(v.discount_type==='pct' && v.discount_value>100){ flash('A discount can\'t be more than 100%'); return; }
        v.discount_first_only = false;
        if(v.discount_value>0 && (v.frequency_weeks || v.monthly)){
          const sc = dScope(); if(!sc){ flash('Choose whether the discount is for every visit or the first visit only'); document.querySelector('.jf-dscope').scrollIntoView({block:'center'}); return; }
          if(sc==='first'){ v.discount_first_only = true; v.price = v.base_price; }   // the first visit gets the discount; later visits are full price
        }
        if(!v.line && !v.postcode){ flash('Add the address for this job'); return; }
        if(!(v.price>0) && !(v.base_price>0 && v.discount_value>0) && !confirmInline('jf0', 'No price set. Press Save again to save it at £0.')) return;
        if(v.round_id && v.round_id!==old.round_id){ v.round_order = jobs.filter(j=>j.round_id===v.round_id).length + 1; }
        if(!v.round_id) v.round_order = null;
        if(id==='new'){ v.created_by_name = ME.name; if(acc.prefill && acc.prefill.portfolio_site_id) v.portfolio_site_id = acc.prefill.portfolio_site_id; if(acc.prefill && acc.prefill.quote_id){ v.quote_id = acc.prefill.quote_id; if(acc.prefill.quote_sections) v.quote_sections = acc.prefill.quote_sections; if(acc.prefill.quote_detail) v.quote_detail = acc.prefill.quote_detail; } }
        $('jfSave').disabled = true;
        const r = id==='new' ? await sb.from('jobs').insert(v).select('id,account_id,price,duration_min,calendar_id').single() : await sb.from('jobs').update(v).eq('id', id);
        if(r.error){ flash('Could not save: ' + r.error.message); $('jfSave').disabled = false; return; }
        if(id==='new' && $('jfV1') && $('jfV1').value){ try{ await bookSpread(r.data, $('jfV1').value, v.calendar_id, $('jfV1t').value); }catch(e){ flash('Job saved, but the first visit wasn\'t booked: ' + e.message); } }
        flash(id==='new' ? (v.round_id ? 'Job added to the round' : 'Job added – it\'s in Jobs → To book until it\'s booked') : 'Job saved');
        const touched = [...new Set([old.round_id, v.round_id].filter(Boolean))];
        if(touched.length){ try{ await loadBase(); for(const rid of touched) await planRound(rounds.find(x=>x.id===rid)); }catch(e){ flash('Could not update the round dates: ' + (e.message||e)); } }
        acc.editing = null; acc.prefill = null; loaded = false; await again();
      };
      if($('jfDel')) $('jfDel').onclick = async ()=>{ if(!confirmInline('jfd', 'Press again to delete this job and its bookings (history included). To keep the history, set it to Finished instead.')) return;
        const {error} = await sb.from('jobs').delete().eq('id', acc.editing); if(error){ flash(error.message); return; }
        kick(); acc.editing = null; loaded = false; await again(); };
    }
    wireVisitActions(async soft=>{ if(soft===true) return again(true); loaded = false; await again(); }, el);
  }
  function jobPrice(){
    const base = Math.round((+$('jfPrice').value||0)*100)/100, val = Math.max(0, +$('jfDV').value||0), type = $('jfDT').value;
    return {base_price:base, price:jobNet(base, type, val), discount_type:val ? type : null, discount_value:val, discount_note:val ? ($('jfDR').value.trim()||null) : null};
  }
  function startFromQuote(qt, names, withFixed){ acc.editing = 'new'; acc.prefill = prefillFromQuote(qt, names, withFixed); acc.bookFor = null; }

  /* ---------- the job's customer report (supabase/job-reports.sql) ----------
     The report and photos live with the job: written up over as many visits as the job takes (photos taken on
     Today land here too), shown to the customer when ticked, then filed into the work history when the work is
     finished so the job starts a fresh report for its next visit. */
  const COND = [['light','Light – routine debris'],['moderate','Moderate – full in places'],['heavy','Heavy – blocked / overflowing'],['veg','Vegetation growing']];
  const WORK_DEF = {gutters:'All gutters cleared of moss, leaves and debris. Outlets and downpipes checked and flushed. Waste bagged and removed from site.', windows:'Windows, frames and sills cleaned.', roof:'Roof cleaned.', pressure:'Hard surfaces pressure washed.', render:'Render soft washed with a low-pressure biocide wash and rinsed down.', solar:'Solar panels cleaned with pure water and a soft brush, and rinsed spot-free.'};
  const PB = 'visit-photos';
  let rp = null;   // the open report: {job, visits, photos, filed, urls, onClose}
  async function report(jobId, onClose){
    let host = $('jrModal');
    if(!host){ host = document.createElement('div'); host.id = 'jrModal'; host.className = 'jr-modal'; document.body.appendChild(host); }
    host.hidden = false; host.innerHTML = `<div class="jr-box card"><p class="hint">Loading the job…</p></div>`;
    document.body.classList.add('jr-open');
    const [j, v, ph, fr] = await Promise.all([
      sb.from('jobs').select('id,job_no,account_id,service,title,line,postcode,price,frequency_weeks,monthly,status,report,report_shared,portfolio_site_id,calendar_id,duration_min,quote_detail,accounts(name)').eq('id', jobId).maybeSingle(),
      sb.from('visits').select('id,date,start_time,status,skip_reason,notes,extra,calendar_id').eq('job_id', jobId).neq('status','cancelled').order('date', {ascending:false}).limit(60),
      sb.from('visit_photos').select('id,visit_id,kind,path,caption,name,share,report_id,created_at').eq('job_id', jobId).order('created_at'),
      sb.from('job_reports').select('id,done_on,service,report,shared,created_by_name,created_at').eq('job_id', jobId).order('created_at', {ascending:false})]);
    if(j.error || !j.data){ host.innerHTML = `<div class="jr-box card"><p class="note b">Could not open the job: ${esc((j.error||{}).message||'not found')}</p><button class="btn" type="button" data-jrclose>Close</button></div>`; bindClose(); return; }
    rp = {job:j.data, visits:v.data||[], photos:ph.data||[], filed:fr.data||[], urls:{}, onClose};
    rp.job.report = Object.assign({work:'', condition:'', issues:'', recommend:''}, rp.job.report||{});
    await signAll(); drawReport();
  }
  async function signAll(){
    const need = rp.photos.map(p=>p.path).filter(x=>!rp.urls[x]);
    if(!need.length) return;
    const {data} = await sb.storage.from(PB).createSignedUrls(need, 60*60*6);
    (data||[]).forEach(d=>{ if(d.signedUrl) rp.urls[d.path] = d.signedUrl; });
  }
  function bindClose(){
    const host = $('jrModal');
    host.querySelectorAll('[data-jrclose]').forEach(b=> b.onclick = closeReport);
    host.onclick = e=>{ if(e.target===host) closeReport(); };
  }
  function closeReport(){ const host = $('jrModal'); if(host){ host.hidden = true; host.innerHTML = ''; } document.body.classList.remove('jr-open'); const cb = rp && rp.onClose; rp = null; if(cb) cb(); }
  function drawReport(){
    const J = rp.job, r = J.report, cur = rp.photos.filter(p=>!p.report_id), vById = Object.fromEntries(rp.visits.map(x=>[x.id, x]));
    // the visits this report covers: since the last report was filed (and anything still booked)
    const since = rp.filed[0] ? String(rp.filed[0].done_on||'') : '', open = rp.visits.filter(x=> !since || x.date > since || x.status==='booked');
    const done = rp.visits.filter(x=>x.status==='done'), booked = rp.visits.filter(x=>x.status==='booked');
    const tile = p => { const u = rp.urls[p.path], vis = p.visit_id && vById[p.visit_id];
      return `<div class="pf-ph ${p.share?'shared':''}"><span class="pf-stage">${p.kind==='before'?'Before':p.kind==='after'?'After':p.kind==='file'?'Document':'Photo'}</span>
        ${p.kind==='file' ? `<a class="jr-doc" href="${esc(u||'#')}" target="_blank" rel="noopener">📄 ${esc(p.name||'Document')}</a>` : u ? `<img src="${esc(u)}" alt="" loading="lazy" data-jrfull="${esc(u)}">` : '<div class="hint">…</div>'}
        <small class="hint" style="display:block;margin:2px 0">${vis ? fmtDate(vis.date) : 'Added on the job'}</small>
        <input class="jr-cap" data-jrcap="${p.id}" value="${esc(p.caption||'')}" placeholder="Caption (optional)">
        <div class="jr-ph-acts"><button type="button" class="btn sm ${p.share?'pri':''}" data-jrshare="${p.id}">${p.share?'✓ Customer sees it':'Show customer'}</button><button type="button" class="btn sm del" data-jrdel="${p.id}" title="Delete">✕</button></div></div>`; };
    $('jrModal').innerHTML = `<div class="jr-box card">
      <div class="pf-maphead"><div><p class="hint" style="margin:0">JOB JB-${J.job_no} · ${esc((J.accounts||{}).name||'')}</p><h2 class="vtitle" style="margin:2px 0 0;font-size:1.25rem">${esc(SVC[J.service]||'Job')}${J.title?' – '+esc(J.title):''}</h2>
        <p class="sub" style="margin:2px 0 0">${esc([J.line, J.postcode].filter(Boolean).join(', '))} · ${freqLabel(J.frequency_weeks, J.monthly)} · ${gbp(+J.price||0)}</p></div><button class="btn" type="button" data-jrclose>Close</button></div>
      ${J.quote_detail ? `<details class="jb-carry" style="margin-top:10px"><summary>Job sheet from the quote${sheetMats(J.quote_detail) ? ' · materials: ' + esc(sheetMats(J.quote_detail)) : ''}</summary>${sheetHTML(J.quote_detail, null)}</details>` : ''}
      <h3 class="pf-h4">Visits</h3>
      ${open.length ? `<div class="qlist">${open.slice().sort((a,b)=>a.date.localeCompare(b.date)).map(x=>`<div class="qitem"><div class="m"><b>${fmtDay(x.date)}${x.start_time?' · '+hm(x.start_time):''}</b><small>${x.extra?'Another visit for the same work':'Visit'}${x.notes?' · '+esc(x.notes):''}</small></div><span class="pill ${x.status==='done'?'accepted':x.status==='booked'?'sent':'declined'}">${VST[x.status]||x.status}</span></div>`).join('')}</div>` : '<p class="hint" style="margin:0">No visits booked for this report yet.</p>'}
      ${J.status==='active' ? (rp.addVisit ? `<div class="fields jb-move" style="margin-top:8px"><label class="f">Date<input type="date" id="jrVDate" value="${addDays(today(),1)}"></label><label class="f">Time<input type="time" id="jrVTime"></label><label class="f">Calendar<select id="jrVCal">${calOpts(J.calendar_id || (defCal()||{}).id)}</select></label>
          <div class="vb-actions wide"><button class="btn sm" type="button" id="jrVCancel">Cancel</button><button class="btn sm pri" type="button" id="jrVGo">Add visit</button></div></div>`
        : `<div class="pf-lenbar" style="margin-top:8px"><button class="btn sm" type="button" id="jrAddVisit">+ Another visit</button><span class="hint" style="margin:0">For the same work (e.g. a second day to finish) – this report stays open.</span></div>`) : ''}
      <h3 class="pf-h4">Customer report</h3>
      <label class="f">Work carried out<textarea data-jrr="work" rows="2" placeholder="${esc(WORK_DEF[J.service]||'What was done')}">${esc(r.work)}</textarea></label>
      ${J.service==='gutters' ? `<div class="fields" style="margin-top:8px"><label class="f">Gutter condition found<select data-jrr="condition"><option value="">–</option>${COND.map(([k,l])=>`<option value="${k}" ${r.condition===k?'selected':''}>${l}</option>`).join('')}</select></label></div>` : ''}
      <label class="f" style="margin-top:8px">Defects / issues found<textarea data-jrr="issues" rows="2" placeholder="Leave blank if none">${esc(r.issues)}</textarea></label>
      <label class="f" style="margin-top:8px">Recommendations<textarea data-jrr="recommend" rows="2" placeholder="e.g. Replace downpipe guard at rear; quote to follow">${esc(r.recommend)}</textarea></label>
      <label class="ck" style="margin-top:10px"><input type="checkbox" id="jrShareRep" ${J.report_shared?'checked':''}>Show this report to the customer${J.portfolio_site_id?'':' <small class="hint">(customers see reports on portfolio properties)</small>'}</label>
      <h3 class="pf-h4">Photos &amp; documents <small>${cur.length} · ${cur.filter(p=>p.share).length} shown to the customer</small></h3>
      <div class="pf-lenbar"><button class="btn sm" type="button" data-jrpick="before">+ Before photos</button><button class="btn sm" type="button" data-jrpick="after">+ After photos</button><button class="btn sm" type="button" data-jrpick="file">+ Document (PDF)</button><span class="hint" style="margin:0">Only items marked <b>Customer sees it</b> appear in their portal.</span></div>
      ${cur.length ? `<div class="pf-gal pf-jgal">${cur.map(tile).join('')}</div>` : '<p class="hint">None yet.</p>'}
      <p class="hint" style="margin:14px 0 0">This report files itself into the work history${J.portfolio_site_id?' (the customer sees it there if it\'s shared)':''} when the job's <b>next</b> visit is booked, and a fresh report starts. Extra visits for the same work don't file it, and a one-off job keeps its report here. <a href="#" id="jrFile">File it now</a></p>
      ${rp.filed.length ? `<h3 class="pf-h4">Filed reports</h3><div class="qlist">${rp.filed.map(f=>`<div class="qitem"><div class="m"><b>${fmtDate(f.done_on)} · ${esc(f.service||'')}</b><small>${esc((f.report||{}).work||'')}${(f.report||{}).issues?' · Defects: '+esc(f.report.issues):''}</small><small>${rp.photos.filter(p=>p.report_id===f.id).length} photo${rp.photos.filter(p=>p.report_id===f.id).length===1?'':'s'} · filed by ${esc(f.created_by_name||'')}</small></div><span class="pill ${f.shared?'accepted':'draft'}">${f.shared?'Customer sees it':'Not shared'}</span></div>`).join('')}</div>` : ''}
      <input type="file" id="jrFileIn" hidden multiple>
      <div class="pf-lb" id="jrLb" hidden><img alt=""></div>
    </div>`;
    bindClose(); bindReport();
  }
  let rpSave = null;
  function saveReport(delay){
    clearTimeout(rpSave);
    rpSave = setTimeout(async ()=>{ if(!rp) return; const {error} = await sb.from('jobs').update({report:rp.job.report, report_shared:rp.job.report_shared}).eq('id', rp.job.id); if(error) flash('Report not saved: ' + error.message); }, delay);
  }
  function bindReport(){
    const host = $('jrModal'), J = rp.job;
    host.querySelectorAll('[data-jrr]').forEach(e=> e.addEventListener(e.tagName==='SELECT'?'change':'input', ()=>{ J.report[e.dataset.jrr] = e.value; saveReport(700); }));
    $('jrShareRep').onchange = e=>{ J.report_shared = e.target.checked; saveReport(0); flash(J.report_shared ? 'The customer can see this report' : 'Report hidden from the customer'); };
    host.querySelectorAll('[data-jrcap]').forEach(e=> e.addEventListener('input', ()=>{ const p = rp.photos.find(x=>x.id===e.dataset.jrcap); p.caption = e.value; clearTimeout(e._t); e._t = setTimeout(()=> sb.from('visit_photos').update({caption:p.caption||null}).eq('id', p.id), 700); }));
    host.querySelectorAll('[data-jrshare]').forEach(b=> b.onclick = async ()=>{ const p = rp.photos.find(x=>x.id===b.dataset.jrshare); const {error} = await sb.from('visit_photos').update({share:!p.share}).eq('id', p.id); if(error){ flash(error.message); return; } p.share = !p.share; drawReport(); });
    host.querySelectorAll('[data-jrdel]').forEach(b=> b.onclick = async ()=>{
      if(!confirmInline('jrd'+b.dataset.jrdel, 'Press again to delete it')) return;
      const p = rp.photos.find(x=>x.id===b.dataset.jrdel);
      const {error} = await sb.from('visit_photos').delete().eq('id', p.id); if(error){ flash(error.message); return; }
      sb.storage.from(PB).remove([p.path]).catch(()=>{}); rp.photos = rp.photos.filter(x=>x!==p); drawReport(); });
    host.querySelectorAll('[data-jrfull]').forEach(i=> i.onclick = ()=>{ const lb = $('jrLb'); lb.querySelector('img').src = i.dataset.jrfull; lb.hidden = false; });
    $('jrLb').onclick = ()=> $('jrLb').hidden = true;
    const inp = $('jrFileIn'); let kind = 'after';
    host.querySelectorAll('[data-jrpick]').forEach(b=> b.onclick = ()=>{ kind = b.dataset.jrpick; inp.accept = kind==='file' ? 'application/pdf,image/*' : 'image/*'; inp.value = ''; inp.click(); });
    inp.onchange = async ()=>{
      const files = [...inp.files]; if(!files.length) return;
      flash(`Uploading ${files.length}…`); let n = 0;
      for(const f of files){
        try{
          const pdf = f.type==='application/pdf', blob = pdf ? f : await shrinkImg(f), ext = pdf ? 'pdf' : 'jpg';
          const path = `${J.account_id||'none'}/job-${J.id}/${kind}-${Date.now()}-${Math.random().toString(36).slice(2,7)}.${ext}`;
          const up = await sb.storage.from(PB).upload(path, blob, {contentType: pdf ? 'application/pdf' : 'image/jpeg', upsert:false}); if(up.error) throw up.error;
          const {data, error} = await sb.from('visit_photos').insert({job_id:J.id, account_id:J.account_id, kind: kind==='file' && !pdf ? 'other' : kind, path, name: kind==='file' ? f.name : null, created_by_name:ME.name}).select('id,visit_id,kind,path,caption,name,share,report_id,created_at').single();
          if(error) throw error; rp.photos.push(data); n++;
        }catch(e){ flash('Upload failed: ' + (e.message||e)); }
      }
      await signAll(); drawReport(); if(n) flash(`${n} added`);
    };
    const av = $('jrAddVisit'); if(av) av.onclick = ()=>{ rp.addVisit = true; drawReport(); };
    const vc = $('jrVCancel'); if(vc) vc.onclick = ()=>{ rp.addVisit = false; drawReport(); };
    const vg = $('jrVGo'); if(vg) vg.onclick = async ()=>{
      if(!$('jrVDate').value) return; vg.disabled = true;
      try{ await book([J], $('jrVDate').value, $('jrVCal').value, $('jrVTime').value, true); flash(`Another visit added for ${fmtDay($('jrVDate').value)} – the report stays open`); }
      catch(e){ flash('Could not add the visit: ' + e.message); vg.disabled = false; return; }
      const id = J.id, cb = rp.onClose; loaded = false; await report(id, cb);
    };
    $('jrFile').onclick = async e=>{
      e.preventDefault();
      if(!confirmInline('jrfile', 'Press again to file this report into the work history now and start a fresh one')) return;
      clearTimeout(rpSave); await sb.from('jobs').update({report:J.report, report_shared:J.report_shared}).eq('id', J.id);
      const {error} = await sb.rpc('job_file_report', {p_job:J.id});
      if(error){ flash(error.message); return; }
      flash('Filed to the work history – ready for the next visit'); const id = J.id, cb = rp.onClose; await report(id, cb);
    };
  }
  async function shrinkImg(file){
    try{ const bmp = await createImageBitmap(file), k = Math.min(1, 1600/Math.max(bmp.width, bmp.height)), cv = document.createElement('canvas');
      cv.width = Math.round(bmp.width*k); cv.height = Math.round(bmp.height*k); cv.getContext('2d').drawImage(bmp, 0, 0, cv.width, cv.height);
      return await new Promise(r=> cv.toBlob(b=> r(b||file), 'image/jpeg', .82)); }catch(e){ return file; }
  }

  /* ---------- the job sheet carried from the quote (supabase/job-from-quote.sql) ---------- */
  const yes = b => b ? 'yes' : 'no';
  function matText(m){ return `${m.qty!=null && m.qty!=='' ? m.qty + (m.unit ? ' ' + m.unit : ' ×') + ' ' : ''}${m.name}${m.use ? ' (' + m.use + ')' : ''}`; }
  function sheetHTML(qd, costs){
    if(!qd) return '';
    const g = qd.groups||[], mats = qd.materials||[], inp = qd.inputs||{}, tasks = (qd.tasks||[]).filter(t=>t.hours>0);
    const meas = [];
    if(inp.windows) meas.push(`<b>Windows:</b> ${inp.windows.count} windows · ${({T:'terrace',S:'semi-detached',D:'detached'})[inp.windows.type]||''} · ${inp.windows.storeys==='4'?'4+':inp.windows.storeys} storey · sills ${yes(inp.windows.sills)}${inp.windows.first_clean?' · first clean':''}`);
    if(inp.gutters) meas.push(`<b>Gutters:</b> ${inp.gutters.metres} m · ${inp.gutters.storeys==='4'?'4+':inp.gutters.storeys} storey${inp.gutters.guards?` · ${inp.gutters.guards} downpipe guards`:''}${inp.gutters.fascia_m?` · fascia ${inp.gutters.fascia_m} m`:''}${inp.gutters.conservatory?' · over conservatory':''}${inp.gutters.heavy?' · heavy blockage':''}${inp.gutters.repairs?' · repairs: '+esc(inp.gutters.repairs):''}`);
    if(inp.roof) meas.push(`<b>Roof:</b> ${(inp.roof.sections||[]).map(r=>`${esc(r.name)} ${r.sqm} m² (${esc(r.cover)}, ${esc(r.pitch)} pitch, ${esc(r.method)})`).join('; ')} · ${inp.roof.storeys} storey · moss ${esc(inp.roof.moss||'')}${inp.roof.positions?` · tower ${inp.roof.positions} position${inp.roof.positions>1?'s':''}`:''}`);
    if(inp.solar) meas.push(`<b>Solar panels:</b> ${inp.solar.panels} panel${inp.solar.panels===1?'':'s'}, ${esc(inp.solar.where||'')}${inp.solar.soiling==='heavy'?', heavy soiling':''}`);
    if(inp.render) meas.push(`<b>Render soft wash:</b> ${esc(inp.render.property || inp.render.pricing)}${(inp.render.areas||[]).length ? '; '+inp.render.areas.map(r=>`${esc(r.name)} ${r.width_m} × ${r.height_m} m${r.qty!==1?' × '+r.qty:''}${r.less_m2?' less '+r.less_m2+' m²':''} = ${r.sqm} m²`).join('; ') : ''}`);
    if(inp.pressure) meas.push(`<b>Pressure washing:</b> ${inp.pressure.map(r=>`${esc(r.name)} ${r.sqm} m² ${esc(r.surface)} (${esc(r.soiling)} soiling${r.sand?', re-sand':''}${r.grout?', re-grout':''}${r.chemicals.length?', '+esc(r.chemicals.join(', ')):''})`).join('; ')}`);
    return `<div class="jb-sheet">
      <p class="hint" style="margin:0 0 6px">From quote ${qd.quote_no ? (typeof noLabel==='function' ? noLabel(qd.quote_no) : 'PQ-'+qd.quote_no) : ''}${qd.sections ? ' · ' + esc(qd.sections.join(', ')) : ''}${qd.legacy ? ' · saved before job sheets existed: open and save the quote again to carry over its measurements, time and materials' : ''}</p>
      ${meas.length ? `<h4 class="pf-h4">Measured</h4><div class="jb-sheet-l">${meas.map(x=>`<div>${x}</div>`).join('')}</div>` : ''}
      ${g.length ? `<h4 class="pf-h4">Work</h4><table class="jb-tbl">${g.map(x=>`<tr class="jb-g"><td colspan="2">${esc(x.name)}</td></tr>${(x.lines||[]).map(l=>`<tr><td>${esc(l.label)}${l.detail?`<small>${esc(l.detail)}</small>`:''}</td><td class="r">${gbp(+l.amt||0)}</td></tr>`).join('')}`).join('')}</table>` : ''}
      ${tasks.length || qd.onsite_h ? `<h4 class="pf-h4">Time</h4><div class="jb-sheet-l"><div>About <b>${fmtHrs(qd.onsite_h)}</b> on site with a crew of ${qd.crew||1}${qd.travel_h?` · ${fmtHrs(qd.travel_h)} travelling (return)`:''}</div>${tasks.map(t=>`<div>${esc(t.label)}: ${fmtHrs(t.hours)}${t.workers>1?` × ${t.workers} people`:''}</div>`).join('')}</div>` : ''}
      ${mats.length ? `<h4 class="pf-h4">Materials &amp; kit</h4><div class="jb-sheet-l">${mats.map(m=>`<div>${esc(matText(m))}${costs && m.cost!=null ? ` <small class="hint">${gbp(m.cost)}</small>` : ''}</div>`).join('')}</div>` : ''}
      ${(qd.method||[]).length ? `<h4 class="pf-h4">Method notes</h4><div class="jb-sheet-l">${qd.method.map(n=>`<div>${esc(n)}</div>`).join('')}</div>` : ''}
      ${qd.job_notes ? `<h4 class="pf-h4">Job notes</h4><div class="jb-sheet-l"><div>${esc(qd.job_notes)}</div></div>` : ''}
      ${costs ? `<h4 class="pf-h4">Estimated cost &amp; profit per visit <small class="hint">admin only</small></h4><div class="jb-sheet-l">
        <div>Cost <b>${gbp(+costs.cost_total||0)}</b> · profit <b>${gbp(+costs.profit||0)}</b> · margin ${(+costs.margin||0).toFixed(1)}%${+costs.share<1?` <small class="hint">(${Math.round(costs.share*100)}% of the quote)</small>`:''}</div>
        ${+costs.share<1 && costs.costs && costs.costs.by_group ? (()=>{ const bg = costs.costs.by_group, mine = Object.entries(bg).filter(([k])=>(qd.sections||[]).some(n=>n===k||n.startsWith(k)||k.startsWith(n))), all = Object.values(bg).reduce((t,v)=>t+(+v||0),0), shared = Math.max(0, (+((costs.costs.lines||[]).reduce((t,l)=>t+(+l.amt||0),0)))-all);
            return mine.map(([k,v])=>`<div><small>${esc(k)}: labour, materials and fuel ${gbp(+v||0)}</small></div>`).join('') + `<div><small>Share of set-up, travel and van: ${gbp(shared*(+costs.share||0))}</small></div>`; })()
          : ((costs.costs||{}).lines||[]).map(l=>`<div><small>${esc(l.label)}: ${gbp((+l.amt||0)*(+costs.share||1))}${l.detail?' · '+esc(l.detail):''}</small></div>`).join('')}</div>` : ''}
    </div>`;
  }
  const fmtHrs = h => { const m = Math.round((+h||0)*60); return m>=60 ? `${Math.floor(m/60)}h${m%60?' '+(m%60)+'m':''}` : `${m} min`; };
  const sheetMats = qd => (qd && qd.materials || []).map(matText).join(' · ');
  async function showSheet(jobId){
    const [j, c] = await Promise.all([sb.from('jobs').select('job_no,title,service,quote_detail').eq('id', jobId).maybeSingle(),
      ROLE==='admin' ? sb.from('job_costs').select('*').eq('job_id', jobId).maybeSingle() : Promise.resolve({data:null})]);
    if(!j.data || !j.data.quote_detail){ flash('This job wasn\'t made from a quote'); return; }
    let host = $('jrModal'); if(!host){ host = document.createElement('div'); host.id = 'jrModal'; host.className = 'jr-modal'; document.body.appendChild(host); }
    host.hidden = false; document.body.classList.add('jr-open');
    host.innerHTML = `<div class="jr-box card"><div class="pf-maphead"><div><p class="hint" style="margin:0">JOB JB-${j.data.job_no}</p><h2 class="vtitle" style="margin:2px 0 0;font-size:1.25rem">Job sheet</h2></div><button class="btn" type="button" data-jrclose>Close</button></div>${sheetHTML(j.data.quote_detail, c.data)}</div>`;
    host.querySelectorAll('[data-jrclose]').forEach(b=> b.onclick = ()=>{ host.hidden = true; host.innerHTML = ''; document.body.classList.remove('jr-open'); });
    host.onclick = e=>{ if(e.target===host){ host.hidden = true; host.innerHTML = ''; document.body.classList.remove('jr-open'); } };
  }

  // a new job for a portfolio property: the account page opens next (which resets), so it's held until then
  let pendingProp = null;
  function startForProperty(accId, p){ pendingProp = {acc:accId, p}; }
  function resetAccount(){ acc = {editing:null, prefill:null, bookFor:null}; moving = null; }

  return {onShow, refresh, planFor, loadAccount, accountHTML, wireAccount, startFromQuote, startForProperty, resetAccount, kick, report, showSheet, sheetMats,
    reset:()=>{ loaded = false; cals = []; rounds = []; jobs = []; visits = []; openRound = null; sel.clear(); }};
})();
if(typeof ME!=='undefined' && ME && !document.getElementById('view-jobs').hidden) JOBS.onShow();
