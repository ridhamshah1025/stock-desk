// Options setups: the nightly options routine for every stock (job/options_desk.py).
// Course text never appears here; the steps are written in our own words.
const COURSE = 'https://app.theartofoptionstrading.com/#';
let setupFilter = 'all';

function optSettings(){
  const base={account:10000,cash:0,risk:2,maxOpen:10,maxSymbol:2,maxSector:5,weeklyStop:5};
  const saved=store.get('optSettings',null)??{account:store.get('acc',base.account),risk:store.get('risk',base.risk)};
  for(const k of Object.keys(base)){
    const v=Object.hasOwn(saved,k)?+saved[k]:base[k];
    base[k]=Number.isFinite(v)&&v>=0&&v<=(['account','cash'].includes(k)?1e12:100)?v:0;
  }
  return base;
}
// Match job/planning.py. Do not assume a stop will fill or count a hedge twice.
function maxLossOf(x){
  const n=+x.qty,e=+x.entry;
  if(!(n>0 && e>0 && Number.isFinite(n*e)))return null;
  if(x.kind==='shares')return n*e;
  if(!Number.isInteger(n))return null;
  if(['call','longput'].includes(x.kind))return e*100*n;
  if(x.kind==='cc')return 0; // shares counted separately and verified below
  if(x.kind==='put')return +x.strike>e?(+x.strike-e)*100*n:null;
  const legs=x.legs||[];
  if(x.kind!=='multi'||!['debit','credit'].includes(x.net)||legs.length<2||
     legs.some(q=>!['C','P'].includes(q.type)||!(+q.strike>0)||![1,-1].includes(+q.side)||
       !validDay(q.exp)))return null;
  if(legs.some(q=>q.exp!==legs[0].exp)){
    if(legs.length!==2||x.net!=='debit'||!['Calendar spread','Diagonal spread'].includes(x.strategy))return null;
    const [a,b]=[...legs].sort((a,b)=>a.exp.localeCompare(b.exp));
    if(a.type!=='C'||b.type!=='C'||+a.side!==-1||+b.side!==1||
       (x.strategy==='Calendar spread'?+a.strike!==+b.strike:+a.strike<=+b.strike))return null;
    return n*e*100;
  }
  if(x.strategy==='Collar'){
    const a=legs.find(q=>q.type==='C'&&+q.side===-1),b=legs.find(q=>q.type==='P'&&+q.side===1);
    return legs.length===2&&+a?.strike>+b?.strike?(creditTrade(x)?0:n*e*100):null;
  }
  if(legs.reduce((v,q)=>v+(q.type==='C'?+q.side:0),0)<0)return null;
  const low=Math.min(...[0,...legs.map(q=>+q.strike)].map(s=>payoffAt(legs,e,creditTrade(x),s)));
  return low<0?-low*n:null;
}
// Sold puts use set-aside cash; covered calls, protective puts and collars use shares you own.
const ownLimit=name=>name==='Cash-secured put'||sharePlans.includes(name);
function riskRoom(t,rows=readJournal()){
  const settings=optSettings(), group=k=>DATA[k]?.etf?'Funds':DATA[k]?.sector||'Unknown';
  let total=0,symbol=0,sector=0,shares=0,puts=0;
  const held=new Map(),open=rows?.filter(openTrade)||[];
  const need=open.filter(x=>x.kind==='put').reduce((a,x)=>a+(+x.qty*100*+x.strike||0),0);
  const covered=need<=Math.min(settings.cash,settings.account);
  function block(limit){return {room:0,total:null,limit,hold:true};}
  if(!rows)return block('Journal unavailable');
  for(const x of open){
    const usd=maxLossOf(x);
    if(!Number.isFinite(usd)||!x.t)return block('Review unpriced risk in Journal');
    if(['shares','cc'].includes(x.kind)||['Collar','Protective put'].includes(x.strategy))held.set(x.t,(held.get(x.t)||0)+x.qty*(x.kind==='shares'?1:-100));
    if(x.kind==='shares'){shares+=usd;continue;}
    if(x.kind==='put'&&covered){puts+=usd;continue;}
    total+=usd;
    if(x.t===t)symbol+=usd;
    if(group(t)===group(x.t)||[group(t),group(x.t)].includes('Unknown'))sector+=usd;
  }
  if([...held.values()].some(n=>n<0))return block('Check covered call share count');
  const pause=processScore(rows).pause;
  if(pause)return {room:0,total,limit:'Paused · '+pause,hold:true};
  const caps=[['Trade','risk',0],['Account','maxOpen',total],['Stock','maxSymbol',symbol],['Sector','maxSector',sector]];
  const [amount,name]=caps.map(([label,k,used])=>[settings.account*settings[k]/100-used,label]).sort((a,b)=>a[0]-b[0])[0];
  return {room:Math.max(0,Math.floor(amount*100+1e-7)/100),total,symbol,sector,shares,puts,need,limit:name+' limit'};
}
function saveOptSetting(k,v){
  const s=optSettings();
  if(!String(v).trim()||!Number.isFinite(+v)||+v<0||+v>(['account','cash'].includes(k)?1e12:100))alert('Enter a valid limit. Percentages must be between 0 and 100.');
  else {s[k]=+v;store.set('optSettings',s);}
  render();
}
function setupView(t){
  const d=DATA[t], shared=d?.optSetup, own=window.__optPlans?.[t];
  if(!shared)return null;
  const x=own?.revision && own.revision===shared.revision && own.asof===shared.asof ? own:shared;
  const v=myView(t), m=x.main;
  const pref=scanPrefs(t), keys=['buy','sell','events','use','view','date','price'];
  if(keys.some(k=>pref[k]!==x.prefs?.[k])||pref.date&&pref.date<=marketClock().date||(window.__user&&shared.ranking&&x===shared))
    return {...x,verdict:'Wait',main:null,choices:[],timing:null,why:pref.date<=marketClock().date?'Update or clear your expired scan target.':'Waiting for a matching private scan at the next close.'};
  if((v&&v!==x.bucket)||(!v&&x.direction?.app))
    return {...x, verdict:v==="Don't know"?'Skip':'Wait',main:null,choices:[],timing:null,why:'Waiting for the nightly update to use your direction.'};
  if(!m || !x.checks?.length)return {...x,verdict:x.verdict==='Setup ready'?'Wait':x.verdict};
  const r=riskRoom(t), size=scanSize(t,m,r.room);
  const clock=marketClock(), now=clock.date+'T'+clock.time, w=d.closeWindow;
  const current=x.asof===d.d.at(-1)&&d.d.at(-1)===barDate('SPY')&&w?.asOf?.slice(0,10)===x.asof&&w.asOf<=now&&now<w.until;
  const checks=x.checks.map(c=>{
    const fail=txt=>({...c,ok:false,txt});
    if(c.k==='Options price'&&(!current||d.annualIV?.asOf!==x.asof||x.ivRank==null||d.annualIV.rank!==x.ivRank))
      return fail('Waiting for matching close and IV rank');
    if(c.k==='Earnings'&&!earnFits(t,m,clock.date))
      return fail('Verify earnings before expiry');
    if(c.k==='Market and sector'){
      const market=d.market||[], sector=market.find(q=>!['SPY','QQQ'].includes(q.k));
      if(!sector&&!d.etf||![market.find(q=>q.k==='SPY'),sector||market.find(q=>q.k==='QQQ')].every(q=>['Up','Down','Mixed'].includes(q?.t)))return fail('Verify market and sector trends');
    }
    if(c.k==='Contract'&&(m.exp<=clock.date||m.exits?.review<=clock.date))return fail('Inside the exit window');
    if(c.k==='Strategy'&&x.ranking&&(!x.ranking[0]?.ok||x.ranking[0].name!==m.name))return fail(c.txt);
    if(c.k==='Size and exits'&&ownLimit(m.name))return {...c,ok:size>0,txt:sizeText(t,m,size,r)};
    if(c.k==='Size and exits')return {...c,ok:size>0,txt:`${size} contract${size===1?'':'s'} · ${r.limit} · ${dollars(r.room)} available · ${dollars(m.maxLoss)} risk each`};
    return c;
  });
  const skip=!size||!checks.find(c=>c.k==='Easy to trade')?.ok||x.bucket==="Don't know";
  const verdict=skip?'Skip':checks.length===9&&checks.every(c=>c.ok)?'Setup ready':'Wait';
  const bad=!size?checks.find(c=>c.k==='Size and exits'):checks.find(c=>!c.ok);
  return {...x,checks,verdict,why:bad?.txt||x.reason,main:{...m,size},room:r};
}
function riskNote(t){
  const r=riskRoom(t);
  return `<p class="${r.room?'mute':'bad'}">${esc(r.limit)} · ${dollars(r.room)} available${r.symbol!=null?' · '+dollars(r.symbol)+' on '+esc(t)+' · '+dollars(r.sector)+' in this group':''}</p>`;
}
function exitNums(m){
  if(m.exits?.target>0)return [m.exits.target,m.exits.stop];
  if (m.credit) return [m.net / 2, m.net * 2];
  if (m.legs.length === 1) return [m.net * 1.75, m.net / 2];
  const w = Math.abs(m.legs[0].strike - m.legs[1].strike);
  return [m.net + (w - m.net) * 0.5, m.net / 2];
}
// Fill the journal form from tonight's setup. The 3 boxes stay for the user to tick.
function prefillTrade(t){
  const x = setupView(t), m = x?.main;
  if (!m || x.verdict!=='Setup ready' || !(m.size>=1)) return;
  go('journal');
  setTimeout(() => {
    if(cur!=='journal'||!$('.journal-form'))return;
    newTrade();
    $('.journal-form').dataset.setup=t;
    $('#j_verified').hidden=false;
    $('#j_verification').checked=false;
    $('.journal-plan summary').textContent='My plan · required for this setup';
    const set = (k, v) => { const el = $('#j_' + k); if (el) el.value = v ?? ''; };
    const one = m.legs.length === 1, q = m.legs[0];
    const [good, bad] = exitNums(m), d = x.direction || {};
    set('t', t); set('k',setupKind(m)); tradeFields();
    set('q', m.size); set('e', m.net.toFixed(2)); set('g', good.toFixed(2)); set('s', bad.toFixed(2));
    if (one){ set('strike', q.strike); set('expiry', q.exp); }
    else { set('strategy', STRATS.includes(m.name) ? m.name : 'Other'); set('net', m.credit ? 'credit' : 'debit'); fillLegs(m.legs.map(l => ({side:l.side, type:l.type, strike:l.strike, exp:l.exp}))); }
    set('n', x.reason);
    const goal=x.prefs?.use?x.prefs:store.get('goal:'+t,{});
    if(goal.date>=TODAY&&goal.date<=(m.exits.review||m.exp)){set('goal',goal.price);set('by',goal.date);}
    const nxt = DATA[t]?.earn?.next?.d;
    set('catalyst', nxt ? 'Earnings ' + nxt : '');
    set('reviewDay', (m.exits.time.match(/\d{4}-\d\d-\d\d/) || [''])[0]);
    set('exitPlan', [m.exits.profit, m.exits.loss, m.exits.time,m.exits.guide].filter(Boolean).join(' · '));
    if(movePlans.includes(m.name))set('invalid','Move fails to cover the combined cost by review.');
    else if(sharePlans.includes(m.name))set('invalid','Share coverage or my reason for holding changes.');
    else if (x.bucket === 'Up') set('wrongLo', d.wrong); else if (x.bucket === 'Down') set('wrongHi', d.wrong);
    else if (x.bucket === 'Range'){ if(m.name!=='Bear call spread')set('wrongLo', d.lo); if(m.name!=='Bull put spread')set('wrongHi', d.hi); }
    if(![...movePlans,...sharePlans].includes(m.name))set('invalid', d.wrong ? 'A close past $' + f2(d.wrong) : x.bucket === 'Range' ? 'A close outside $' + f2(d.lo) + ' to $' + f2(d.hi) : '');
    document.querySelector('.journal-plan')?.setAttribute('open', '');
  }, 30);
}
function paperCard(){
  const p = store.get('paper', null), st = p?.stats;
  if (!p?.trades?.length) return `<div class="card"><h2>Paper log</h2><p class="mute">Signed-in paper log · One simulated position per stock when the bid and ask fit your risk. Nothing yet.</p></div>`;
  const rows = [...p.trades].reverse().slice(0, 12);
  return `<div class="card paper-card"><h2>Paper results · options only</h2>
    <div class="put-stats">
      <div><small>Closed</small><strong>${st.n}</strong><small>${st.open} open</small></div>
      <div><small>Win rate</small><strong>${st.winRate == null ? '—' : st.winRate + '%'}</strong></div>
      <div><small>Avg win / loss</small><strong>${st.avgWin == null ? '—' : '$' + Math.round(st.avgWin)} / ${st.avgLoss == null ? '—' : '−$' + Math.round(-st.avgLoss)}</strong></div>
      <div><small>Per trade</small><strong class="${tone(st.perTrade)}">${st.perTrade == null ? '—' : gain(st.perTrade)}</strong></div></div>
    ${p.byStrategy?`<details class="study-fold"><summary>Results by strategy</summary>${Object.entries(p.byStrategy).map(([name,s])=>`<div class="scan-row"><b>${s.n}</b><div>${esc(name)}<small>${s.n} closed · ${s.open} open · ${s.unresolved||0} unpriced</small></div><b>${s.n?gain(s.total):'—'}</b></div>`).join('')}</details>`:''}
    <table><tr><th>Opened</th><th>Stock</th><th>Trade</th><th>Entry</th><th>Now / exit</th><th>Result</th></tr>
    ${rows.map(r => `<tr><td>${esc(r.opened)}</td><td><b>${esc(r.t)}</b></td><td>${esc(r.name)}</td><td>$${f2(r.entry)}</td>
      <td>${r.closed ? '$' + f2(r.exit) + ' · ' + esc(r.exitWhy) : r.mark != null ? '$' + f2(r.mark) : '—'}</td>
      <td class="${tone(r.pnl)}">${r.closed ? gain(r.pnl) : r.unresolved?'unpriced':'open'}</td></tr>`).join('')}</table>
    <small>One set at saved bids and asks. Excludes stock P/L, fees, early assignment and unpriced exits. ${st.n < 20 ? 'Too few trades to judge: wait for 20-30.' : 'Judge the routine on these numbers, not on one trade.'}</small></div>`;
}
const VERDICT_TONE = {'Setup ready': 'good', 'Wait': 'mid', 'Skip': 'bad'};
const money = v => v == null ? 'No limit' : '$' + Math.round(v).toLocaleString();
function legText(m){
  const mixed=m.legs.some(q=>q.exp!==m.exp);
  return [...m.legs].sort((a, b) => a.side - b.side).map(q => `${q.side > 0 ? 'Buy' : 'Sell'} $${q.strike} ${q.type === 'C' ? 'call' : 'put'}${mixed?' '+q.exp:''}`).join(' · ');
}

