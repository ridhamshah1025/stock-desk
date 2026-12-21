// Extra screens and chart layers. Uses DATA, $, store and friends from the page script.
const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
let tf = 'D';
function setTf(x){
  if (tf === x) return;
  tf = x;
  chartOffset = 0;
  render();
}

// ---------- decision rows ----------
function priceVerdict(C, S){
  const pe = C.fpe || C.pe, H = S.peHist;
  if (H && C.pe > 0) {
    const r = C.pe / H.median;
    return [r <= 0.85 ? 'Cheaper than usual' : r <= 1.2 ? 'Usual price' : 'Dearer than usual', r <= 0.85 ? 'good' : r <= 1.2 ? 'mid' : 'bad', ' (P/E ' + num(C.pe) + ', its usual ' + num(H.median) + ')', r > 1.2];
  }
  if (pe == null || pe <= 0) return ['No P/E', 'mid', '', false];
  return [pe < 18 ? 'Cheap-ish' : pe <= 30 ? 'Fair' : 'Rich', pe < 18 ? 'good' : pe <= 30 ? 'mid' : 'bad', ' (P/E ' + num(pe) + ')', pe > 30];
}
const clueCount = S => (S.clues || []).filter(c => c.ok).length;
const marketDown = S => (S.market || []).length > 0 && S.market.filter(m => m.t === 'Down').length * 2 > S.market.length;
function extraRows(S){
  const rows = [];
  if (S.market && S.market.length) rows.push(['Market', marketDown(S) ? 'bad' : S.market.every(m => m.t === 'Up') ? 'good' : 'mid', S.market.map(m => m.k + ' ' + (m.t || '—').toLowerCase()).join(' · ')]);
  if (S.bo) rows.push(['Breakout checks', S.bo.volOk && S.bo.strong ? 'good' : 'mid',
    (S.bo.vol == null ? 'volume ?' : 'volume ' + S.bo.vol + '×' + (S.bo.volOk ? '' : ' (weak)')) + ' · ' + (S.bo.strong ? 'strong close' : 'weak close') + ' · ' + (S.bo.retest != null ? 'retest held' : 'no retest yet')]);
  return rows;
}
function evidenceCard(S){
  const last = (S.candles || []).slice(-4).reverse();
  const tails = S.tails.filter(q => q.i >= S.c.length - 10).map(q => ({i:q.i, k: q.k === 'BT' ? 'Bottoming tail (big volume)' : 'Topping tail (big volume)', d: q.k === 'BT' ? 1 : -1}));
  const all = [...last, ...tails].sort((a, b) => b.i - a.i).slice(0, 5);
  const col = d => d > 0 ? 'good' : d < 0 ? 'bad' : 'mid';
  return `<div class="grid2" style="margin-bottom:14px">
    <div class="card"><h2>Recent candles</h2>${all.map(p => `<div class="q"><span class="mute">${S.d[p.i].slice(5)}</span><span class="v ${col(p.d)}">${p.d > 0 ? '▲ ' : p.d < 0 ? '▼ ' : ''}${p.k}</span></div>`).join('') || '<div class="mute">no named candle lately</div>'}
      <div class="note"><a onclick="go('guide');setTimeout(()=>learnGo('c'),60)" style="cursor:pointer;text-decoration:underline">What each candle looks like</a></div></div>
    <div class="card"><h2>Chart patterns</h2>${(S.patterns || []).map(p => `<div class="q"><span><b class="${p.bias === 'bull' ? 'good' : 'bad'}">${p.name}</b><br><span class="mute" style="font-size:12px">${p.note}</span></span><span class="v">${p.status}</span></div>`).join('') || '<div class="mute">none right now</div>'}
      <div class="note"><a onclick="go('guide');setTimeout(()=>learnGo('p'),60)" style="cursor:pointer;text-decoration:underline">What each pattern looks like</a></div></div></div>`;
}

