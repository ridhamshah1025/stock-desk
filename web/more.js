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
    (S.bo.vol == null ? 'volume ?' : (S.bo.volOk ? 'strong volume ' : 'volume ') + S.bo.vol + '×' + (S.bo.volOk ? '' : ' (strong is 1.5×)')) + ' · ' + (S.bo.strong ? 'strong close' : 'weak close') + ' · ' + (S.bo.retest != null ? 'retest held' : 'no retest yet')]);
  return rows;
}
function evidenceCard(S){
  const last = (S.candles || []).slice(-4).reverse();
  const tails = S.tails.filter(q => q.i >= S.c.length - 10).map(q => ({i:q.i, k: q.k === 'BT' ? 'Bottoming tail (big volume)' : 'Topping tail (big volume)', d: q.k === 'BT' ? 1 : -1}));
  const all = [...last, ...tails].sort((a, b) => b.i - a.i).slice(0, 5);
  const col = d => d > 0 ? 'good' : d < 0 ? 'bad' : 'mid';
  return `<div class="grid2" style="margin-bottom:14px">
    <div class="card"><h2>Recent candles</h2>${all.map(p => `<div class="q"><span class="mute">${S.d[p.i].slice(5)}</span><span class="v ${col(p.d)}">${p.d > 0 ? '▲ ' : p.d < 0 ? '▼ ' : ''}${p.k}</span></div>`).join('') || '<div class="mute">no named candle lately</div>'}
      <div class="note"><button class="link" onclick="go('learn:candles')">What each candle looks like</button></div></div>
    <div class="card"><h2>Chart patterns</h2>${(S.patterns || []).map(p => `<div class="q"><span><b class="${p.bias === 'bull' ? 'good' : 'bad'}">${p.name}</b><br><span class="mute" style="font-size:12px">${p.note}</span></span><span class="v">${p.status}</span></div>`).join('') || '<div class="mute">none right now</div>'}
      <div class="note"><button class="link" onclick="go('learn:shapes')">What each pattern looks like</button></div></div></div>`;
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
function weekBreak(S, W){
  const b = S.weekly?.brk, at = d => W.findIndex(w => w.d >= d);
  return b && at(b.d) >= 0 ? {...b, i:at(b.d), conf:b.conf ? at(b.conf) : null} : null;
}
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
    zones, flat:weekBreak(S, W), divs:[], tails:[], fall:null, rise:null, patterns:[], candles:[], gaps:[], fib:null};
}
// The flat level and small "Broke out" and "Confirmed" marks, for the line and for the flat resistance.
function breakMarks(S, X, Y, i0, N, W, padR, lo, hi){
  const line = S.fall && !S.fall.stale && S.fall.brk != null ? {i:S.fall.brk, conf:S.bo?.conf, kind:'line'} : null, used = [];
  let g = '';
  const mark = (i, word) => { if (i == null || i < i0 || i >= N) return;
    const x = Math.min(Math.max(X(i), 30), W - padR - 30), near = used.filter(q => Math.abs(q[0] - x) < 62);
    if (near.some(q => q[1] === word)) return;
    let top = Y(S.h[i]);                                   // above every candle the word would cover
    for (let j = i0; j < N; j++) if (Math.abs(X(j) - x) < 34) top = Math.min(top, Y(S.h[j]));
    let y = Math.max(12, Math.min(top - 8, ...near.map(q => q[2] - 13)));
    if (near.some(q => Math.abs(q[2] - y) < 12)) y = Math.max(...near.map(q => q[2])) + 13;
    used.push([x, word, y]);
    g += `<line x1="${X(i)}" x2="${X(i)}" y1="${y + 3}" y2="${Y(S.h[i]) - 1}" stroke="var(--blue)" stroke-width="1" opacity=".6"/><text class="brk-mark halo" text-anchor="middle" x="${x}" y="${y}" style="fill:var(--blue);font-weight:650">${word}</text>`; };
  const F = S.flat;
  if (F && F.stage !== 'failed' && F.level > lo && F.level < hi) g += `<line x1="${Math.max(0, X(Math.max(i0, F.i - 15)))}" x2="${W - padR}" y1="${Y(F.level)}" y2="${Y(F.level)}" stroke="var(--blue)" stroke-width="1.6" stroke-dasharray="7 4"/>`;
  for (const b of [line, F && F.stage !== 'failed' ? F : null]) if (b){ mark(b.i, 'Broke out'); mark(b.conf, 'Confirmed'); }
  return g;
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
// Index members for the stocks on our list, checked on December 21, 2026. Update this list when a stock joins or leaves.
const INDEXES = {
  sp: ['S&P 500', 'AAPL AMD AMZN GOOGL META MSFT MU NVDA TSLA ORCL AVGO NFLX KO JPM BAC XOM COST WMT DIS BA UBER PLTR COIN'],
  ndx: ['Nasdaq-100', 'AAPL AMD AMZN GOOGL META MSFT MU NVDA TSLA AVGO NFLX COST WMT PLTR'],
  dow: ['Dow 30', 'AAPL AMZN GOOGL MSFT NVDA KO JPM WMT DIS BA']};
const SIZES = {huge:['Over $200 billion', 2e11, Infinity], large:['$10 to $200 billion', 1e10, 2e11], mid:['$2 to $10 billion', 2e9, 1e10], small:['Under $2 billion', 0, 2e9]};
const RSI_READS = {over:['Over 70 (ran up a lot)', S => S.rsi.at(-1) > 70], under:['Under 30 (fell a lot)', S => S.rsi.at(-1) < 30],
  bull:['Bullish divergence, last 20 days', S => rsiSignals(S).some(q => q.bull && lastIdx(S) - q.b - 5 <= 20)],
  bear:['Bearish divergence, last 20 days', S => rsiSignals(S).some(q => !q.bull && lastIdx(S) - q.b - 5 <= 20)]};
const over821 = S => { const n = lastIdx(S); return S.e8[n] != null && S.e21[n] != null && S.c[n] > S.e8[n] && S.c[n] > S.e21[n]; };
const names = o => Object.entries(o).map(([k, v]) => [k, v[0]]);
// Lists to choose from: [key, name, choices, rule]. The first one shows at once, the others are under "More filters".
const CHOICES = [
  ['stage', 'Chart stage', () => ['confirmed','breakout','setting_up','below','failed'].map(k => [k, STATUS[k]]), (t, v) => stageOf(DATA[t]) === v],
  ['rsi', 'RSI', () => names(RSI_READS), (t, v) => RSI_READS[v][1](DATA[t])],
  ['size', 'Company size', () => names(SIZES), (t, v) => { const m = DATA[t].co?.mcap; return m != null && m >= SIZES[v][1] && m < SIZES[v][2]; }],
  ['sector', 'Sector', () => [...new Set(TICK.map(t => DATA[t].sector).filter(Boolean))].sort().map(s => [s, SECTOR_NAME[SECTOR_FUND[s]] || s]), (t, v) => DATA[t].sector === v],
  ['index', 'Index', () => [...names(INDEXES), ['etf', 'ETF (a fund)']], (t, v) => v === 'etf' ? !!DATA[t].etf : INDEXES[v][1].split(' ').includes(t)]];
const FILTERS = [
  ['star', 'Only my stars', t => starred(t)],
  ['volume', 'Strong volume breakout', t => !!liveBreak(DATA[t])?.volOk],
  ['ema', 'Above its 8 and 21 day average', t => over821(DATA[t])],
  ['strong', 'Strong company', t => verdicts(t).co?.[0] === 'Strong'],
  ['price', 'Fair price or lower', t => !!verdicts(t).price && verdicts(t).price[1] !== 'bad'],
  ['iv', '90-day IV under 50%', t => (stockIV(t).iv ?? Infinity) < 50],
  ['sup', 'Near support', t => (DATA[t].clues || [])[0]?.ok],
  ['clue', '3 or more clues', t => clueCount(DATA[t]) >= 3],
  ['knife', 'Not falling hard', t => !DATA[t].knife && !DATA[t].supBreak],
  ['pat', 'Bullish chart pattern', t => (DATA[t].patterns || []).some(p => p.bias === 'bull')]];
const MAIN_FILTERS = 3;
let picked = {};
// Breakouts that failed in the last 15 trading days, the newest one per stock (rules.failed_breaks in the job).
function failedCard(){
  const rows = TICK.filter(t => DATA[t].brkLog?.length).map(t => ({t, ...DATA[t].brkLog[0]})).sort((a, b) => b.end.localeCompare(a.end) || a.t.localeCompare(b.t));
  const again = r => { const b = liveBreak(DATA[r.t]); return b && DATA[r.t].d[b.i] >= r.end ? ' It broke out again since.' : ''; };
  return `<div class="card" id="failed-list" tabindex="-1"><h2>Breakouts that failed</h2><p class="mute">Last 15 trading days. Tap one to see its chart.</p>
    ${!TICK.some(t => DATA[t].brkLog) ? '<p class="mute">Comes with the next evening update.</p>' : rows.map(r => `<button class="row-link" onclick="go('${r.t}')"><span><b>${esc(r.t)}</b> ${esc(r.why)}
      <small>Broke over ${r.kind === 'line' ? 'its falling line' : 'resistance $' + f2(r.level)} on ${niceDay(r.d)}, failed on ${niceDay(r.end)}.${again(r)}</small></span><span class="when">→</span></button>`).join('') || '<p class="mute">None failed.</p>'}</div>`;
}
// ---------- sectors ----------
const SECTOR_FUND = {'Technology':'XLK', 'Communication Services':'XLC', 'Consumer Cyclical':'XLY', 'Consumer Defensive':'XLP', 'Healthcare':'XLV', 'Financial Services':'XLF',
  'Industrials':'XLI', 'Energy':'XLE', 'Utilities':'XLU', 'Real Estate':'XLRE', 'Basic Materials':'XLB'};   // match fetch.SECTOR in the job
const SECTOR_NAME = {XLK:'Tech', XLF:'Banks and finance', XLV:'Health', XLE:'Energy', XLY:'Things people want', XLP:'Things people need', XLU:'Power and water', XLRE:'Real estate', XLI:'Industry', XLB:'Materials', XLC:'Media and phone'};
function sectorsPage(){
  const s = DATA.SPY.sectors, top = s ? Math.max(...s.rows.map(r => Math.abs(r.vs)), .1) : 1;
  const mine = k => TICK.filter(t => SECTOR_FUND[DATA[t].sector] === k).sort((a, b) => STAGE_ORDER.indexOf(stageOf(DATA[b])) - STAGE_ORDER.indexOf(stageOf(DATA[a])));
  return `<div class="col"><h1>Sectors</h1><p class="mute">Which groups of stocks are strong now. We compare 11 sector funds with SPY over 5 trading days.</p>
    ${!s ? '<div class="card"><p>Comes with the next evening update, after 4:35 PM ET.</p></div>' : `<p class="mute small">Close of ${niceDay(s.asof)} · SPY ${arrow(s.spy)} in 5 days</p>
    ${s.rows.map((r, i) => { const list = mine(r.k); return `<div class="card sector"><div class="sector-head"><span><b>${i + 1}. ${SECTOR_NAME[r.k] || esc(r.name)}</b><small>${r.k} · ${arrow(r.p5)} in 5 days · ${arrow(r.p20)} in 20 days</small></span><span class="when"><b class="${tone(r.vs)}">${pct(r.vs)}</b><small>vs SPY</small></span></div>
      <div class="sector-bar"><i class="${r.vs < 0 ? 'down' : ''}" style="width:${(Math.abs(r.vs) / top * 50).toFixed(1)}%"></i></div>
      ${list.length ? `<div class="sector-stocks">${list.map(t => `<button onclick="go('${t}')"><b>${esc(t)}</b> <small class="mute">${STATUS[stageOf(DATA[t])]}</small></button>`).join('')}</div>` : '<p class="mute small">You have no stock in this group.</p>'}</div>`; }).join('')}`}
    <p class="mute small">A strong group helps a breakout. It does not promise anything.</p></div>`;
}
function pickFilter(k, v){
  picked[k] = v;
  render();
  document.getElementById('filter-'+k).focus({preventScroll:true});
}
function clearFilters(){ picked = {}; render(); }
const matches = t => FILTERS.every(([k, , f]) => !picked[k] || f(t)) && CHOICES.every(([k, , , f]) => !picked[k] || f(t, picked[k]));
function findPage(){
  const rows = TICK.filter(matches), view = store.get('findView', 'cards'), on = Object.values(picked).filter(Boolean).length;
  const list = ([k, name, options]) => `<label class="pick">${name}<select class="field" id="filter-${k}" onchange="pickFilter('${k}',this.value)"><option value="">Any</option>${options().map(([v, n]) => `<option value="${esc(v)}" ${picked[k] === v ? 'selected' : ''}>${esc(n)}</option>`).join('')}</select></label>`;
  const box = ([k, n]) => `<label><input id="filter-${k}" type="checkbox" ${picked[k] ? 'checked' : ''} onchange="pickFilter('${k}',this.checked)">${n}</label>`;
  const hidden = [...CHOICES.slice(1), ...FILTERS.slice(MAIN_FILTERS)].filter(([k]) => picked[k]).length;
  return `<div class="col"><h1>Stock finder</h1><p class="mute">Choose filters for your list. Prices are from the saved close.</p>
    <div class="card"><div class="filter-list">${list(CHOICES[0])}${FILTERS.slice(0, MAIN_FILTERS).map(box).join('')}</div>
      <details id="more-filters"><summary>More filters${hidden ? ` <b>(${hidden} on)</b>` : ''}</summary><div class="filter-list">${CHOICES.slice(1).map(list).join('')}${FILTERS.slice(MAIN_FILTERS).map(box).join('')}</div>
        <p class="mute small">Index lists were checked on December 21, 2026, for the stocks we had then. A newer stock is not in them yet.</p></details></div>
    <div class="find-head"><b>${rows.length} of ${TICK.length} match</b><span>${on ? '<button class="link" onclick="clearFilters()">Clear filters</button>' : ''}
      <span class="sc-chips" role="group" aria-label="Show as">${[['cards', 'Cards'], ['table', 'Table']].map(([k, n]) => `<button class="${view === k ? 'on' : ''}" aria-pressed="${view === k}" onclick="store.set('findView','${k}');render()">${n}</button>`).join('')}</span></span></div>
    ${!rows.length ? '<p class="mute">No stock matches. Turn one filter off.</p>' : view === 'cards' ? `<div class="list">${rows.map(t => stockLine(t)).join('')}</div>` :
    `<div class="card" style="overflow-x:auto"><table data-sort="find" aria-label="Stocks that match"><tr><th>Stock</th><th>Price</th><th>Stage</th><th>RSI</th><th>Decision</th><th>Clues</th><th>Company</th><th>Price check</th><th>90d IV %</th></tr>
    ${rows.map(t => { const S = DATA[t], V = verdicts(t); return stockRow(t, starButton(t) + newBadge(t)) + `<td>${f2(S.c[lastIdx(S)])}</td><td data-v="${STAGE_ORDER.indexOf(stageOf(S))}">${STATUS[stageOf(S)]}</td><td>${num(S.rsi.at(-1), 0)}</td><td>${decision(t).word}</td><td>${clueCount(S)}/5</td><td>${V.co ? V.co[0] : 'ETF'}</td><td>${V.price ? V.price[0] : '—'}</td><td>${num(stockIV(t).iv)}</td></tr>`; }).join('')}</table></div>`}${failedCard()}</div>`;
}

// ---------- trade journal ----------
const KIND = {shares:'Shares', call:'Long call', longput:'Long put', put:'Sold put', cc:'Sold call', multi:'Spread / multi-leg'};
const STRATS = ['Bull put spread','Bear call spread','Bull call spread','Bear put spread','Iron condor','Iron butterfly','Collar','Calendar','Calendar spread','Diagonal spread','Call butterfly','Long straddle','Long strangle','Other'];
const MISTAKES = ['No written plan','Too big for my risk','Chased a move','Moved or ignored my stop','Held past my exit or time stop',
  'Earnings inside the trade by surprise','Paid too much (IV high)','Hard-to-trade option (wide spread)','Revenge or boredom trade','Against the trend'];
const MOODS = ['Calm','Confident','Excited','Anxious','Bored','Angry','Fear of missing out'];
const newId = () => Date.now().toString(36) + Math.random().toString(36).slice(2,6);
const opts = (list, cur='') => list.map(v=>`<option ${v===cur?'selected':''}>${esc(v)}</option>`).join('');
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
  return `<div class="mute" style="margin:4px 0 14px">${status}${legacy}</div>
    ${portfolioPanel()}${tiltPanel()}${processCard(all)}${chainPanel(all)}${reviewSummary(all)}
    <p class="mute">Record actual fills here. For a new plan, start in <button type="button" class="link" onclick="go('setups')">Options setups</button>.</p>
    <form class="card journal-form" onsubmit="addTrade(event)">
      ${inp('t','Stock','text','required maxlength="10" autocapitalize="characters"')}
      <label>Trade type<select class="field" id="j_k" onchange="tradeFields()">
        ${Object.entries(KIND).map(([k,n])=>`<option value="${k}">${n}</option>`).join('')}</select></label>
      ${inp('d','Trade date','date',`required max="${TODAY}" value="${TODAY}"`)}
      ${inp('q','Shares','number','required')}${inp('e','Entry price','number','required')}
      ${inp('s','Stop')}${inp('g','Target')}
      <div class="option-fields" hidden>
        <small>Standard contracts only · Enter all premiums per share. The latest premium and its date go together.</small>
        <span class="single-fields">${inp('strike','Strike')}${inp('expiry','Expiration','date')}</span>
        <div class="multi-fields" hidden>
          <label>Strategy<select class="field" id="j_strategy">${opts(STRATS)}</select></label>
          <label>Net price is<select class="field" id="j_net"><option value="credit">a credit (I collected)</option><option value="debit">a debit (I paid)</option></select></label>
          <div class="legs"><small>Legs · leave unused rows blank</small>${[0,1,2,3].map(i=>`<div class="leg-row">
            <select class="field" id="j_ls${i}" aria-label="Leg ${i+1} buy or sell"><option value="">—</option><option value="-1">Sell</option><option value="1">Buy</option></select>
            <select class="field" id="j_lt${i}" aria-label="Leg ${i+1} type"><option value="P">Put</option><option value="C">Call</option></select>
            <input class="field" id="j_lk${i}" type="number" step="any" min="0" placeholder="Strike" aria-label="Leg ${i+1} strike">
            <input class="field" id="j_le${i}" type="date" aria-label="Leg ${i+1} expiration"></div>`).join('')}</div>
        </div>
        ${inp('mark','Latest premium')}${inp('markDay','Premium date','date',`max="${TODAY}"`)}
      </div>
      ${inp('n','Why this trade?', 'text')}
      <details class="study-fold journal-plan"><summary>My plan · optional</summary><div class="checker-fields">
        ${inp('goal','Stock target $')}${inp('by','Target date','date')}
        ${inp('catalyst','Catalyst or event','text')}${inp('reviewDay','Review by','date')}
        ${inp('invalid','What would change my mind?','text')}${inp('exitPlan','Exit or adjustment plan','text')}
        ${inp('wrongLo','Idea wrong on a close below $')}${inp('wrongHi','Idea wrong on a close above $')}
      </div></details>
      <fieldset class="own-boxes"><legend>Before you save · your own check</legend>
        <label><input type="checkbox" id="j_b1"> I can say my reason in one sentence (above)</label>
        <label><input type="checkbox" id="j_b2"> I'm OK losing the full amount this trade can lose</label>
        <label><input type="checkbox" id="j_b3"> I'm not chasing a move or trading to win back a loss</label>
        <label>Mood right now<select class="field" id="j_moodIn"><option value="">Pick one</option>${opts(MOODS)}</select></label>
      </fieldset>
      <button class="primary">Add trade</button>
      <button type="button" onclick="newTrade()" hidden>Cancel edit</button>
    </form>
    <div class="grid3" style="margin-top:14px"><div class="card"><h2>Closed trades</h2><div class="big">${done.length}</div></div><div class="card"><h2>Winners</h2><div class="big">${done.length ? Math.round(wins / done.length * 100) + '%' : '—'}</div></div>
      <div class="card"><h2>Closed P/L</h2><div class="big ${total >= 0 ? 'good' : 'bad'}">${total >= 0 ? '+' : '−'}$${f2(Math.abs(total))}</div></div></div>
    <div class="card journal-log" style="margin-top:14px"><table><tr><th>Date</th><th>Stock</th><th>Type</th><th>Qty</th><th>Entry</th><th>Stop</th><th>Target</th><th>Exit</th><th>Result</th><th></th></tr>
    ${all.map((x, i) => { const p = pnl(x), detail=[x.note,x.goal?'Target '+dollars(+x.goal)+' by '+(x.by||'—'):'',x.catalyst,x.reviewDay?'Review by '+x.reviewDay:'',x.invalid,x.exitPlan].filter(Boolean).join(' · '); return `<tr class="trade-record"><td>${esc(x.d)}</td><td><b>${esc(x.t)}</b></td><td>${esc(x.strategy || KIND[x.kind] || '')}${x.rollOf ? ' · rolled' : ''}${x.outcome && x.outcome !== 'closed' ? ' · '+esc(x.outcome) : ''}</td><td>${+x.qty}</td><td>${+x.entry}</td><td>${x.stop === '' || x.stop == null ? '—' : +x.stop}</td><td>${x.target === '' || x.target == null ? '—' : +x.target}</td>
      <td>${openTrade(x) ? `<button onclick="closeTrade(${i})">Close</button>` : (x.reverseExit?'Reversed · ':'')+(+x.exit)}</td><td class="${p > 0 ? 'good' : p < 0 ? 'bad' : ''}">${p == null ? (openTrade(x) ? 'open' : 'unknown') : (p >= 0 ? '+' : '−') + '$' + f2(Math.abs(p))}</td><td><button onclick="delTrade(${i})" title="Delete" aria-label="Delete trade">×</button></td></tr>${detail ? `<tr class="trade-note"><td></td><td colspan="9" style="text-align:left" class="mute">${esc(detail)}</td></tr>` : ''}`; }).join('') || '<tr><td colspan="10" class="mute">No trades yet.</td></tr>'}</table></div>`;
}
function tradeFields(){
  const kind = $('#j_k').value, option = kind !== 'shares', multi = kind === 'multi';
  $('.option-fields').hidden = !option;
  $('.multi-fields').hidden = !multi;
  $('.single-fields').hidden = multi;
  for (const el of document.querySelectorAll('.option-fields input, .option-fields select')) el.disabled = !option;
  for (const el of document.querySelectorAll('.single-fields input')) el.disabled = !option || multi;
  for (const el of document.querySelectorAll('.multi-fields input, .multi-fields select')) el.disabled = !multi;
  for (const [key,title] of Object.entries(multi ?
    {q:'Contracts',e:'Net price per share',s:'Stop (net per share)',g:'Target (net per share)'} : option ?
    {q:'Contracts',e:'Entry premium',s:'Stop premium',g:'Target premium'} :
    {q:'Shares',e:'Entry price',s:'Stop',g:'Target'})){
    $('#j_'+key).previousElementSibling.textContent = title;
  }
  $('#j_q').step = option ? '1' : 'any';
}
function focusTrade(){
  if ($('#full-journal')) $('#full-journal').open = true;
  const form = $('.journal-form');
  form.scrollIntoView({block:'start'});
  $('#j_t').focus({preventScroll:true});
}
function newTrade(){
  const form = $('.journal-form');
  form.reset();
  delete form.dataset.event;
  $('.journal-plan summary').textContent='My plan · optional';
  delete form.dataset.edit;
  form.querySelector('.primary').textContent = 'Add trade';
  form.querySelector('[type=button]').hidden = true;
  tradeFields();
  focusTrade();
}
function editTrade(i){
  const x = trades()[i], form = $('.journal-form');
  if (!x || !openTrade(x)) return;
  delete form.dataset.event;
  form.dataset.edit = i;
  for (const [k,v] of Object.entries({t:x.t,k:x.kind,d:x.d,q:x.qty,e:x.entry,s:x.stop,g:x.target,
    n:x.note,goal:x.goal,by:x.by,catalyst:x.catalyst,reviewDay:x.reviewDay,invalid:x.invalid,exitPlan:x.exitPlan,strike:x.strike,expiry:x.expiry,mark:x.mark,markDay:x.markDay,
    wrongLo:x.wrongLo,wrongHi:x.wrongHi,moodIn:x.moodIn,strategy:x.strategy||STRATS[0],net:x.net||'credit'})) $('#j_'+k).value = v ?? '';
  fillLegs(x.legs);
  for (const b of ['b1','b2','b3']) $('#j_'+b).checked = !!x.boxes;
  form.querySelector('.primary').textContent = 'Save changes';
  form.querySelector('[type=button]').hidden = false;
  tradeFields();
  focusTrade();
}
function fillLegs(legs=[]){
  for (let i = 0; i < 4; i++){
    const q = legs[i] || {};
    $('#j_ls'+i).value = q.side ? String(q.side) : '';
    $('#j_lt'+i).value = q.type || 'P';
    $('#j_lk'+i).value = q.strike ?? '';
    $('#j_le'+i).value = q.exp || '';
  }
}
function readLegs(){
  const legs = [];
  for (let i = 0; i < 4; i++){
    const side = +$('#j_ls'+i).value, strike = tradeNumber($('#j_lk'+i).value), exp = $('#j_le'+i).value;
    if (!side && strike == null) continue;
    if (!side || !(strike > 0) || !validDay(exp)) return null;
    legs.push({side, type:$('#j_lt'+i).value, strike, exp});
  }
  return legs;
}
function addTrade(e){
  e.preventDefault();
  const form = e.currentTarget, v = id => $('#j_'+id).value.trim(), editing = form.dataset.edit !== undefined;
  const old = editing ? trades()[+form.dataset.edit] : {};
  const x = {...old, id:old.id || newId(), t:v('t').toUpperCase(),kind:v('k'),d:v('d'),qty:+v('q'),entry:+v('e'),
    stop:v('s'),target:v('g'),note:v('n'),goal:v('goal'),by:v('by'),catalyst:v('catalyst'),reviewDay:v('reviewDay'),invalid:v('invalid'),exitPlan:v('exitPlan'),exit:'',
    wrongLo:v('wrongLo'),wrongHi:v('wrongHi'),moodIn:v('moodIn')};
  const boxes = ['b1','b2','b3'].every(b=>$('#j_'+b).checked);
  if (!editing && (!boxes || !x.note)) return alert('Write your reason in one sentence and tick the 3 boxes first. If you can\'t tick them, skip this trade.');
  if (!editing && pauseReason()) if (!confirm('Paused: '+pauseReason()+'. The rule says review before a new trade. Save anyway?')) return;
  x.boxes = boxes || !!old.boxes;
  if (x.kind === 'multi'){
    const legs = readLegs();
    if (!legs || legs.length<2) return alert('Enter at least two legs, each with a side, strike and expiration.');
    Object.assign(x,{legs, net:v('net'), strategy:v('strategy'), expiry:legs.map(q=>q.exp).sort()[0], strike:''});
  } else {
    delete x.legs; delete x.net;
    if(!editing||x.kind!==old.kind){delete x.strategy;delete x.manageGuide;}
  }
  if (x.kind === 'cc'){
    const sh = trades().find(y=>y.kind==='shares' && openTrade(y) && y.t===x.t);
    if (sh) x.chain = x.chain || sh.chain || sh.id;
  }
  if (x.reviewDay && (x.reviewDay<x.d || (x.kind!=='shares' && (x.expiry||v('expiry')) && x.reviewDay>(x.expiry||v('expiry')))))
    return alert('Pick a review date between entry and expiration.');
  if (!x.t || !units(x) || !(x.entry > 0)) return alert('Enter a symbol, positive quantity and positive entry price.');
  if (x.kind !== 'shares'){
    Object.assign(x, x.kind === 'multi' ? {mark:v('mark'),markDay:v('markDay')} : {strike:v('strike'),expiry:v('expiry'),mark:v('mark'),markDay:v('markDay')});
    if (x.strike && !(+x.strike > 0)) return alert('Use a positive strike or leave it blank.');
    if (x.expiry && x.expiry < x.d) return alert('Expiration cannot precede the trade.');
    if (!!x.mark !== !!x.markDay || (x.markDay && x.markDay < x.d))
      return alert('Enter both the premium and its date on or after the trade, or leave both blank.');
  }
  if (!editing && form.dataset.event) x.event = JSON.parse(form.dataset.event);
  const all = [...trades()];
  if (x.kind === 'cc' && x.chain){
    const j = all.findIndex(y=>y.kind==='shares' && openTrade(y) && y.t===x.t);
    if (j >= 0 && !all[j].chain) all[j] = {...all[j], id:all[j].id || x.chain, chain:x.chain};
  }
  if (!editing) all.unshift(x);
  else all[+form.dataset.edit] = x;
  saveTrades(all);
}
function closeTrade(i){
  const x = trades()[i];
  if (!x || !openTrade(x)) return;
  const opt = x.kind !== 'shares';
  const mixed = x.kind==='multi'&&new Set((x.legs||[]).map(q=>q.exp)).size>1;
  const ways = [['closed','Closed at a price'], ...(opt&&!mixed ? [['expired','Expired worthless'],['rolled','Rolled to a new contract']] : []),
    ...(x.kind === 'put' ? [['assigned','Assigned: I got the shares']] : []), ...(x.kind === 'cc' ? [['called','Called away: shares sold at the strike']] : [])];
  let d = $('#closeDlg');
  if (!d){ d = document.createElement('dialog'); d.id = 'closeDlg'; document.body.append(d); }
  const auto = autoMark(x), guess = tradeNumber(x.mark) != null && (!auto || x.markDay >= auto.on) ? tradeNumber(x.mark) : auto?.mark;
  d.innerHTML = `<form class="close-form" onsubmit="finishClose(event,${i})">
    <h2>Close ${esc(x.t)}</h2>
    ${mixed?'<p>Enter the price only if every part is closed. If one part is still open, close that part first.</p>':''}
    <label class="for-price">${x.kind === 'shares' ? 'You sold at' : creditTrade(x) ? 'You paid to close, per share' : 'You got, per share'}<input class="field" name="exit" type="number" step="any" min="0" inputmode="decimal" value="${guess ?? ''}"></label>
    ${guess != null ? '<small class="for-price">This is the last price the app saw. Change it to your real price.</small>' : ''}
    <div class="for-roll"><small>The new contract (same number of contracts)</small>
      ${x.kind === 'multi' ? (x.legs||[]).map((q,i)=>`<label>New ${q.side>0?'long':'short'} ${q.type==='C'?'call':'put'} strike<input class="field" name="rk${i}" type="number" step="any" min="0" value="${esc(q.strike)}"></label>`).join('') : '<label>New strike<input class="field" name="rk" type="number" step="any" min="0"></label>'}
      <label>New expiration<input class="field" name="re" type="date" min="${TODAY}"></label>
      <label>New ${x.kind === 'multi' ? 'net price' : 'premium'} per share<input class="field" name="rp" type="number" step="any" min="0"></label></div>
    <div class="for-roll"><label>New reason<input class="field" name="reason" maxlength="240"></label>
    <label>New exit plan<input class="field" name="exitPlan" maxlength="240"></label></div>
    <label>Did you follow your plan?<select class="field" name="rule"><option value="">Not sure</option><option value="yes">Yes</option><option value="no">No</option></select></label>
    <details class="study-fold"><summary>It expired, rolled, or I want to add a note</summary>
      <label>What happened?<select class="field" name="how" onchange="this.form.dataset.how=this.value">${ways.map(([k,n])=>`<option value="${k}">${n}</option>`).join('')}</select></label>
      ${x.kind==='multi'?`<label class="for-price">Cash at close<select class="field" name="exitSide"><option value="normal">${creditTrade(x)?'Paid':'Received'}</option><option value="reverse">${creditTrade(x)?'Received':'Paid'}</option></select></label>`:''}
      <label>Mistake (if any)<select class="field" name="mistake"><option value="">None</option>${opts(MISTAKES)}</select></label>
      <label>Mood now<select class="field" name="mood"><option value="">Pick one</option>${opts(MOODS)}</select></label>
      <label>Lesson for next time<input class="field" name="lesson" maxlength="300"></label></details>
    <div><button class="primary">Save</button> <button type="button" onclick="this.closest('dialog').close()">Cancel</button></div>
    <small>A good trade can lose and a bad one can win. Judge if you followed the plan.</small></form>`;
  d.querySelector('form').dataset.how = 'closed';
  d.showModal();
}
function finishClose(e,i){
  e.preventDefault();
  const f = new FormData(e.currentTarget), how = f.get('how'), all = [...trades()], x = {...all[i]};
  if (!openTrade(x)) return;
  const price = ['closed','rolled'].includes(how) ? tradeNumber(f.get('exit')) : 0;
  if (price == null || price < 0) return alert('Enter the exit price per share (0 or more).');
  x.id = x.id || newId();
  Object.assign(x,{exit:price,reverseExit:x.kind==='multi'&&f.get('exitSide')==='reverse', closedOn:TODAY, outcome:how, rule:f.get('rule'), mistake:f.get('mistake'), mood:f.get('mood'), lesson:(f.get('lesson')||'').trim()});
  if (['assigned','called','rolled'].includes(how)) x.chain = x.chain || x.id;
  const add = [];
  if (how === 'assigned' && !(+x.strike>0))return alert('Enter the put strike first.');
  if (how === 'assigned')
    add.push({id:newId(), t:x.t, kind:'shares', d:TODAY, qty:100 * +x.qty, entry:+x.strike, stop:'', target:'', exit:'', chain:x.chain,
      boxes:true, note:'Assigned from the sold $'+x.strike+' put (wheel)'});
  if (how === 'called'){
    let remaining=+x.qty*100;
    if(!(+x.strike>0))return alert('Enter the call strike before recording assignment.');
    const lots=all.map((lot,j)=>({lot,j})).filter(({lot})=>lot.kind==='shares'&&openTrade(lot)&&lot.t===x.t)
      .sort((a,b)=>Number(b.lot.chain===x.chain)-Number(a.lot.chain===x.chain));
    for(const {lot,j} of lots){
      if(!remaining)break;
      const taken=Math.min(remaining,+lot.qty);
      if(!(taken>0))continue;
      if(taken<+lot.qty)add.push({...lot,id:newId(),qty:+lot.qty-taken});
      all[j]={...lot,qty:taken,exit:+x.strike,closedOn:TODAY,outcome:'called away',chain:lot.chain||x.chain};
      remaining-=taken;
    }
    if(remaining)return alert('Not enough recorded shares to cover the assignment. Check your lots.');
  }
  if (how === 'rolled'){
    const k = x.kind === 'multi' ? null : tradeNumber(f.get('rk')), exp = f.get('re'), p = tradeNumber(f.get('rp'));
    if ((x.kind !== 'multi' && !(k > 0)) || !validDay(exp) || exp < TODAY || !(p > 0)) return alert('Enter the new strike, expiration and price.');
    if(exp<=TODAY||!f.get('reason')?.trim()||!f.get('exitPlan')?.trim())return alert('Add a future expiry, a fresh reason and exits for the replacement.');
    const next = {...x, note:f.get('reason').trim(),exitPlan:f.get('exitPlan').trim(),target:'',stop:'',wrongLo:'',wrongHi:'',goal:'',by:'',
      invalid:'',reviewDay:'',catalyst:'',checkedSetup:undefined,event:undefined,boxes:false,moodIn:'',id:newId(), d:TODAY, entry:p, exit:'', reverseExit:false,mark:'', markDay:'', rollOf:x.id, closedOn:undefined, outcome:undefined,
      rule:undefined, mistake:undefined, mood:undefined, lesson:undefined, expiry:exp};
    if(x.kind==='multi'){
      next.legs=x.legs.map((q,i)=>({...q,exp,strike:tradeNumber(f.get('rk'+i))}));
      if(next.legs.some(q=>!(q.strike>0)))return alert('Check each replacement strike.');
    }else next.strike=k;
    const replacement=maxLossOf(next);
    if((replacement==null||replacement>riskRoom(next.t,all.map((r,k)=>k===i?x:r)).room+1e-7)&&
       !confirm('Replacement risk is unverified or over your available risk. Record this completed roll anyway?'))return;
    add.push(next);
  }
  all[i] = x;
  all.unshift(...add);
  $('#closeDlg').close();
  saveTrades(all);
}
function delTrade(i){
  if (!confirm('Delete this trade?')) return;
  const all = [...trades()];
  all.splice(i,1);
  saveTrades(all);
}