function tradeChoice(c, main){
  const pick = main && c.name === main.name;
  return `<div class="opt-choice${pick ? ' on' : ''}">
    <div><b>${esc(c.name)}</b>${pick ? ' <span class="pill good">Picked</span>' : ''} ${(c.tags || []).map(x => `<span class="pill">${esc(x)}</span>`).join(' ')}</div>
    <div class="mute">${esc(legText(c))} · ${esc(c.exp)} (${c.days} days)</div>
    <div class="put-stats">
      <div><small>${c.credit ? 'You collect' : 'You pay'}</small><strong>$${Math.round(c.net * 100).toLocaleString()}</strong></div>
      <div><small>Most you can make</small><strong>${c.legs.some(q=>q.exp!==c.exp)?'Varies':money(c.maxProfit)}</strong></div>
      <div><small>Estimated risk</small><strong>${money(c.maxLoss)}</strong></div>
      <div><small>Break-even</small><strong>${c.be.map(b => '$' + f2(b)).join(' / ')||'Varies'}</strong></div>
      <div><small>Rough chance of profit</small><strong>${c.chance==null?'—':Math.round(c.chance * 100)+'%'}</strong></div>
      <div><small>Cash tied up</small><strong>${money(c.cash)}</strong></div>
    </div>${c.basis?`<small>Includes 100 shares at ${dollars(c.basis)}, the higher of the close and recorded cost. Verify actual coverage.</small>`:''}
    ${c.legs.some(q=>q.exp!==c.exp)?'<small>First expiry shown. Debit at risk assumes both calls are managed together. Check assignment and later time value.</small>':''}
    ${courseHelp(c.name)}${c.earnings ? '<div class="bad">Earnings come before this expiry.</div>' : ''}</div>`;
}