// Daily closes from the break's confirmation window through the snapshot date.
function breakPlot(S, event){
  const first = S.d.indexOf(event.known), hit = S.d.indexOf(event.day);
  if (first < 0 || hit <= first) return '';
  const prices = S.c.slice(first), low = Math.min(event.price, ...prices), high = Math.max(event.price, ...prices);
  if (!(high > low)) return '';
  const x = i => 8 + i * 304 / (prices.length - 1);
  const y = p => 10 + 78 * (high - p) / (high - low);
  const points = prices.map((p,i) => x(i)+','+y(p)).join(' ');
  const at = hit-first;
  return `<svg viewBox="0 0 320 98" aria-hidden="true">
    <path d="M8 ${y(event.price)} H312" stroke="var(--mute)" stroke-width="1.4" stroke-dasharray="5 4"/>
    <polyline points="${points}" fill="none" stroke="var(--blue)" stroke-width="2.2" stroke-linejoin="round"/>
    <circle cx="${x(at)}" cy="${y(event.close)}" r="5" stroke="var(--bg)" stroke-width="2" fill="var(--ink)"/>
    </svg>`;
}
function structureCard(t){
  const S = DATA[t], a = S.structure;
  const card = (label, body) => `<details class="card fold" id="structure"><summary>Daily structure <small>${label}</small></summary>${body}</details>`;
  if (priceDateWarning(t)) return card('Check date','The saved chart is old or out of sync with SPY.');
  if (!a || a.asof !== barDate(t)) return card('Unavailable','Waiting for a complete chart with a matching closing quote.');
  const date = d => new Date(d+'T00:00:00Z').toLocaleDateString('en-US',{month:'short',day:'numeric',year:d.slice(0,4)===a.asof.slice(0,4)?undefined:'numeric',timeZone:'UTC'});
  const money = p => '$'+p.toLocaleString('en-US',{minimumFractionDigits:2,maximumFractionDigits:4});
  const e = a.last, now = S.c.at(-1);
  const level = (title, l) => `<div class="swing-row"><span>${title}</span><strong>${l ? money(l.price) : 'Pending'}</strong>
    ${l ? `<span class="mute">From ${date(l.pivot)} · confirmed ${date(l.known)}</span>` : ''}</div>`;
  const wicks = a.wicks.map(w => `<p>Price moved ${w.side==='up'?'above':'below'} ${money(w.price)} on ${date(a.asof)} but didn’t close beyond it.</p>`).join('');
  let label = 'No break yet', recap = 'No daily close has crossed a confirmed swing level in this history.';
  if (e) {
    const up = e.side === 'up', direction = up ? 'Up' : 'Down';
    const same = up ? now > e.price : now < e.price;
    const kind = e.kind === 'first' ? 'First break' : e.kind === 'BOS' ? 'It broke in the same direction again (BOS)' : 'The break changed direction (CHoCH)';
    label = `Last break · ${date(e.day)}`;
    recap = `<strong>${direction}ward break · ${date(e.day)}</strong>
      <p>The close of ${money(e.close)} was ${up?'above the swing high':'below the swing low'} of ${money(e.price)}. ${kind}.</p>
      ${breakPlot(S,e)}
      <div class="swing-legend"><span>Daily closes</span><span>Swing level</span><span>Break</span></div>
      <div class="mute">${date(e.known)} – ${date(a.asof)}</div>
      ${e.day !== a.asof ? `<p>The latest close is ${same?'':'back '}${now===e.price?'at':now>e.price?'above':'below'} ${money(e.price)}.</p>` : ''}`;
  }
  return card(label, `<p>Did the stock close past a recent high or low? If the high was $100, a move to $102 followed by a $99 close does not count as a break.</p><div class="swing-grid"><div>${recap}</div><div>
    <strong>${date(a.asof)} close · ${money(now)}</strong>${wicks}
    ${level('Swing high',a.high)}${level('Swing low',a.low)}
    <p class="mute">A swing takes five sessions on each side to confirm. Only a daily close beyond the level counts. Pending means there’s no confirmed, unbroken level yet.</p>
    </div></div><div class="note">Simplified daily rule · Uses five-session pivots without an inducement check. Labels can differ from All 44 and LuxAlgo. This view doesn’t affect checks or alerts.</div>`);
}