// Optional planning and review fields travel with the trade in the existing journal.
// ---------- mindset: process score, pause rule, linked trades (wheel and rolls) ----------
function processScore(all=trades()){
  const set = optSettings();
  const closed = all.filter(x=>!openTrade(x) && validDay(x.closedOn) && pnl(x) != null).sort((a,b)=>a.closedOn.localeCompare(b.closedOn));
  const week = closed.filter(x=>days(x.closedOn,TODAY) >= 0 && days(x.closedOn,TODAY) < 7);
  const rated = week.filter(x=>x.rule === 'yes' || x.rule === 'no');
  const opened = all.filter(x=>validDay(x.d) && days(x.d,TODAY) >= 0 && days(x.d,TODAY) < 7);
  const planned = opened.filter(x=>x.boxes && x.note && (tradeNumber(x.stop) > 0 || x.exitPlan));
  let streak = 0;
  for (const x of [...closed].reverse()){ if (pnl(x) >= 0) break; streak++; }
  const dow = (new Date(TODAY+'T12:00:00Z').getUTCDay() + 6) % 7;
  const monday = new Date(Date.parse(TODAY+'T12:00:00Z') - dow*864e5).toISOString().slice(0,10);
  const weekPL = closed.filter(x=>x.closedOn >= monday).reduce((a,x)=>a+pnl(x),0);
  const limit = set.account * set.weeklyStop / 100;
  const tally = {};
  for (const x of week) if (x.mistake) tally[x.mistake] = (tally[x.mistake] || 0) + 1;
  const pause = streak >= 3 ? streak+' losses in a row' : limit && weekPL <= -limit ? 'down $'+Math.round(-weekPL).toLocaleString()+' this week (limit $'+Math.round(limit).toLocaleString()+')' : null;
  return {week, rated, followed:rated.filter(x=>x.rule==='yes').length, opened, planned, streak, weekPL, pause,
    mistakes:Object.entries(tally).sort((a,b)=>b[1]-a[1]).slice(0,3)};
}
const pauseReason = () => readJournal() ? processScore().pause : null;
function pauseBanner(){
  const why = pauseReason();
  return why ? `<div class="card pause-banner"><b>Pause · ${esc(why)}</b><div>Step back before the next trade: read your last trades, tag the mistakes, write one lesson. New setups are hidden from Telegram until this clears (a win, or next week).</div></div>` : '';
}
function processCard(all){
  const p = processScore(all);
  if (!p.week.length && !p.opened.length) return '';
  const score = p.rated.length ? Math.round(100*p.followed/p.rated.length) : null;
  return `<section class="card process-card"><h2>This week's process</h2>
    <div class="put-stats">
      <div><small>Followed my plan</small><strong>${score == null ? '—' : score+'%'}</strong><small>${p.followed} of ${p.rated.length} rated</small></div>
      <div><small>Plan before entry</small><strong>${p.planned.length} of ${p.opened.length}</strong><small>new trades</small></div>
      <div><small>Losses in a row</small><strong class="${p.streak >= 3 ? 'bad' : ''}">${p.streak}</strong><small>pause at 3</small></div>
      <div><small>Closed this week</small><strong class="${tone(p.weekPL)}">${gain(p.weekPL)}</strong><small>since Monday</small></div></div>
    ${p.mistakes.length ? `<p>Most common mistake: ${p.mistakes.map(([m,n])=>esc(m)+' ×'+n).join(', ')}</p>` : ''}
    <small>The score that counts is "followed my plan", not the profit.</small></section>`;
}
function chainPanel(all){
  const groups = {};
  for (const x of all) if (x.chain) (groups[x.chain] = groups[x.chain] || []).push(x);
  const rows = Object.values(groups).filter(g=>g.length > 1);
  if (!rows.length) return '';
  return `<section class="card chains"><h2>Wheels and rolls</h2>${rows.map(g=>{
    const t = g[0].t, opts = g.filter(x=>x.kind !== 'shares'), shares = g.filter(x=>x.kind === 'shares');
    const optPL = opts.filter(x=>!openTrade(x)).reduce((a,x)=>a+(pnl(x)||0),0);
    const held = shares.find(x=>openTrade(x));
    const rolls = g.filter(x=>x.rollOf).length;
    const closedShares = shares.filter(x=>!openTrade(x)).reduce((a,x)=>a+(pnl(x)||0),0);
    const basis = held ? +held.entry - optPL / held.qty : null;
    return `<div class="chain-row"><b>${esc(t)}</b> · ${opts.length} option trade${opts.length===1?'':'s'}${rolls ? ' · rolled '+rolls+'×' : ''}${shares.length ? ' · '+(held ? held.qty+' shares held' : 'shares sold') : ''}
      <div class="mute">Options so far ${gain(optPL)}${closedShares ? ' · shares '+gain(closedShares) : ''}${basis != null ? ' · cost basis $'+f2(basis)+' a share (strike '+dollars(+held.entry)+' minus premiums)' : ''} · total ${gain(optPL+closedShares)}</div></div>`;
  }).join('')}<small>Open option trades count once they close. Cost basis lowers with every premium you keep.</small></section>`;
}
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
        <label>Mistake<select name="mistake" class="field"><option value="">None</option>${opts(MISTAKES, x.mistake||'')}</select></label>
        <label>Next time<input name="lesson" class="field" maxlength="300" value="${esc(x.lesson||'')}"></label>
      </div><button class="primary">Save review</button></form></details>`).join('')}
  </details>`;
}
function saveReview(event,i){
  event.preventDefault();
  const rows=[...trades()], x=rows[i];
  if(!x || openTrade(x))return;
  const data=new FormData(event.currentTarget);
  rows[i]={...x,rule:data.get('rule'),mood:data.get('mood'),lesson:data.get('lesson'),mistake:data.get('mistake')};
  saveTrades(rows);
}