function setupCard(t){
  const x = setupView(t);
  if (!x) return strategyLab(t,null)+'<p class="mute">Waiting for the first nightly run of the options routine.</p>';
  const m = x.main;
  const facts = (x.facts || []).map(f => `<li class="${f.lean > 0 ? 'good' : f.lean < 0 ? 'bad' : 'mute'}">${f.lean > 0 ? '▲' : f.lean < 0 ? '▼' : '•'} ${esc(f.t)}</li>`).join('');
  return `<div class="opt-setup">
    <div class="opt-head"><span class="pill ${VERDICT_TONE[x.verdict]}">${esc(x.verdict)}</span> <b>${esc(x.bucket)}</b> · IV rank ${x.ivRank ?? '—'} · ${esc(x.asof)} close</div>
    <p><b>Why:</b> ${esc(x.reason)}</p>
    ${x.verdict !== 'Setup ready' ? `<p class="mute">Not ready: ${esc(x.why)}</p>` : ''}
    ${warnList(x)}${rankPanel(t,x)}
    <ol class="opt-checks">${x.checks.map(c => `<li class="${c.ok ? 'good' : 'bad'}">${c.ok ? '✓' : '✗'} <b>${esc(c.k)}</b> · ${esc(c.txt)}</li>`).join('')}</ol>
    ${m ? `<h3>${x.verdict==='Setup ready'?'First choice':'Preview only'} · ${esc(m.name)}</h3>
      ${m.exits.guide?`<p>${esc(m.exits.guide)}</p>`:''}
      <div>${esc(legText(m))} · ${esc(m.exp)} · <b>${m.size} contract${m.size === 1 ? '' : 's'}</b></div>
      <div class="opt-exits"><div><small>Take profit</small>${esc(m.exits.profit)}</div><div><small>Get out</small>${esc(m.exits.loss)}</div><div><small>Time stop</small>${esc(m.exits.time)}</div></div>
      ${x.direction?.wrong ? `<div class="mute">The idea is wrong on a close past $${f2(x.direction.wrong)}.</div>` : ''}
      ${ownLimit(m.name)?'':riskNote(t)}${orderTip(m)}
      ${x.verdict==='Setup ready' ? `<button class="primary" onclick="prefillTrade('${t}')">Review and log trade</button>` : '<p class="mute">Journal transfer is locked until every check passes.</p>'}` : ''}
    ${earnTradeCard(t)}
    ${x.timing ? hourBlock(t,x) : neutralHour(t)}
    ${x.choices?.length ? `<details class="study-fold"><summary>Compare ${x.choices.length} trades for this idea</summary>${x.choices.map(c => tradeChoice(c,x.verdict==='Setup ready'?m:null)).join('')}</details>` : ''}
    ${strategyLab(t,x)}
    ${resultPanels(t)}
    ${facts ? `<details class="study-fold"><summary>All facts the app found (${x.facts.length})</summary><ul class="opt-facts">${facts}</ul></details>` : ''}
    <p class="note">Before you trade, answer yourself: Is the reason mine? Am I OK losing the full amount? Am I reacting to a move? ${courseHelp(m?.name||x.strategy)}</p>
    <p class="note">${esc(x.note || '')} Prices are from the close. Strikes and chances are estimates.</p>
  </div>`;
}