// ---------- chart layers ----------
function weeklyView(S){
  const W = [];
  S.d.forEach((d, i) => {
    const t = new Date(d + 'T00:00:00Z'), k = Math.floor((t / 864e5 + 3) / 7);
    let b = W[W.length - 1];
    if (!b || b.k !== k) W.push(b = {k, d, o:S.o[i], h:S.h[i], l:S.l[i], c:S.c[i], v:0, w200:null});
    b.h = Math.max(b.h, S.h[i]); b.l = Math.min(b.l, S.l[i]); b.c = S.c[i]; b.v += S.v[i]; b.w200 = S.w200[i];
  });
  const col = k => W.map(b => b[k]);
  const c = col('c'), v = col('v');
  const ema = n => { let e = c[0]; return c.map((x, i) => { e = i ? x * 2/(n+1) + e * (1 - 2/(n+1)) : x; return i >= n - 1 ? e : null; }); };
  let g = 0, l = 0;
  const rsi = c.map((x, i) => { if (!i) return null; const ch = x - c[i-1], up = Math.max(ch, 0), dn = Math.max(-ch, 0);
    if (i <= 14) { g += up/14; l += dn/14; if (i < 14) return null; } else { g = (g*13 + up)/14; l = (l*13 + dn)/14; }
    return Math.round((l ? 100 - 100/(1 + g/l) : 100) * 10) / 10; });
  const vavg = v.map((x, i) => i >= 9 ? v.slice(i - 9, i + 1).reduce((a, b) => a + b, 0) / 10 : null);
  const zones = ((S.weekly || {}).zones || []).map(z => ({...z, first: Math.max(0, W.findIndex(b => b.d >= z.d))}));
  return {d:col('d'), o:col('o'), h:col('h'), l:col('l'), c, v, vavg, rsi, e8:ema(8), e21:ema(21), e200:W.map(() => null), w200:col('w200'),
    zones, divs:[], tails:[], fall:null, rise:null, patterns:[], candles:[], gaps:[], fib:null};
}
function overlays(S, X, Y, i0, N, W, padR, lo, hi){
  let g = '';
  const inside = p => p > lo && p < hi;
  if (layers.gaps) (S.gaps || []).forEach(q => { const x = Math.max(X(q.i), 0); if (q.i>=N || q.hi < lo || q.lo > hi) return;
    g += `<rect x="${x}" y="${Y(Math.min(q.hi, hi))}" width="${W-padR-x}" height="${Math.max(2, Y(Math.max(q.lo, lo))-Y(Math.min(q.hi, hi)))}" fill="var(--blue)" opacity=".13"/><text x="${x+4}" y="${Y(Math.min(q.hi, hi))+11}">gap ${q.up ? '(support)' : '(resistance)'}</text>`; });
  if (layers.fib && S.fib && !chartOffset) S.fib.levels.forEach(l => { if (!inside(l.p)) return;
    g += `<line x1="0" x2="${W-padR}" y1="${Y(l.p)}" y2="${Y(l.p)}" stroke="var(--gold)" stroke-dasharray="6 5" opacity=".7"/><text x="4" y="${Y(l.p)-3}">Fib ${l.r} · ${f2(l.p)}</text>`; });
  if (layers.patterns && !chartOffset) (S.patterns || []).forEach(p => {
    const col = p.bias === 'bull' ? 'var(--up)' : 'var(--dn)', path = pts => pts.filter(q => q[0] >= i0).map(q => X(q[0]).toFixed(1) + ',' + Y(q[1]).toFixed(1)).join(' ');
    const sets = p.name.includes('wedge') ? [p.pts.slice(0, 2), p.pts.slice(2)] : [p.pts];
    sets.forEach(s => { g += `<polyline points="${path(s)}" fill="none" stroke="${col}" stroke-width="2.5" opacity=".8"/>`; });
    if (inside(p.level) && !p.name.includes('wedge')) g += `<line x1="${X(Math.max(p.pts[0][0], i0))}" x2="${W-padR}" y1="${Y(p.level)}" y2="${Y(p.level)}" stroke="${col}" stroke-dasharray="3 3"/>`;
    const a = p.pts.find(q => q[0] >= i0); if (a) g += `<text x="${X(a[0])}" y="${Y(a[1]) + (p.bias === 'bull' ? 16 : -8)}" style="fill:${col};font-weight:600">${p.name}</text>`; });
  if (layers.candles) (S.candles || []).forEach(p => { if (p.i < i0 || p.i >= N || p.i < N - 30) return;
    const y = p.d < 0 ? Y(S.h[p.i]) - 5 : Y(S.l[p.i]) + 11;
    g += `<text x="${X(p.i)}" y="${y}" text-anchor="middle" style="fill:${p.d > 0 ? 'var(--up)' : p.d < 0 ? 'var(--dn)' : 'var(--mute)'};font-weight:700">${p.d > 0 ? '▲' : p.d < 0 ? '▼' : '◆'}</text>`; });
  return g;
}