function setupsPage(){
  const s = optSettings();
  const rows = TICK.map(t => ({t, x: setupView(t)})).filter(r => r.x);
  const order = {'Setup ready': 0, 'Wait': 1, 'Skip': 2};
  rows.sort((a, b) => order[a.x.verdict] - order[b.x.verdict] || a.t.localeCompare(b.t));
  const count = k => rows.filter(r => r.x.verdict === k).length;
  const shown = rows.filter(r => setupFilter === 'all' || r.x.verdict === setupFilter);
  const filters = [['all', 'All'], ['Setup ready', 'Ready · ' + count('Setup ready')], ['Wait', 'Wait · ' + count('Wait')], ['Skip', 'Skip · ' + count('Skip')]];
  const used=riskRoom('');
  return `<section class="put-finder">
    <div class="date-line">Watchlist · ${esc(barDate('SPY'))} close</div>
    <h1>Options setups</h1>${pauseBanner()}${stageNote()}
    <p class="mute">Each close, 18 strategies are checked per stock. Ready means all nine checks passed. Open a stock to see the ranking. Verify fresh quotes before acting.</p>
    <div class="card opt-settings"><b>Your sizing</b>
      <label>Cash for sold puts $ <input type="number" min="0" step="100" value="${s.cash}" onchange="saveOptSetting('cash',this.value)"></label>
      <label>Account $ <input type="number" min="0" step="500" value="${s.account}" onchange="saveOptSetting('account',this.value)"></label>
      <label>Risk per trade % <input type="number" min="0" step="0.5" value="${s.risk}" onchange="saveOptSetting('risk',this.value)"></label>
      <span class="mute">= $${Math.round(s.account * s.risk / 100).toLocaleString()} most you can lose per trade</span>
      <label>Max open risk % <input type="number" min="0" step="1" value="${s.maxOpen}" onchange="saveOptSetting('maxOpen',this.value)"></label>
      <label>Per stock % <input type="number" min="0" max="100" step="0.5" value="${s.maxSymbol}" onchange="saveOptSetting('maxSymbol',this.value)"></label>
      <label>Per sector % <input type="number" min="0" max="100" step="0.5" value="${s.maxSector}" onchange="saveOptSetting('maxSector',this.value)"></label>
      <label>Weekly stop % <input type="number" min="0" step="1" value="${s.weeklyStop}" onchange="saveOptSetting('weeklyStop',this.value)"></label>
      <span class="mute">Open now ${used.total==null?esc(used.limit):dollars(used.total)} of $${Math.round(s.account * s.maxOpen / 100).toLocaleString()} · pause after 3 losses in a row or a $${Math.round(s.account * s.weeklyStop / 100).toLocaleString()} losing week</span>
      ${used.shares||used.puts||used.need?`<span class="mute">Outside this limit: shares ${dollars(used.shares||0)} · sold puts tie up ${dollars(used.need||0)}${used.need>s.cash?' (more than your put cash, so they count as open risk)':''}</span>`:''}
      <small>The % limits cover bought options and spreads. Sold puts use only the cash you set aside here (at most a quarter in one stock, but always one contract). Covered calls and collars use shares you own. Those can still lose most of their value in a crash. Funds share one group. Unknown risk pauses new setups. ${window.__user?'Changes update sizes here now and contract selection after the close.':'Sign in to sync settings with nightly alerts.'}</small></div>
    ${earnList()}
    <div class="tools">${filters.map(([id, label]) => `<button aria-pressed="${setupFilter === id}" class="${setupFilter === id ? 'on' : ''}" onclick="setupFilter='${id}';render()">${label}</button>`).join('')}</div>
    ${rows.length ? shown.map(({t, x}) => `<div class="put-row opt-row"><button class="link" onclick="go('${t}');setTimeout(()=>jumpStockSection('opt-setup'),50)">${esc(t)}</button>
      <span><span class="pill ${VERDICT_TONE[x.verdict]}">${esc(x.verdict)}</span> <b>${esc(x.bucket)}</b>${x.main&&(!x.ranking||x.verdict==='Setup ready') ? ` · ${esc(x.main.name)} · ${esc(x.main.exp)} · risk ${money(x.main.maxLoss)} each · ${x.main.size} contract${x.main.size === 1 ? '' : 's'}` : ''}
      <small>${esc(x.verdict === 'Setup ready' ? x.reason : x.why)}</small></span></div>`).join('')
      : '<p>Waiting for the first nightly run.</p>'}
    ${ideasCard()}${paperCard()}
  </section>`;
}

// ---------- Top box on each stock page: my trade, tonight's setup, payoff, paper trades, my view ----------
const DIR_VIEWS = ["Up", "Down", "Range", "Don't know"];
function myView(t){ return (store.get('dirView', {}) || {})[t] || null; }
function setView(t, v){
  const all = {...(store.get('dirView', {}) || {})};
  if (v) all[t] = v; else delete all[t];
  store.set('dirView', all); render();
}
// Journal trade -> option legs (side +1 buy / -1 sell). Shares have none.
function tradeLegs(x){
  if (x.kind === 'multi') return (x.legs || []).filter(q => +q.strike > 0).map(q => ({side:+q.side, type:q.type, strike:+q.strike}));
  const k = {call:[1,'C'], longput:[1,'P'], put:[-1,'P'], cc:[-1,'C']}[x.kind];
  return k && +x.strike > 0 ? [{side:k[0], type:k[1], strike:+x.strike}] : [];
}
// Profit or loss of 1 contract at expiry, at stock price s.
function payoffAt(legs, net, credit, s){
  const v = legs.reduce((a, q) => a + q.side * Math.max(0, q.type === 'C' ? s - q.strike : q.strike - s), 0);
  return (v + (credit ? net : -net)) * 100;
}
function payoffSvg(legs, net, credit, spot, id){
  if (!legs.length || !(net >= 0) || !(spot > 0)) return '';
  const ks = legs.map(q => q.strike), lo0 = Math.min(spot, ...ks), hi0 = Math.max(spot, ...ks), pad = Math.max((hi0 - lo0) * 0.6, spot * 0.08);
  const lo = Math.max(0,lo0 - pad), hi = hi0 + pad, W = 360, H = 150, L = 55, R = 8, T = 10, B = 24, n = 120;
  const pts = [...new Set([...ks,...Array.from({length:n+1},(_,i)=>lo+(hi-lo)*i/n)])]
    .sort((a,b)=>a-b).map(s=>[s,payoffAt(legs,net,credit,s)]);
  const ys = pts.map(p => p[1]), top = Math.max(...ys, 1), bot = Math.min(...ys, -1);
  const X = s => L + (s - lo) / (hi - lo) * (W - L - R), Y = v => T + (top - v) / (top - bot) * (H - T - B);
  const path = pts.map((p, i) => (i ? 'L' : 'M') + X(p[0]).toFixed(1) + ' ' + Y(p[1]).toFixed(1)).join('');
  const area = path + `L${X(hi).toFixed(1)} ${Y(0).toFixed(1)}L${X(lo).toFixed(1)} ${Y(0).toFixed(1)}Z`;
  // The visible price window can hide both a break-even and a larger loss.
  const result=payoffs(legs.map((q,i)=>({n:q.side,put:q.type==='P',strike:q.strike,days:0,
    premium:i===0?(credit?-net:net)/q.side:0})),null,0);
  const be=result.roots.map(Number);
  const topTxt=isFinite(result.profit)?dollars(result.profit):'no limit';
  const botTxt=isFinite(result.loss)?dollars(result.loss):'unlimited';
  const axis=v=>(v<0?'−':'')+'$'+Math.abs(Math.round(v)).toLocaleString();
  const data = esc(JSON.stringify({legs, net, credit, lo, hi, L, R, W}));
  return `<figure class="payoff" data-pay="${data}">
    <svg viewBox="0 0 ${W} ${H}" role="img" aria-label="Profit or loss at expiry for 1 contract. Most profit ${topTxt}, most loss ${botTxt}${be.length ? ', break-even ' + be.map(b => '$' + f2(b)).join(' and ') : ''}.">
      <defs><clipPath id="up${id}"><rect x="0" y="0" width="${W}" height="${Y(0)}"/></clipPath><clipPath id="dn${id}"><rect x="0" y="${Y(0)}" width="${W}" height="${H}"/></clipPath></defs>
      <path d="${area}" class="pay-win" clip-path="url(#up${id})"/><path d="${area}" class="pay-loss" clip-path="url(#dn${id})"/>
      <line x1="${L}" x2="${W - R}" y1="${Y(0)}" y2="${Y(0)}" class="pay-zero"/>
      <path d="${path}" class="pay-line"/>
      <line x1="${X(spot)}" x2="${X(spot)}" y1="${T}" y2="${H - B}" class="pay-spot"/>
      <text x="${X(spot)}" y="${H - 8}" text-anchor="middle" class="pay-txt">close $${f2(spot)}</text>
      <text x="${L - 4}" y="${Y(top) + 4}" text-anchor="end" class="pay-txt">${axis(top)}</text>
      <text x="${L - 4}" y="${Y(bot)}" text-anchor="end" class="pay-txt">${axis(bot)}</text>
      <text x="${L - 4}" y="${Y(0) + 4}" text-anchor="end" class="pay-txt">$0</text>
      <line class="pay-cross" x1="0" x2="0" y1="${T}" y2="${H - B}" visibility="hidden"/>
    </svg><figcaption class="pay-tip mute">At expiry, 1 set · Max loss ${botTxt}. ${be.length ? 'Break-even ' + be.map(b => '$' + f2(b)).join(' / ') + '. ' : ''}Touch or hover for P/L.</figcaption></figure>`;
}
document.addEventListener('pointermove', e => {
  const fig = e.target.closest?.('.payoff[data-pay]');
  if (!fig) return;
  const p = JSON.parse(fig.dataset.pay), svg = fig.querySelector('svg'), r = svg.getBoundingClientRect();
  const x = (e.clientX - r.left) / r.width * p.W;
  if (x < p.L || x > p.W - p.R) return;
  const s = p.lo + (x - p.L) / (p.W - p.L - p.R) * (p.hi - p.lo), v = payoffAt(p.legs, p.net, p.credit, s);
  const c = fig.querySelector('.pay-cross'); c.setAttribute('x1', x); c.setAttribute('x2', x); c.setAttribute('visibility', 'visible');
  fig.querySelector('.pay-tip').innerHTML = `If ${esc(fig.closest('[data-t]')?.dataset.t || 'the stock')} is <b>$${f2(s)}</b> at expiry: <b class="${v >= 0 ? 'good' : 'bad'}">${v >= 0 ? '+' : '−'}$${Math.abs(Math.round(v)).toLocaleString()}</b> per contract`;
});