// ---------- company: SEC, IV rank, puts ----------
function secCard(S){
  if (!S.sec) return `<div class="card" style="margin-top:14px"><h2>Official SEC numbers</h2><div class="mute">Not loaded yet for this stock.</div></div>`;
  const row = (name, k, f = x => B(x)) => `<tr><td>${name}</td>${S.sec.map(x => `<td>${x[k] == null ? '—' : f(x[k])}</td>`).join('')}</tr>`;
  return `<div class="card" style="margin-top:14px;overflow-x:auto"><h2>Official numbers from SEC filings (10-K)</h2><table><tr><th>Year end</th>${S.sec.map(x => `<th>${x.d.slice(0, 7)}</th>`).join('')}</tr>
    ${row('Revenue', 'rev')}${row('Operating profit', 'op')}${row('Net profit', 'ni')}${row('Operating cash', 'ocf')}${row('Capex', 'capex')}</table></div>`;
}

function putCard(t){
  const S = DATA[t], P = S.opt.puts || [], px = S.c[lastIdx(S)];
  return `<div class="card" style="margin-top:14px;overflow-x:auto"><h2>Put-selling helper (cash-secured)</h2>
    <div class="mute" style="margin-bottom:8px">Separate 20–60 day comparison near −0.25 delta. Assignment can require buying 100 shares at the strike, even before expiry.</div>
    ${P.length ? `<table><tr><th>Expiry</th><th>Days</th><th>Strike</th><th>Est. credit</th><th>Cash to keep aside</th><th>Credit / cash</th><th>Break-even</th><th>vs today</th><th>Est. delta</th></tr>${P.map(x => `<tr><td>${x.exp}</td><td>${x.days}</td><td>${x.strike}</td><td>$${(x.mid*100).toFixed(0)}</td><td>$${(x.strike*100).toLocaleString()}</td><td>${(x.mid/x.strike*100).toFixed(1)}%</td><td><b>${f2(x.strike - x.mid)}</b></td><td>${pct(((x.strike - x.mid)/px - 1)*100)}</td><td>${num(x.delta,2)}</td></tr>`).join('')}</table>` : '<div class="mute">No puts loaded yet.</div>'}
    <div class="note">Only sell a put on a stock you want to own at that price. The stock can fall far below it. Delta measures price sensitivity. Check current quotes with your broker.</div></div>`;
}

// ---------- stock finder ----------
const FILTERS = [
  ['strong', 'Strong company', t => verdicts(t).co?.[0] === 'Strong'],
  ['price', 'Not dear', t => !!verdicts(t).price && verdicts(t).price[1] !== 'bad'],
  ['iv', '90-day IV under 50', t => (stockIV(t).iv ?? Infinity) < 50],
  ['sup', 'Near support', t => (DATA[t].clues || [])[0]?.ok],
  ['clue', '3 or more clues', t => clueCount(DATA[t]) >= 3],
  ['knife', 'Not a falling knife', t => !DATA[t].knife],
  ['pat', 'Bullish chart pattern', t => (DATA[t].patterns || []).some(p => p.bias === 'bull')]];
let picked = {};
function pickFilter(k, v){ picked[k] = v; render(); }
function findPage(){
  const rows = TICK.filter(t => FILTERS.every(([k, , f]) => !picked[k] || f(t)));
  return `<h1>Stock finder</h1><div class="mute" style="margin:4px 0 14px">Tick what you want. It searches your stock list only.</div>
    <div class="card filter-list">${FILTERS.map(([k, n]) => `<label><input type="checkbox" ${picked[k] ? 'checked' : ''} onchange="pickFilter('${k}',this.checked)">${n}</label>`).join('')}</div>
    <div class="card" style="margin-top:14px;overflow-x:auto"><h2>${rows.length} of ${TICK.length} match</h2><table><tr><th>Stock</th><th>Price</th><th>Decision</th><th>Clues</th><th>Company</th><th>Price check</th><th>IV 90 days</th></tr>
    ${rows.map(t => { const S = DATA[t], V = verdicts(t); return `<tr onclick="go('${t}')" style="cursor:pointer"><td><b>${t}</b></td><td>${f2(S.c[lastIdx(S)])}</td><td>${decision(t).word}</td><td>${clueCount(S)}/5</td><td>${V.co ? V.co[0] : 'ETF'}</td><td>${V.price ? V.price[0] : '—'}</td><td>${num(stockIV(t).iv)}</td></tr>`; }).join('')}</table></div>`;
}

// ---------- trade journal ----------
const KIND = {shares:'Shares', call:'Long call', longput:'Long put', put:'Sold put'};
const journalKey = () => window.CFG?.url ? 'guest-journal' : 'sd4:journal';
function readJournal(){
  try {
    const rows = window.__journal !== undefined ? window.__journal :
      JSON.parse(localStorage.getItem(journalKey()) ?? '[]');
    if (Array.isArray(rows) && rows.every(x=>x && typeof x === 'object' && !Array.isArray(x))) return rows;
  } catch { /* Keep unreadable entries intact. */ }
  return null;
}
const trades = () => readJournal() ?? [];
async function saveTrades(all){
  if (window.__journalBusy) return;
  if (readJournal() === null) return alert('Journal unavailable. No changes saved.');
  window.__journalBusy = true;
  try {
    if (window.__journal !== undefined){
      if (window.__writeJournal) await window.__writeJournal(all);
      window.__journal = all;
    } else localStorage.setItem(journalKey(),JSON.stringify(all));
    if (cur === 'journal') { render(); window.scrollTo(0,0); }
    else if (cur === 'home') render();
  } catch {
    alert('Trade not saved. Check the connection or browser storage and try again.');
  } finally { window.__journalBusy = false; }
}
function journalPage(){
  if (readJournal() === null) return '<h1>Trade journal</h1><p class="bad">Journal unavailable. Your entries have been left unchanged. Check browser storage or reload.</p>';
  const all = trades(), done = all.filter(x=>!openTrade(x) && pnl(x) != null);
  const total = done.reduce((a,x)=>a+pnl(x),0), wins = done.filter(x=>pnl(x)>0).length;
  const inp = (id, label, type = 'number', extra = '') => `<label><span>${label}</span>
    <input class="field" id="j_${id}" type="${type}" ${type === 'number' ? 'step="any" inputmode="decimal" min="0"' : ''} ${extra}></label>`;
  const status = window.__demo ? 'Fictional positions · Changes reset on reload.' : window.__user ?
    'Private to your account.' : 'Guest journal · Anyone using this browser can see these entries. Sign in for a separate private journal.';
  const legacy = !window.__user && window.CFG?.url && localStorage.getItem('sd4:journal') != null ?
    ' A previous journal is still stored on this browser. It is hidden because the original account is unknown.' : '';
  return `<h1>Trade journal</h1><div class="mute" style="margin:4px 0 14px">${status}${legacy}</div>
    ${portfolioPanel()}${reviewSummary(all)}
    <form class="card journal-form" onsubmit="addTrade(event)">
      ${inp('t','Stock','text','required maxlength="10" autocapitalize="characters"')}
      <label>Trade type<select class="field" id="j_k" onchange="tradeFields()">
        ${Object.entries(KIND).map(([k,n])=>`<option value="${k}">${n}</option>`).join('')}</select></label>
      ${inp('d','Trade date','date',`required max="${TODAY}" value="${TODAY}"`)}
      ${inp('q','Shares','number','required')}${inp('e','Entry price','number','required')}
      ${inp('s','Stop')}${inp('g','Target')}
      <div class="option-fields" hidden>
        <small>Standard contracts only · Enter all premiums per share. The latest premium and its date go together.</small>
        ${inp('strike','Strike')}${inp('expiry','Expiration','date')}
        ${inp('mark','Latest premium')}${inp('markDay','Premium date','date',`max="${TODAY}"`)}
      </div>
      ${inp('n','Why this trade?', 'text')}
      <details class="study-fold journal-plan"><summary>My plan · optional</summary><div class="checker-fields">
        ${inp('catalyst','Catalyst or event','text')}${inp('reviewDay','Review by','date')}
        ${inp('invalid','What would change my mind?','text')}${inp('exitPlan','Exit or adjustment plan','text')}
      </div></details>
      <button class="primary">Add trade</button>
      <button type="button" onclick="newTrade()" hidden>Cancel edit</button>
    </form>
    <div class="grid3" style="margin-top:14px"><div class="card"><h2>Closed trades</h2><div class="big">${done.length}</div></div><div class="card"><h2>Winners</h2><div class="big">${done.length ? Math.round(wins / done.length * 100) + '%' : '—'}</div></div>
      <div class="card"><h2>Closed P/L</h2><div class="big ${total >= 0 ? 'good' : 'bad'}">${total >= 0 ? '+' : '−'}$${f2(Math.abs(total))}</div></div></div>
    <div class="card journal-log" style="margin-top:14px"><table><tr><th>Date</th><th>Stock</th><th>Type</th><th>Qty</th><th>Entry</th><th>Stop</th><th>Target</th><th>Exit</th><th>Result</th><th></th></tr>
    ${all.map((x, i) => { const p = pnl(x), detail=[x.note,x.catalyst,x.reviewDay?'Review by '+x.reviewDay:'',x.invalid,x.exitPlan].filter(Boolean).join(' · '); return `<tr class="trade-record"><td>${esc(x.d)}</td><td><b>${esc(x.t)}</b></td><td>${esc(KIND[x.kind] || '')}</td><td>${+x.qty}</td><td>${+x.entry}</td><td>${x.stop === '' ? '—' : +x.stop}</td><td>${x.target === '' ? '—' : +x.target}</td>
      <td>${openTrade(x) ? `<button onclick="closeTrade(${i})">Close</button>` : +x.exit}</td><td class="${p > 0 ? 'good' : p < 0 ? 'bad' : ''}">${p == null ? (openTrade(x) ? 'open' : 'unknown') : (p >= 0 ? '+' : '−') + '$' + f2(Math.abs(p))}</td><td><button onclick="delTrade(${i})" title="Delete" aria-label="Delete trade">×</button></td></tr>${detail ? `<tr class="trade-note"><td></td><td colspan="9" style="text-align:left" class="mute">${esc(detail)}</td></tr>` : ''}`; }).join('') || '<tr><td colspan="10" class="mute">No trades yet.</td></tr>'}</table></div>`;
}
function tradeFields(){
  const option = $('#j_k').value !== 'shares';
  $('.option-fields').hidden = !option;
  for (const el of document.querySelectorAll('.option-fields input')) el.disabled = !option;
  for (const [key,title] of Object.entries(option ?
    {q:'Contracts',e:'Entry premium',s:'Stop premium',g:'Target premium'} :
    {q:'Shares',e:'Entry price',s:'Stop',g:'Target'})){
    $('#j_'+key).previousElementSibling.textContent = title;
  }
  $('#j_q').step = option ? '1' : 'any';
}
function focusTrade(){
  const form = $('.journal-form');
  form.scrollIntoView({block:'start'});
  $('#j_t').focus({preventScroll:true});
}
function newTrade(){
  const form = $('.journal-form');
  form.reset();
  delete form.dataset.edit;
  form.querySelector('.primary').textContent = 'Add trade';
  form.querySelector('[type=button]').hidden = true;
  tradeFields();
  focusTrade();
}
function editTrade(i){
  const x = trades()[i], form = $('.journal-form');
  if (!x || !openTrade(x)) return;
  form.dataset.edit = i;
  for (const [k,v] of Object.entries({t:x.t,k:x.kind,d:x.d,q:x.qty,e:x.entry,s:x.stop,g:x.target,
    n:x.note,catalyst:x.catalyst,reviewDay:x.reviewDay,invalid:x.invalid,exitPlan:x.exitPlan,strike:x.strike,expiry:x.expiry,mark:x.mark,markDay:x.markDay})) $('#j_'+k).value = v ?? '';
  form.querySelector('.primary').textContent = 'Save changes';
  form.querySelector('[type=button]').hidden = false;
  tradeFields();
  focusTrade();
}
function addTrade(e){
  e.preventDefault();
  const form = e.currentTarget, v = id => $('#j_'+id).value.trim();
  const x = {t:v('t').toUpperCase(),kind:v('k'),d:v('d'),qty:+v('q'),entry:+v('e'),
    stop:v('s'),target:v('g'),note:v('n'),catalyst:v('catalyst'),reviewDay:v('reviewDay'),invalid:v('invalid'),exitPlan:v('exitPlan'),exit:''};
  if (x.reviewDay && (x.reviewDay<x.d || (x.kind!=='shares' && v('expiry') && x.reviewDay>v('expiry'))))
    return alert('Pick a review date between entry and expiration.');
  if (!x.t || !units(x) || !(x.entry > 0)) return alert('Enter a symbol, positive quantity and positive entry price.');
  if (x.kind !== 'shares'){
    Object.assign(x,{strike:v('strike'),expiry:v('expiry'),mark:v('mark'),markDay:v('markDay')});
    if (x.strike && !(+x.strike > 0)) return alert('Use a positive strike or leave it blank.');
    if (x.expiry && x.expiry < x.d) return alert('Expiration cannot precede the trade.');
    if (!!x.mark !== !!x.markDay || (x.markDay && x.markDay < x.d))
      return alert('Enter both the premium and its date on or after the trade, or leave both blank.');
  }
  const all = [...trades()];
  if (form.dataset.edit === undefined) all.unshift(x);
  else all[+form.dataset.edit] = x;
  saveTrades(all);
}
function closeTrade(i){
  const x = prompt('Exit price per share (0 if it expired worthless):');
  if (tradeNumber(x) == null || +x < 0) return;
  const all = [...trades()];
  all[i] = {...all[i],exit:+x,closedOn:TODAY};
  saveTrades(all);
}
function delTrade(i){
  if (!confirm('Delete this trade?')) return;
  const all = [...trades()];
  all.splice(i,1);
  saveTrades(all);
}