// ---------- 1-hour chart: timing the entry only (the weekly and daily charts give the idea) ----------
// Levels come from the nightly run; the price is the live 15-minute quote when the market is open.
function hourTip(tm, px){
  if (!tm || !(px > 0)) return tm?.tip || '';
  const s = tm.sup, r = tm.res, near = tm.atr / 2;
  const m = z => z[0] === z[1] ? '$' + f2(z[0]) : '$' + f2(z[0]) + '–$' + f2(z[1]);
  const sn = tm.supN ? '1-hour support' : 'the 2-week low', rn = tm.resN ? '1-hour resistance' : 'the 2-week high';
  let t;
  if (tm.bucket === 'Up') t = px < s[0] - near ? `Fell below ${sn} ${m(s)}: wait for it to settle, then check the daily level`
    : px <= s[1] + near ? `At ${sn} ${m(s)}: watch for confirmation` : `Better entry on a dip to ${sn} ${m(s)} (${((px / s[1] - 1) * 100).toFixed(1)}% below now)`;
  else if (tm.bucket === 'Down') t = px > r[1] + near ? `Broke above ${rn} ${m(r)}: wait for it to settle, then check the daily level`
    : px >= r[0] - near ? `At ${rn} ${m(r)}: watch for confirmation` : `Better entry on a bounce to ${rn} ${m(r)} (${((r[0] / px - 1) * 100).toFixed(1)}% above now)`;
  else if (tm.bucket === 'Range') t = `1-hour support ${m(s)}, resistance ${m(r)}`;
  else return '';
  return t + (tm.clash ? '. ' + tm.clash : '');
}
function hourSvg(t, tm, px){
  const b = DATA[t]?.h1;
  if (!b?.c?.length || !tm) return '';
  const n = b.c.length, W = 372, H = 150, L = 4, R = 106, T = 8, B = 18;
  const vals = [...b.h, ...b.l, ...tm.sup, ...tm.res, px].filter(Number.isFinite);
  const top = Math.max(...vals), bot = Math.min(...vals), pad = (top - bot) * 0.04 || 1;
  const Y = v => T + (top + pad - v) / (top - bot + 2 * pad) * (H - T - B), step = (W - L - R) / n, X = i => L + step * (i + 0.5);
  const band = (z, cls, txt) => { const y1 = Y(z[1]), y2 = Y(z[0]);
    return `<rect x="${L}" width="${W - L - R}" y="${y1 - 1}" height="${Math.max(2, y2 - y1 + 2)}" class="${cls}"/>
      <text x="${W - R + 4}" y="${(y1 + y2) / 2 + 3}" class="pay-txt">${txt}</text>`; };
  const days = b.t.map((x, i) => [x.slice(0, 5), i]).filter(([d], i) => i === 0 || d !== b.t[i - 1].slice(0, 5));
  const candles = b.c.map((c, i) => { const up = c >= b.o[i], x = X(i), w = Math.max(1.5, step * 0.6);
    const y1 = Y(Math.max(c, b.o[i])), y2 = Y(Math.min(c, b.o[i]));
    return `<g class="${up ? 'h1-up' : 'h1-dn'}"><title>${esc(b.t[i])} · open $${f2(b.o[i])} high $${f2(b.h[i])} low $${f2(b.l[i])} close $${f2(c)}</title>
      <line x1="${x}" x2="${x}" y1="${Y(b.h[i])}" y2="${Y(b.l[i])}"/><rect x="${x - w / 2}" width="${w}" y="${y1}" height="${Math.max(1, y2 - y1)}"/></g>`; }).join('');
  const sName = tm.supN ? 'support' : '2-wk low', rName = tm.resN ? 'resistance' : '2-wk high';
  return `<figure class="payoff hour-chart">
    <svg viewBox="0 0 ${W} ${H}" role="img" aria-label="1-hour candles, last ${days.length} days. ${sName} $${f2(tm.sup[0])}, ${rName} $${f2(tm.res[1])}, now $${f2(px)}.">
      ${days.map(([d, i], k) => `<line x1="${X(i) - step / 2}" x2="${X(i) - step / 2}" y1="${T}" y2="${H - B}" class="h1-day"/>${k % 2 ? '' : `<text x="${X(i) - step / 2 + 2}" y="${H - 5}" class="pay-txt">${d.replace('-', '/')}</text>`}`).join('')}
      ${band(tm.sup, 'h1-sup', `${sName} $${f2(tm.sup[1])}`)}${band(tm.res, 'h1-res', `${rName} $${f2(tm.res[0])}`)}
      ${candles}
      <line x1="${L}" x2="${W - R}" y1="${Y(px)}" y2="${Y(px)}" class="pay-spot"/><text x="${W - R + 4}" y="${Y(px) + 3}" class="pay-txt h1-now">now $${f2(px)}</text>
    </svg><figcaption class="mute">1-hour candles, last ${days.length} trading days (to ${esc(tm.asof)}). Hover a candle for its prices.</figcaption></figure>`;
}
function hourBlock(t, x){
  const tm = x?.timing;
  if (!tm || x.bucket !== tm.bucket || !['Up', 'Down', 'Range'].includes(tm.bucket)) return neutralHour(t,tm);
  const px = stockQuote(t).price;
  return `<div class="hour-block"><h3>Entry timing · 1-hour chart</h3>
    <p>${esc(hourTip(tm, px))}</p>${hourSvg(t, tm, px)}
    <small class="mute">The daily chart gives the idea; the 1-hour chart only helps pick a better entry price. Timing alone cannot clear a failed check. Confirm the current quote before acting.</small></div>`;
}

function myTradesHtml(t){
  if (readJournal() === null) return '<p class="bad">Journal unavailable.</p>';
  const all = trades(), mine = all.map((x, i) => [x, i]).filter(([x]) => x.t === t && openTrade(x));
  const night = store.get('watchNow', null), seen = night?.alerts?.filter(a => a.t === t) || [];
  if (!mine.length) return `<p class="mute">No open trade in ${esc(t)}.</p>`;
  const px = DATA[t].c.at(-1);
  return mine.map(([x, i]) => {
    const r = position(x, i), legs = tradeLegs(x), net = tradeNumber(x.entry);
    const id = String(x.id || ['t','d','kind','strike','expiry'].map(k => x[k] ?? '').join('|')), al = seen.filter(a => a.id === id);
    const kind=x.strategy||KIND[x.kind];
    return `<div class="top-trade">
      <div><b>${esc(kind)}</b> · ${esc(x.qty)} × ${legs.map(q => (q.side > 0 ? 'buy ' : 'sell ') + '$' + q.strike + (q.type === 'C' ? 'C' : 'P')).join(' / ') || 'shares'}${x.expiry ? ' · ' + esc(x.expiry) : ''}
        · <span class="${tone(r.profit)}">${r.profit == null ? (r.share ? 'No price yet' : 'P/L needs a premium update') : gain(r.profit)}</span>
        <button type="button" class="link" onclick="go('journal');setTimeout(()=>editTrade(${i}),30)">Edit / close</button></div>
      ${al.length ? `<ul class="top-alerts">${al.map(a => `<li class="${a.urgent ? 'bad' : 'risk-attention'}">${a.urgent ? '⚠ ' : ''}${esc(a.text)}</li>`).join('')}</ul><small class="mute">Trade watcher · ${esc(night.asof)} close</small>` :
        r.flags.length ? `<div class="risk-attention">${esc(r.flags.join(' · '))}</div>` : '<div class="good">Check your latest broker quotes and fills.</div>'}
      ${legs.length && net>0 && x.kind!=='cc'&&!sharePlans.includes(x.strategy) && new Set((x.legs||[]).map(q=>q.exp)).size<2 ? payoffSvg(legs,net,creditTrade(x),px,'t'+i):''}
      ${manageTrade(t,x,i)}
    </div>`;
  }).join('');
}
function paperFor(t){
  const rows = (store.get('paper', null)?.trades || []).filter(r => r.t === t);
  if (!rows.length) return `<p class="mute">No pretend trades in ${esc(t)} yet. One position per stock when quotes and risk allow.</p>`;
  const done = rows.filter(r => r.closed), sum = done.reduce((a, r) => a + (r.pnl || 0), 0), wins = done.filter(r => r.pnl > 0).length;
  return `<div class="mute">${done.length} closed (${wins} won) · ${gain(sum)} total · ${rows.filter(r=>!r.closed&&!r.unresolved).length} open · ${rows.filter(r=>r.unresolved).length} unpriced</div>
    <table class="top-paper"><tr><th>Opened</th><th>Trade</th><th>Result</th></tr>${[...rows].reverse().slice(0, 5).map(r =>
      `<tr><td>${esc(r.opened)}</td><td>${esc(r.name)}</td><td class="${tone(r.pnl)}">${r.closed ? gain(r.pnl) + ' · ' + esc(r.exitWhy) : r.unresolved?'unpriced':'open'}</td></tr>`).join('')}</table>`;
}
function topBox(t){
  const x = setupView(t), v = myView(t), app = x?.direction?.app || x?.bucket;
  const pending = v && x && v !== x.bucket;
  const verdict = !x ? null : v === "Don't know" ? 'Skip' : pending ? 'Wait' : x.verdict;
  const m = x?.main, px = DATA[t].c.at(-1);
  return `<section class="card top-box" id="top-box" data-t="${esc(t)}">
    <div class="top-grid">
      <div><h2>Options setup tonight</h2>
        ${!x ? '<p class="mute">Waiting for the first nightly run.</p>' : `
        <div class="opt-head"><span class="pill ${VERDICT_TONE[verdict]}">${esc(verdict)}</span> <b>${esc(v || x.bucket)}</b> · IV rank ${x.ivRank ?? '—'}</div>
        <p>${esc(pending ? (v === "Don't know" ? 'You chose "Don\'t know": no trade.' : `Your view is ${v}. Tonight's run (after the close) builds a trade for it.`) : verdict === 'Setup ready' ? x.reason : x.why)}</p>
        ${m && !pending && (!x.ranking||verdict==='Setup ready') ? `<div><b>${esc(m.name)}</b> · ${esc(legText(m))} · ${esc(m.exp)} · ${m.credit ? 'collect' : 'pay'} $${Math.round(m.net * 100)} · estimated risk ${money(m.maxLoss)} each</div>
          ${m.basis||m.legs.some(q=>q.exp!==m.exp)?`<p class="mute">${esc(m.exits.guide)} See Test my idea for scenarios.</p>`:payoffSvg(m.legs, m.net, m.credit, px, 's')}
          ${verdict === 'Setup ready' ? `<button class="primary" onclick="prefillTrade('${t}')">Review and log trade</button>` : ''}` : ''}
        ${pending?'':warnList(x)}${scanSummary(t,x)}
        ${earnPlanOf(t)?`<button class="link" onclick="jumpStockSection('opt-setup')">Earnings trade: ${earnState(t,earnPlanOf(t)).ready?'ready at half size':'wait'} ↓</button>`:''}
        ${pending?'':x.timing ? hourBlock(t,x) : neutralHour(t)}
        <button class="link" onclick="jumpStockSection('opt-setup')">All 9 checks and trade choices ↓</button>
        <button class="link" onclick="jumpStockSection('opt-setup');document.getElementById('strategy-lab').open=true;document.getElementById('strategy-lab').scrollIntoView()">Test my idea ↓</button>`}
        <div class="view-row"><small>Direction: the app reads <b>${esc(app || '—')}</b>. Do you disagree?</small>
          <div class="tools" role="group" aria-label="My direction for ${esc(t)}">${DIR_VIEWS.map(k =>
            `<button aria-pressed="${v === k}" class="${v === k ? 'on' : ''}" onclick="setView('${t}', ${v === k ? 'null' : `'${k.replace("'", "\\'")}'`})">${esc(k)}</button>`).join('')}
            ${v ? `<button onclick="setView('${t}', null)">Use the app's</button>` : ''}</div></div>
      </div>
      <div><h2>My trade in ${esc(t)}</h2>${myTradesHtml(t)}
        <h2>Price alerts</h2>${alertsBox(t)}
        <h2>Pretend trades (paper log)</h2>${paperFor(t)}</div>
    </div></section>`;
}

// Positions are reserved once. A scenario in the lab changes the nightly scan only on explicit save.
const sharePlans=['Covered call','Protective put','Collar'];
const movePlans=['Long straddle','Long strangle'];
function scanPrefs(t){return store.get('scanPrefs',{})?.[t]||{};}
function scanInventory(t){
  let shares=0,basis=0,cash=Math.min(optSettings().cash,optSettings().account);
  for(const x of (readJournal()||[]).filter(openTrade)){
    if(x.kind==='put')cash-=+x.qty*100*(+x.strike||0);
    if(x.t!==t)continue;
    if(x.kind==='shares'){shares+=+x.qty;basis=Math.max(basis,+x.entry);}
    if(x.kind==='cc'||['Collar','Protective put'].includes(x.strategy))shares-=+x.qty*100;
  }
  return {shares:Math.max(0,shares),basis,cash:Math.max(0,cash),pool:Math.min(optSettings().cash,optSettings().account)};
}
function scanSize(t,m,room){
  if(!ownLimit(m.name))return m.maxLoss>0?Math.floor((room+1e-8)/m.maxLoss):0;
  const pref=scanPrefs(t),inv=scanInventory(t);
  if(riskRoom(t).hold)return 0;
  // At most a quarter of the put cash in one stock; one contract is always allowed.
  if(m.name==='Cash-secured put')return pref.buy?Math.min(Math.floor(inv.cash/m.cash),Math.max(1,Math.floor(.25*inv.pool/m.cash))):0;
  if((m.name!=='Protective put'&&!pref.sell)||inv.basis>m.basis)return 0;
  return Math.floor(inv.shares/100);
}
function sizeText(t,m,size,r){
  const n=`${size} contract${size===1?'':'s'}`;
  if(r.hold)return r.limit;
  return m.name==='Cash-secured put'?`${n} · sets aside ${dollars(m.cash)} each, you have ${dollars(scanInventory(t).cash)} · could lose ${dollars(m.maxLoss)} each if the stock went to zero`:
    `${n} · uses 100 of your shares each · the shares can still lose up to ${dollars(m.maxLoss)} per 100`;
}
function scanForm(t){
  const p=scanPrefs(t), a=scanInventory(t);
  const check=(k,label)=>`<label><input type="checkbox" id="scan_${k}" ${p[k]?'checked':''}>${label}</label>`;
  return `<details class="study-fold scan-edit"><summary>Nightly preferences · ${esc(t)}</summary>
    <small>${Math.floor(a.shares)} available shares · ${dollars(a.cash)} available for puts. Set your cash in Options setups.</small>
    ${window.__user?`${check('buy','I would buy 100 shares if assigned.')}
    ${check('sell','I would sell my shares at the selected strike.')}
    ${check('events','Allow long-term plans across reports. I’ll review each earnings date.')}
    ${check('use','Use the current view, price and date from Test my idea.')}
    <div class="tools"><button onclick="saveScan('${t}')">Save for tonight</button>
    <button onclick="saveScan('${t}',true)">Clear</button></div>
    <div role="status" id="scan_note">${p.date?esc(labViews[p.view])+' · '+dollars(p.price)+' by '+esc(p.date):'Uses the chart unless you save a target.'}</div>`:
      '<p>Sign in to save preferences. Guest comparisons use example settings.</p>'}
    <small>Leave these off to keep simulations separate. To screen both directions, select Big move either way and set a target the expected distance from the close. For LEAPS or a diagonal, use an upside target 180 days or more away.</small></details>`;
}
function saveScan(t,clear=false){
  if(!window.__user)return;
  const all={...store.get('scanPrefs',{})}, note=$('#scan_note');
  if(clear)delete all[t];
  else{
    const pref={};
    for(const k of ['buy','sell','events','use'])if($('#scan_'+k).checked)pref[k]=true;
    if(pref.use){
      const view=$('#lab_view').value,price=+$('#lab_price').value,date=$('#lab_date').value;
      if(view==='all'||!(price>0&&price<1e10&&validDay(date)&&date>TODAY&&date<=addDays(TODAY,1095))){
        note.textContent='Set a specific view, a positive target and a future date in Test my idea.';return;
      }
      Object.assign(pref,{view,price,date});
    }
    all[t]=pref;
  }
  store.set('scanPrefs',all);
  render();jumpStockSection('opt-setup');
  $('.scan-edit').open=true;
  $('#scan_note').textContent='Updated for the next nightly scan.';
}
function rankPanel(t,x){
  if(!x?.ranking?.length)return `<p class="mute">All 18 decisions will appear after the next scan.</p>${scanForm(t)}`;
  const ready=x.verdict==='Setup ready';
  const ranks=x.ranking.map(r=>{
    if(!r.ok)return r;
    const m=x.choices.find(q=>q.name===r.name);
    if(!ready||!m)return {...r,ok:false,why:x.why||'Review the latest close'};
    if(!scanSize(t,m,riskRoom(t).room))return {...r,ok:false,why:'Check current limits, shares or cash'};
    if(m.exits?.review<=marketClock().date||!earnFits(t,m,marketClock().date))return {...r,ok:false,why:'Review dates or earnings'};
    return r;
  });
  const ok=ranks.filter(r=>r.ok), bad=ranks.filter(r=>!r.ok);
  return `<details class="study-fold scan-list">
    <summary>${ranks.length} strategies checked · ${ok.length} eligible</summary>
    ${x.savedOnly?'<p class="mute">Using the previous close’s saved contracts. The next full scan can check more strikes and expirations.</p>':''}
    <p class="mute">Ranked by fit with your view, IV, time, quote spread and risk. Rank is not a probability.</p>
    ${[...ok,...bad].map((r,i)=>`<div class="scan-row"><div class="${r.ok?'good':'mute'}">${r.ok?i+1:'–'}</div>
      <div><b>${esc(r.name)}</b><small>${esc(r.why)}</small></div>
      <details><summary>Learn</summary>${courseHelp(r.name,true)}</details></div>`).join('')}
    </details>${scanForm(t)}`;
}
function earnFits(t,m,date){
  const d=DATA[t], next=d.earn?.next?.d;
  if(!d.etf&&(!validDay(next)||dateConflict(t)||next<date))return false;
  if(!next||m.legs.every(q=>q.exp<next))return true;
  return !!(m.acrossReports&&scanPrefs(t).events&&next>addDays(date,7)&&(m.name==='LEAPS call'||(m.name==='Diagonal spread'&&next>m.exp)));
}
function setupKind(m){
  if(m.legs.length!==1)return 'multi';
  if(m.credit)return m.legs[0].type==='C'?'cc':'put';
  return m.legs[0].type==='C'?'call':'longput';
}
function overlayLoss(m,x){
  if(!sharePlans.includes(m.name))return maxLossOf(x);
  return +x.qty*(m.maxLoss+100*(m.credit?m.net-x.entry:x.entry-m.net));
}
function scanSummary(t,x){
  const ok=x.ranking?.filter(r=>r.ok)||[];
  const ready=x.verdict==='Setup ready';
  if(!x.ranking)return '';
  const second=ready&&ok.slice(1).find(r=>x.choices.some(c=>c.name===r.name&&scanSize(t,c,riskRoom(t).room)>0&&earnFits(t,c,marketClock().date)&&c.exits.review>marketClock().date));
  return `<button class="link scan-open" onclick="jumpStockSection('opt-setup');document.querySelector('.scan-list').open=true">${x.ranking.length} checked · ${ready?'See ranking':'See why none qualify'} ↓</button>
    ${second?`<small>Alternative · ${esc(second.name)}</small>`:''}`;
}

function resultPanels(t){
  const h=DATA[t]?.annualIV?.replay;
  const closed=trades().filter(x=>x.t===t&&!openTrade(x)&&x.kind!=='shares'&&Number.isFinite(pnl(x)));
  const totals=new Map();
  for(const x of closed){
    const name=x.strategy||KIND[x.kind]||'Option';
    const a=totals.get(name)||{n:0,usd:0};
    a.n++;a.usd+=pnl(x);totals.set(name,a);
  }
  return `<details class="study-fold scan-history"><summary>History &amp; my results</summary>
    <b>My closed options · ${closed.length}</b>
    ${[...totals].map(([name,a])=>`<div class="scan-row"><span>${a.n}</span><span>${esc(name)}</span><b>${gain(a.usd)}</b></div>`).join('')||'<p class="mute">No closed option entries for this stock.</p>'}
    <small>Uses the fills you logged. Share gains and losses are separate.</small>
    <h3>Historical expiration check</h3>
    ${h?`<p class="mute">${h.n} overlapping observations · ${h.expiries} expirations · ${esc(h.start)} to ${esc(h.through)}</p>
      ${Object.entries(h.strategies).map(([name,a])=>`<div class="scan-row"><span>·</span><div>${esc(name)}<small>${a.above} of ${h.n} above cost · average per set</small></div><b>${gain(a.avg)}</b></div>`).join('')}
      <small>Near-the-money call and put last sales, 60–90 days out, valued at expiry. The same dates overlap. This excludes spreads, fees and early exits. These observations do not test the selection rules. Other strategies need more historical quotes.</small>`:
      '<p class="mute">Waiting for matching historical premiums and expiration prices.</p>'}
  </details>`;
}