// ---------- learn: candles and patterns ----------
function learnMore(){
  const c = (x, o, cl, h, l) => cd(x, o, cl, h, l);
  const card = (title, text, svg) => `<div class="card">${svg}<h2>${title}</h2><div class="mute">${text}</div></div>`;
  const CANDLES = [
    ['▲ Hammer', 'After a fall. Long lower wick: sellers pushed down, buyers took it back.', pic(c(60,20,35,15,40) + c(95,35,52,30,57) + c(130,58,50,48,98))],
    ['▲ Bullish engulfing', 'A green body covers the whole red body before it.', pic(c(90,40,62,35,68) + c(130,68,30,24,74))],
    ['▲ Piercing line', 'Green opens low and closes above the middle of the red candle.', pic(c(90,25,75,20,80) + c(130,85,40,34,90))],
    ['▲ Morning star', 'Big red, small pause, big green.', pic(c(75,20,70,15,75) + c(120,82,77,72,90) + c(165,72,28,22,78))],
    ['▲ Bullish harami', 'A small green body inside a big red one: selling slows.', pic(c(90,20,85,15,90) + c(130,68,48,42,74))],
    ['▲ Tweezer bottom', 'Two candles stop at the same low.', pic(c(90,30,70,25,92) + c(130,68,45,40,92))],
    ['▲ Inverted hammer', 'After a fall. Long upper wick: buyers tried. Wait for the next candle.', pic(c(60,20,45,15,50) + c(95,45,65,40,70) + c(130,82,74,35,86))],
    ['▼ Shooting star', 'After a rise. Long upper wick: buyers were pushed back.', pic(c(60,90,72,68,95) + c(95,72,50,45,76) + c(130,45,52,8,56))],
    ['▼ Hanging man', 'Looks like a hammer, but after a rise: a warning.', pic(c(60,90,72,68,95) + c(95,72,45,40,76) + c(130,35,28,26,78))],
    ['▼ Bearish engulfing', 'A red body covers the whole green body before it.', pic(c(90,65,42,36,70) + c(130,34,75,28,82))],
    ['▼ Dark cloud', 'Red opens high and closes below the middle of the green candle.', pic(c(90,80,30,25,85) + c(130,22,62,16,68))],
    ['▼ Evening star', 'Big green, small pause, big red.', pic(c(75,85,35,28,90) + c(120,28,22,15,35) + c(165,32,78,26,84))],
    ['◆ Doji', 'Open and close almost the same: nobody won. Wait.', pic(c(120,55,56,18,92))],
    ['Tails with big volume (BT / TT)', 'A very long wick, close at the other end, volume 1.5× normal.', pic(c(90,32,24,18,95) + c(150,78,86,15,92) + tx(90,108,'BT') + tx(150,108,'TT'))]];
  const P = (pts, level) => pic((level ? lv(level, 'var(--blue)', 'break') : '') + ln(pts));
  const PATS = [
    ['Double bottom (bullish)', 'Two lows at the same place. Buy signal only after a close above the middle high.', P('10,15 60,90 115,40 170,90 225,12', 40)],
    ['Double top (bearish)', 'Two highs at the same place. Weak only after a close under the middle low.', P('10,100 60,20 115,70 170,20 225,100', 70)],
    ['Inverse head and shoulders (bullish)', 'Three lows, the middle one lowest.', P('10,15 45,70 70,42 115,98 160,42 185,70 228,10', 42)],
    ['Head and shoulders (bearish)', 'Three highs, the middle one highest.', P('10,100 45,45 70,72 115,12 160,72 185,45 228,102', 72)],
    ['Cup and handle (bullish)', 'A round dip, then a small dip, then a close above the rim.', P('10,30 40,70 80,92 125,88 160,55 180,30 195,48 207,46 228,12', 30)],
    ['Bull flag (bullish)', 'A fast rise, a small drift down, then the next leg.', P('10,102 80,28 105,45 120,36 145,54 160,46 228,8', 28)],
    ['Falling wedge (leans bullish)', 'Both lines fall and get closer. Wait for a close above the upper one.', pic(ln('10,20 60,75 95,45 130,85 155,66 175,88 228,30') + ln('10,20 190,82', 'var(--blue)', 'stroke-dasharray="4 3"') + ln('60,75 200,93', 'var(--blue)', 'stroke-dasharray="4 3"'))],
    ['Rising wedge (leans bearish)', 'Both lines rise and get closer. Weak after a close under the lower one.', pic(ln('10,90 60,35 95,65 130,25 155,44 175,22 228,85') + ln('10,90 190,30', 'var(--blue)', 'stroke-dasharray="4 3"') + ln('60,35 200,17', 'var(--blue)', 'stroke-dasharray="4 3"'))],
    ['Gap and Fibonacci', 'A price gap often acts as a floor. Fibonacci marks how deep a pullback went (38%, 50%, 62%).', pic(c(40,90,75,70,95) + c(70,45,30,25,50) + '<rect x="40" y="50" width="190" height="20" fill="var(--blue)" opacity=".18"/>' + tx(150,64,'gap'))]];
  const sec = (id, title, list) => `<h2 class="sec" id="learn${id}">${title}</h2><div class="pics">${list.map(x => card(...x)).join('')}</div>`;
  return sec('c', 'Candle types', CANDLES) + sec('p', 'Chart patterns', PATS) + `<div class="note">Patterns are read by a computer from daily swings, so check the chart yourself. None was tested with money.</div>`;
}

// Optional planning and review fields travel with the trade in the existing journal.
function reviewSummary(all){
  const closed=all.map((x,i)=>({x,i})).filter(r=>!openTrade(r.x));
  if(!closed.length)return '';
  const rated=closed.filter(r=>r.x.rule);
  const week=closed.filter(r=>r.x.closedOn && days(r.x.closedOn,TODAY)>=0 && days(r.x.closedOn,TODAY)<7);
  const followed=rated.filter(r=>r.x.rule==='yes').length;
  return `<details class="card fold" id="review-trades"><summary>Trade review <small>${week.length} closed in 7 days</small></summary>
    <p class="mute">All time · Followed the plan on ${followed} of ${rated.length} reviewed trades. Older entries without a close date are excluded from the weekly count.</p>
    ${closed.map(({x,i})=>`<details class="study-fold"><summary>${esc(x.t)} · ${esc(KIND[x.kind]||'Trade')} · ${esc(x.closedOn||x.d)} · ${gain(pnl(x))}</summary>
      <p>${esc([x.note,x.catalyst,x.invalid].filter(Boolean).join(' · '))}</p>
      <form onsubmit="saveReview(event,${i})"><div class="checker-fields">
        <label>Followed plan?<select name="rule" class="field"><option value="">Unrated</option><option value="yes" ${x.rule==='yes'?'selected':''}>Yes</option><option value="no" ${x.rule==='no'?'selected':''}>No</option></select></label>
        <label>Mood at exit<input name="mood" class="field" maxlength="60" value="${esc(x.mood||'')}"></label>
        <label>Next time<input name="lesson" class="field" maxlength="300" value="${esc(x.lesson||'')}"></label>
      </div><button class="primary">Save review</button></form></details>`).join('')}
  </details>`;
}
function saveReview(event,i){
  event.preventDefault();
  const rows=[...trades()], x=rows[i];
  if(!x || openTrade(x))return;
  const data=new FormData(event.currentTarget);
  rows[i]={...x,rule:data.get('rule'),mood:data.get('mood'),lesson:data.get('lesson')};
  saveTrades(rows);
}
