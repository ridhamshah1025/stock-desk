// Whole market: every larger US stock after each close (job/scan.py), and a check of any one of them.
// The list is loaded only when this page opens. It needs a sign-in, like the rest of the account.
const isScan = key => key === 'scan' || /^scan:[A-Z]{1,5}(\.[A-Z])?$/.test(key);
let scanList = null, scanState = '', scanTab = 'near', scanFrame = 'D', scanShow = 20, scanSort = 'best', scanFind = '', scanOpen = null, scanPanel = false, scanFrom = '';
const scanCharts = {}, SCAN_PAGE = 20, LATE = 2, REPORT_SOON = 7;
let scanPick = {easy:true};
const barWord = (n, f = scanFrame) => (f === 'D' ? 'day' : 'week') + (n === 1 ? '' : 's');

// ---------- the six lists ----------
// Each one: name, what it means, who is in it, the level that matters, newest first by this date.
const SCAN_TABS = {
  near:['Close to breaking out', () => 'The price is just under a level it could not pass before. A close over it is a breakout.', x => !!x.near && !x.brk, x => x.near.lv],
  broke:['Broke out', f => `It closed over its level. Next it must close over the high of that ${barWord(1, f)}.`, x => x.brk?.s === 'breakout', x => x.brk.lv, x => x.brk.d],
  conf:['Confirmed', f => `A second, higher close, so the move held. A stock stays here for 7 ${barWord(7, f)}.`, x => x.brk?.s === 'confirmed', x => x.brk.lv, x => x.brk.conf],
  sup:['On support', () => 'The price is just over a level where buyers stopped a fall before. It can bounce or break.', x => !!x.sup && x.sup.atrs <= 1 && !x.down, x => x.sup.hi],
  down:['Broke support', () => 'It closed 1% or more under its support. It can keep falling, so wait.', x => !!x.down, x => x.down.lv, x => x.down.d],
  fail:['Failed', f => `It broke out and fell back, or never confirmed in 15 ${barWord(15, f)}.`, x => !!x.fail, x => x.fail.lv, x => x.fail.end]};
// A small picture for each list: the level (dashed) and what the price did.
const SCAN_PICS = {near:['R', 'M2 24 12 13 20 19 30 11 38 16 48 11', 'blue'], broke:['R', 'M2 25 12 14 20 21 30 13 38 17 48 4', 'up'], conf:['R', 'M2 26 10 15 17 21 26 13 32 6 38 9 48 1', 'up'],
  sup:['S', 'M2 3 12 17 20 9 30 17 38 10 48 16', 'blue'], down:['S', 'M2 2 12 17 20 9 30 17 38 12 48 27', 'dn'], fail:['R', 'M2 25 12 14 20 20 30 5 38 14 48 23', 'grey']};
const scanPic = k => { const [side, path, color] = SCAN_PICS[k], y = side === 'R' ? 10 : 18; return `<svg class="scan-pic" viewBox="0 0 50 29" aria-hidden="true"><path d="M1 ${y}H49" stroke="var(--mute)" stroke-dasharray="3 3"/><path d="${path}" stroke="var(--${color})" stroke-width="2.6" stroke-linejoin="round" stroke-linecap="round"/></svg>`; };
const SCAN_SIGNS = {trend:['The big trend is up', 'Over its 200-day line, and the 8-day line is over the 21-day line'], week:['The weeks go up too', 'The 8-week line is over the 21-week line'],
  spy:['Stronger than the market', 'It did better than SPY in 3 months'], vol:['Strong volume', '1.5 times a normal day or more when it broke out'],
  top:['Highest price in 3 months', 'No higher close in the last 60 trading days'], touch:['A tested level', 'The level over the price was touched 3 times or more']};
const SIZE_NAMES = {mega:['Giant, $200B or more', 200000, Infinity], large:['Big, $10B to $200B', 10000, 200000], mid:['Middle, $2B to $10B', 2000, 10000], small:['Small, under $2B', 0, 2000]};
// The indexes come from the job, like "5N" for the S&P 500 and the Nasdaq 100.
const INDEX_NAMES = {5:'S&P 500', N:'Nasdaq 100', 4:'S&P MidCap 400', 6:'S&P SmallCap 600'};
const sizeFits = (r, k) => !k || (SIZE_NAMES[k] ? (r.cap ?? 0) >= SIZE_NAMES[k][1] && (r.cap ?? 0) < SIZE_NAMES[k][2] : (r.ix || '').includes(k.slice(2)));
const sizeOptions = on => { const one = (v, n) => `<option value="${v}" ${on === v ? 'selected' : ''}>${esc(n)}</option>`; return `${one('', 'Size or index')}<optgroup label="Size">${Object.entries(SIZE_NAMES).map(([k, [n]]) => one(k, n)).join('')}</optgroup><optgroup label="Index">${['5', 'N', '4', '6'].map(k => one('ix' + k, INDEX_NAMES[k])).join('')}</optgroup>`; };
const SCAN_SORTS = {best:'Best first', close:'Closest to the level', wk:'Best in 1 week', mo:'Best in 1 month', yr:'Best in 1 year', cap:'Biggest company'};

// ---------- one stock in the list ----------
const scanLevel = (r, k = scanTab, f = scanFrame) => SCAN_TABS[k][3](r[f]);
const scanGap = (r, k, f) => (r.p / scanLevel(r, k, f) - 1) * 100;
// How far the price is from the level, in words. The way up is counted from the price, like everywhere else.
const levelWord = (r, k = scanTab, f = scanFrame) => { const g = scanGap(r, k, f), up = (scanLevel(r, k, f) / r.p - 1) * 100; return k === 'near' ? (up > 0 ? `${num(up)}% to go` : 'It is there') : g >= 0 ? `${num(g)}% over it` : `${num(-g)}% under it`; };
const reportIn = r => { const n = r.rep ? days(TODAY, r.rep) : -1; return n >= 0 ? n : null; };
const isLate = (r, f = scanFrame) => (r[f].brk?.late ?? 0) >= LATE;
const scanWarn = (r, f = scanFrame) => [reportIn(r) != null && reportIn(r) <= REPORT_SOON && ['Report ' + (reportIn(r) < 1 ? 'today' : reportIn(r) === 1 ? 'tomorrow' : `in ${reportIn(r)} days`), 'The price can jump on that day'],
  isLate(r, f) && ['Late', 'The price is already far over its level'], r.dv < 20 && ['Hard to trade', 'Under $20 million is traded on a normal day']].filter(Boolean);
const cash = m => m == null ? '—' : m >= 1e6 ? '$' + (m / 1e6).toFixed(2) + 'T' : m >= 1000 ? '$' + (m / 1000).toFixed(m < 1e4 ? 1 : 0) + 'B' : '$' + Math.round(m) + 'M';
const sectorWord = r => SECTOR_NAME[SECTOR_FUND[r.sec]] || r.sec || '';
const scanEvent = {near:x => [`${x.near.n} times`, x.near.k === 'line' ? 'Falling line' : 'Flat level'], broke:x => [shortDay(x.brk.d), volWord(x.brk.vol)], conf:x => [shortDay(x.brk.conf), `Broke out ${shortDay(x.brk.d)}`],
  sup:x => [`${x.sup.n} times`, x.near ? 'Also near a breakout' : ''], down:x => [shortDay(x.down.d), x.down.s === 'confirmed' ? 'Then even lower' : x.down.heavy ? 'Strong volume' : 'First close under it'], fail:x => [shortDay(x.fail.end), x.fail.why.replace('Closed back under the line', 'Closed back under')]};
const volWord = v => v == null ? '' : `${v.toFixed(1)}x volume`;
const upDown = (on, name) => on == null ? '' : `<span class="ud ${on ? 'good' : 'bad'}">${on ? '▲' : '▼'} ${name}</span>`;
const signDots = r => `<span class="dots" role="img" aria-label="${r.ok.length} of 6 good signs">${Object.keys(SCAN_SIGNS).map(k => `<i class="${r.ok.includes(k) ? 'on' : ''}" title="${SCAN_SIGNS[k][0]}"></i>`).join('')}</span>`;

const SCAN_FILTERS = {easy:['Easy to trade', r => r.dv >= 20], vol:['Strong volume', (r, x) => (x.brk?.vol ?? 0) >= 1.5 || !!x.down?.heavy], trend:['Big trend up', r => r.ok.includes('trend')], calm:['No report in 7 days', r => reportIn(r) == null || reportIn(r) > REPORT_SOON],
  fresh:['New at this close', (r, x, t, k) => r.new?.[scanFrame] === k]};
const scanFits = (t, r, tab) => { const x = r[scanFrame];
  return Object.entries(SCAN_FILTERS).every(([k, [, f]]) => !scanPick[k] || f(r, x, t, tab)) && (!scanPick.star || inStars(t, scanPick.star)) && sizeFits(r, scanPick.size) && (!scanPick.sec || r.sec === scanPick.sec) && (!scanPick.ind || r.ind === scanPick.ind) && (!scanPick.div || r.div === scanPick.div); };
function scanRows(k = scanTab){
  const rows = Object.entries(scanList.rows).filter(([t, r]) => SCAN_TABS[k][2](r[scanFrame]) && scanFits(t, r, k));
  if (k !== scanTab) return rows;
  const gap = ([, r]) => Math.abs(scanGap(r)), when = ([, r]) => SCAN_TABS[k][4]?.(r[scanFrame]) || '', good = ([, r]) => r.ok.length - scanWarn(r).length, cap = ([, r]) => r.cap ?? 0;
  const by = {best:['down', 'fail'].includes(k) ? (a, b) => when(b).localeCompare(when(a)) || cap(b) - cap(a) : (a, b) => good(b) - good(a) || (k === 'near' || k === 'sup' ? gap(a) - gap(b) : when(b).localeCompare(when(a))) || cap(b) - cap(a),
    close:(a, b) => gap(a) - gap(b), cap:(a, b) => cap(b) - cap(a)}[scanSort] || ((a, b) => (b[1][scanSort] ?? -1e9) - (a[1][scanSort] ?? -1e9));
  return rows.sort((a, b) => by(a, b) || a[0].localeCompare(b[0]));
}
const SCAN_HEADS = {near:'Level to beat', broke:'Level', conf:'Level', sup:'Support', down:'Support', fail:'Level'}, EVENT_HEADS = {near:'Touched', broke:'Broke out', conf:'Confirmed', sup:'Touched', down:'Broke', fail:'Failed'};
function scanRow([t, r]){
  const x = r[scanFrame], [a, b] = scanEvent[scanTab](x), warn = scanWarn(r), open = scanOpen === t;
  return `<tr data-t="${t}" class="${open ? 'is-open' : ''}" onclick="openScan(event,'${t}')"><td><span class="st-name"><button class="row-more" aria-expanded="${open}" aria-label="Chart of ${esc(t)}">›</button><span><b>${esc(t)}</b>${starred(t) ? ' <i class="starred">★</i>' : ''}${r.new?.[scanFrame] === scanTab ? ' <i class="is-new">New</i>' : ''}<small title="${esc(r.n)}">${esc(r.n)}</small></span></span></td>
    <td><b>$${f2(r.p)}</b><small class="day ${tone(r.day)}">${arrow(r.day)}</small></td>
    <td><b>$${f2(scanLevel(r))}</b><small>${levelWord(r)}</small></td>
    <td class="c-event">${a}<small>${b}</small></td>
    <td class="c-ud">${upDown(r.up, 'Days')}${upDown(r.wup, 'Weeks')}</td>
    <td class="c-mo ${tone(r.mo)}">${arrow(r.mo)}</td>
    <td class="c-signs">${signDots(r)}<small>${r.ok.length} of 6</small></td>
    <td class="c-co">${esc(sectorWord(r))}<small>${cash(r.cap)}</small></td>
    <td class="c-warn">${warn.map(([w, why]) => `<span class="trend mid" title="${why}">${w}</span>`).join('')}</td></tr>${open ? scanMore(t) : ''}`;
}
const scanMore = t => `<tr class="more-row" data-t="${t}"><td colspan="9"><div class="more-in scan-detail">${scanDetail(t)}</div></td></tr>`;
function scanTable(){
  const rows = scanRows(), shown = rows.slice(0, scanShow), left = rows.length - shown.length;
  if (!rows.length) return `<div class="card"><p>No stock here with these filters. <button class="link" onclick="scanClear()">Clear the filters</button></p></div>`;
  return `<div class="card stock-table easy scan-table" style="--head:${$('header').offsetHeight}px"><table aria-label="${SCAN_TABS[scanTab][0]}"><thead><tr><th>Stock</th><th>Price</th><th>${SCAN_HEADS[scanTab]}</th><th class="c-event">${EVENT_HEADS[scanTab]}</th><th class="c-ud">Trend</th><th class="c-mo">1 month</th><th class="c-signs">Good signs</th><th class="c-co">Company</th><th class="c-warn">Careful</th></tr></thead>
    <tbody>${shown.map(scanRow).join('')}</tbody></table></div>${left ? `<p><button class="wide-btn" onclick="scanShow+=SCAN_PAGE;drawScan()">Show ${Math.min(left, SCAN_PAGE)} more</button> <span class="mute small">${shown.length} of ${rows.length.toLocaleString('en-US')} shown</span></p>` : ''}`;
}
function drawScan(){ const el = $('#scan-list'); if (!el) return; el.innerHTML = scanTable(); prepareControls(el); if (scanOpen) loadScanChart(scanOpen); }
function openScan(e, t){
  if (e.target.closest('a')) return;
  const row = e.currentTarget, was = scanOpen;
  document.querySelector('.scan-table .more-row')?.remove();
  document.querySelectorAll('.scan-table .is-open').forEach(r => { r.classList.remove('is-open'); r.querySelector('.row-more').setAttribute('aria-expanded', 'false'); });
  scanOpen = was === t ? null : t;
  if (!scanOpen) return;
  row.classList.add('is-open');
  row.querySelector('.row-more').setAttribute('aria-expanded', 'true');
  row.insertAdjacentHTML('afterend', scanMore(t));
  loadScanChart(t);
  const gap = row.nextElementSibling.getBoundingClientRect().bottom - innerHeight + (innerWidth < 721 ? 80 : 12), room = row.getBoundingClientRect().top - $('header').offsetHeight - 46;
  if (gap > 0) scrollBy(0, Math.min(gap, room));
}

// ---------- one stock, all of it ----------
// What the days (or the weeks) say, in one or two sentences.
function scanSay(r, f){
  const x = r[f], one = barWord(1, f), many = barWord(2, f), out = [], on = d => (f === 'D' ? 'on ' : 'in the week of ') + shortDay(d);
  if (x.brk) out.push(x.brk.s === 'confirmed' ? `<b class="good">Confirmed.</b> It broke over $${f2(x.brk.lv)} ${on(x.brk.d)} and closed higher again ${on(x.brk.conf)}.` : `<b class="good">Broke out.</b> It closed over $${f2(x.brk.lv)} ${on(x.brk.d)}. It still has to close over the high of that ${one}.`, isLate(r, f) ? 'The price is already far over that level.' : '');
  else if (x.fail) out.push(`<b class="bad">Failed.</b> It broke over $${f2(x.fail.lv)} ${on(x.fail.d)}. ${{'Never confirmed':`It never confirmed in 15 ${many}.`, 'Closed back under the line':`It closed back under it ${on(x.fail.end)}.`}[x.fail.why] || `It confirmed, but fell back ${on(x.fail.end)}.`}`);
  if (x.near) out.push(x.near.gap > 0 ? `${x.brk ? 'The next level' : 'The level'} to beat is <b>$${f2(x.near.lv)}</b>, ${num(x.near.gap)}% higher.` : `The price is right at its falling line, <b>$${f2(x.near.lv)}</b>.`);
  else if (x.res && !x.brk) out.push(`The next resistance is <b>$${f2(x.res.lo)}</b>, ${num(Math.max(0, x.res.lo / r.p - 1) * 100)}% higher.`);
  if (x.down) out.push(`<b class="bad">Broke support.</b> It closed under $${f2(x.down.lv)} ${on(x.down.d)}${x.down.heavy ? ' with strong volume' : ''}.`);
  if (x.sup) out.push(`Support is <b>$${f2(x.sup.hi)}</b>, ${r.p >= x.sup.hi ? num((1 - x.sup.hi / r.p) * 100) + '% lower' : 'and the price is in it now'}.`);
  return out.filter(Boolean).join(' ') || `No clear level near the price on the ${many}.`;
}
function scanDetail(t){
  const r = scanList.rows[t], own = !!DATA[t], S = scanList.spy, fact = (n, v, c = '') => `<div><dt>${n}</dt><dd class="${c}">${v}</dd></div>`, warn = scanWarn(r, cur === 'scan' ? scanFrame : 'D');
  const move = (n, k) => r[k] == null ? '' : fact(n, `<b>${arrow(r[k])}</b><small>SPY ${arrow(S[k])}</small>`, tone(r[k])), rep = reportIn(r);
  return `<div class="more-top"><div>${warn.map(([w, why]) => `<span class="trend mid">${w}</span> <span class="mute small">${why}.</span>`).join(' ') || `<span class="mute small">${rep == null ? 'We do not know the next report day. Check it before you trade.' : `The next report is in ${rep} days.`}</span>`}</div>
      <div>${starButton(t)}${own ? `<button class="primary" onclick="go('${t}')">Open ${esc(t)} →</button>` : `<button class="primary" onclick="scanAdd(this,'${t}')">Add to my stocks</button>`}</div></div>
    <div class="scan-two">${[['D', 'Days'], ['W', 'Weeks']].map(([f, name]) => `<section><h3>${name}</h3><div class="scan-chart" data-chart="${t}:${f}"><p class="mute small">Loading the chart…</p></div><p>${scanSay(r, f)}</p></section>`).join('')}</div>
    <div class="scan-facts"><section><h3>Good signs, ${r.ok.length} of 6</h3><ul class="sign-list">${Object.entries(SCAN_SIGNS).map(([k, [n, say]]) => `<li class="${r.ok.includes(k) ? 'yes' : ''}" title="${say}"><i aria-hidden="true">${r.ok.includes(k) ? '✓' : '–'}</i><span>${n}</span></li>`).join('')}</ul></section>
      <section><h3>Moves</h3><dl>${move('In 1 week', 'wk')}${move('In 1 month', 'mo')}${move('In 1 year', 'yr')}${fact('RSI', `<b>${r.rsi}</b>${r.rsi > 70 ? '<small>High</small>' : r.rsi < 30 ? '<small>Low</small>' : ''}`)}${r.big == null ? '' : fact('200-day line', `<b>${pct(r.big)}</b>`, tone(r.big))}</dl></section>
      <section><h3>Company</h3><dl>${fact('Size', cash(r.cap))}${fact('Sector', esc(sectorWord(r)) || '—')}${fact('Group', r.ind ? `<button class="link" onclick="scanGroup('${esc(r.ind).replace(/'/g, '&#39;')}')">${esc(groupWord(r.ind))}</button>` : '—')}${fact('Traded a day', cash(r.dv))}${r.ix ? fact('Index', [...r.ix].map(k => esc(INDEX_NAMES[k])).join(', ')) : ''}</dl></section>
      <section data-earn="${t}">${reportCard(scanCharts[t]?.E, r)}</section></div>`;
}
async function scanAdd(b, t){
  b.disabled = true;
  const err = await window.__add(t);
  if (err){ b.disabled = false; return alert(err); }
  b.outerHTML = '<span class="good small">Added. Its full page comes in 2 to 5 minutes.</span>';
}
function scanGroup(ind){ scanPick = {easy:scanPick.easy, ind}; scanShow = SCAN_PAGE; scanOpen = null; if (cur !== 'scan') go('scan'); else render(); scrollTo(0, 0); }

// ---------- the chart ----------
// The job squeezes each chart. The browser opens it here: [day, open, high, low, close, volume in thousands, long line].
async function openPack(text){
  const bytes = Uint8Array.from(atob(text), c => c.charCodeAt(0));
  return JSON.parse(await new Response(new Blob([bytes]).stream().pipeThrough(new DecompressionStream('gzip'))).text());
}
async function loadScanChart(t){
  let say = '';
  try {
    if (!scanCharts[t]){
      const raw = await window.__scan(t);
      if (!raw) say = 'No chart saved for this stock.';
      else scanCharts[t] = {D:await openPack(raw.D), W:await openPack(raw.W), E:raw.E};
    }
    for (const el of document.querySelectorAll('[data-earn]')) if (el.dataset.earn === t && scanCharts[t]) el.innerHTML = reportCard(scanCharts[t].E, scanList.rows[t]);
  } catch { say = 'Could not load the chart. Tap the row again.'; }
  for (const el of document.querySelectorAll('[data-chart]')){
    const [sym, f] = el.dataset.chart.split(':');
    if (sym === t) el.innerHTML = say ? `<p class="mute small">${say}</p>` : scanChart(scanCharts[t][f], scanList.rows[t], f, `${t}: ${f === 'D' ? 'the last 6 months in days' : 'the last 2 years in weeks'}`);
  }
}
const quickEma = (v, n) => { let e = v[0]; return v.map((x, i) => (e = i ? x * 2 / (n + 1) + e * (1 - 2 / (n + 1)) : x, i >= n - 1 ? e : null)); };
const barDay = n => `${n}`.replace(/(\d{4})(\d\d)(\d\d)/, '$1-$2-$3');
function scanChart(all, r, f, label){
  if (all.length < 2) return '<p class="mute small">Too new for this chart.</p>';
  const n = Math.min(all.length, f === 'D' ? 126 : 104), from = all.length - n, rows = all.slice(from), x = r[f], small = innerWidth < 721, W = small ? 360 : 640, H = small ? 230 : 270, foot = 18, volH = 34, right = 54;
  const closes = all.map(b => b[4]), curves = [[quickEma(closes, 8), 'up', 1.7], [quickEma(closes, 21), 'dn', 1.7], [all.map(b => b[6]), 'gold', 2.4]].map(([v, c, w]) => [v.slice(from), c, w]);
  // The levels: what it broke or has to beat, and the support under it.
  const L = x.brk ? [x.brk.lv, 'Broke', 'blue'] : x.near ? [x.near.lv, 'Beat', 'blue'] : x.res ? [x.res.lo, 'Resist.', 'blue'] : null, S = x.down ? [x.down.lv, 'Broke', 'dn'] : x.sup ? [x.sup.hi, 'Support', 'up'] : null;
  const levels = [L, S && L && Math.abs(S[0] / L[0] - 1) < .004 ? null : S].filter(Boolean), prices = rows.flatMap(b => [b[2], b[3]]), top = Math.max(...prices), low = Math.min(...prices), close = v => v <= top * 1.12 && v >= low * .88;
  const shown = levels.filter(([v]) => close(v)), hi = Math.max(top, ...shown.map(l => l[0])), lo = Math.min(low, ...shown.map(l => l[0])), base = H - foot - volH, step = (W - right) / n;
  const X = i => (i + .5) * step, Y = p => 10 + (hi - p) / (hi - lo || 1) * (base - 18), bw = Math.max(1.2, step * .64), vMax = Math.max(...rows.map(b => b[5]), 1);
  const bars = rows.map((b, i) => { const c = b[4] >= b[1] ? 'var(--up)' : 'var(--dn)'; return `<path d="M${X(i).toFixed(1)} ${Y(b[2]).toFixed(1)}V${Y(b[3]).toFixed(1)}" stroke="${c}"/><rect x="${(X(i) - bw / 2).toFixed(1)}" y="${Y(Math.max(b[1], b[4])).toFixed(1)}" width="${bw.toFixed(1)}" height="${Math.max(1, Math.abs(Y(b[1]) - Y(b[4]))).toFixed(1)}" fill="${c}"/><rect x="${(X(i) - bw / 2).toFixed(1)}" y="${(H - foot - b[5] / vMax * (volH - 6)).toFixed(1)}" width="${bw.toFixed(1)}" height="${(b[5] / vMax * (volH - 6)).toFixed(1)}" fill="${c}" opacity=".38"/>`; }).join('');
  const lines = curves.map(([v, c, w]) => `<path d="${v.map((p, i) => p == null || p > hi * 1.02 || p < lo * .98 ? '' : `${i && v[i-1] != null && v[i-1] <= hi * 1.02 && v[i-1] >= lo * .98 ? 'L' : 'M'}${X(i).toFixed(1)} ${Y(p).toFixed(1)}`).join('')}" fill="none" stroke="var(--${c})" stroke-width="${w}"/>`).join('');
  let used = null;
  const flat = shown.map(([v, w, c]) => { const y = Y(v); let ty = y + 4; if (used != null && Math.abs(ty - used) < 27) ty = used + (y >= used - 4 ? 27 : -27); used = ty;
    return `<path d="M0 ${y.toFixed(1)}H${W - right + 4}" stroke="var(--${c})" stroke-width="2" stroke-dasharray="7 4"/><text x="${W - right + 7}" y="${ty.toFixed(1)}" fill="var(--${c})"><tspan font-weight="700">${v >= 1000 ? Math.round(v).toLocaleString('en-US') : f2(v)}</tspan><tspan x="${W - right + 7}" dy="12" font-size="10.5">${w}</tspan></text>`; }).join('');
  const mark = (d, word) => { const i = d ? rows.findIndex(b => barDay(b[0]) === d) : -1; return i < 0 ? '' : `<path d="M${X(i).toFixed(1)} ${(Y(rows[i][3]) + 5).toFixed(1)}l-5 9h10z" fill="var(--blue)"><title>${word} ${shortDay(d)}</title></path>`; };
  const ticks = [0, 1, 2, 3].map(k => Math.round((n - 1) * (k + .1) / 4)).map(i => `<text x="${X(i).toFixed(1)}" y="${H - 4}" fill="var(--mute)">${new Date(barDay(rows[i][0]) + 'T12:00Z').toLocaleDateString('en-US', f === 'D' ? {month:'short', day:'numeric', timeZone:'UTC'} : {month:'short', year:'numeric', timeZone:'UTC'})}</text>`).join('');
  return `<svg viewBox="0 0 ${W} ${H}" role="img" aria-label="${esc(label)}" font-size="12">${bars}${lines}${flat}${mark(x.brk?.d, 'Broke out')}${mark(x.brk?.conf, 'Confirmed')}${ticks}</svg>`;
}

// ---------- find any stock ----------
function scanMatches(find = scanFind){
  const q = find.trim().toUpperCase();
  if (!q || !scanList) return [];
  const rank = ([t, r]) => t === q ? 0 : t.startsWith(q) ? 1 : r.n.toUpperCase().startsWith(q) ? 2 : r.n.toUpperCase().includes(q) ? 3 : 9;
  return Object.entries(scanList.rows).map(e => [rank(e), e]).filter(([k]) => k < 9).sort((a, b) => a[0] - b[0] || (b[1][1].cap ?? 0) - (a[1][1].cap ?? 0)).slice(0, 6).map(([, e]) => e);
}
function drawFound(){
  const el = $('#scan-found'), q = scanFind.trim(), rows = scanMatches();
  el.innerHTML = !q ? '' : rows.length ? rows.map(([t, r]) => `<button onclick="scanGo('${t}')"><b>${esc(t)}</b><span>${esc(r.n)}</span><span>$${f2(r.p)}</span></button>`).join('') : '<p class="mute small">Not in the scan. We check US stocks worth $300 million or more, at $3 or higher.</p>';
}
function scanGo(t){ scanFind = ''; scanFrom = ''; go('scan:' + t); scrollTo(0, 0); }
const scanSearch = () => `<div class="scan-search"><input class="field sc-find" id="scan-find" type="search" autocomplete="off" placeholder="Check any stock, like COST" aria-label="Check any stock" value="${esc(scanFind)}" oninput="scanFind=this.value;drawFound()" onkeydown="if(event.key==='Enter'&&scanMatches()[0])scanGo(scanMatches()[0][0])"><div id="scan-found"></div></div>`;

// ---------- the page ----------
const stockSwitch = on => `<div class="switch" role="group" aria-label="Which stocks">${[['stocks', 'My stocks'], ['scan', 'Whole market'], ['best', 'Best'], ['earnings', 'Earnings'], ['stars', '★ Stars']].map(([k, n]) => `<button class="${on === k ? 'on' : ''}" aria-pressed="${on === k}" onclick="go('${k}')">${n}</button>`).join('')}</div>`;
async function loadScan(){
  scanState = 'load';
  try { const got = await window.__scan('_list'); scanList = got; scanState = got ? '' : 'none'; } catch { scanState = 'error'; }
  if (isScan(cur) || ['best', 'earnings', 'stars'].includes(cur)) render();
}
function pickScan(k, v){ if (v) scanPick[k] = v; else delete scanPick[k]; if (k === 'sec') delete scanPick.ind; scanShow = SCAN_PAGE; scanOpen = null; render(); }
function scanClear(){ scanPick = {}; scanShow = SCAN_PAGE; render(); }
function setScan(tab, frame){ scanTab = tab; scanFrame = frame; scanShow = SCAN_PAGE; scanOpen = null; render(); }
function scanFilters(){
  const all = Object.values(scanList.rows), pick = (k, name, options) => `<label class="pick">${name}<select class="field" id="scan-${k}" onchange="pickScan('${k}',this.value)"><option value="">Any</option>${options.map(([v, n]) => `<option value="${esc(v)}" ${scanPick[k] === v ? 'selected' : ''}>${esc(n)}</option>`).join('')}</select></label>`;
  const list = (key, from) => [...new Set(from.map(r => r[key]).filter(Boolean))].sort();
  return `<div class="card stock-filters"><div class="filter-list"><label class="pick">Size or index<select class="field" id="scan-size" onchange="pickScan('size',this.value)">${sizeOptions(scanPick.size)}</select></label>${pick('sec', 'Sector', list('sec', all).map(s => [s, SECTOR_NAME[SECTOR_FUND[s]] || s]))}${pick('ind', 'Group', list('ind', all.filter(r => !scanPick.sec || r.sec === scanPick.sec)).map(s => [s, groupWord(s)]))}${pick('div', 'RSI sign', [['Bull', 'Selling gets weaker'], ['Bear', 'Buying gets weaker']])}
    ${Object.entries(SCAN_FILTERS).filter(([k]) => k !== 'easy').map(([k, [n]]) => `<label><input id="scan-${k}" type="checkbox" ${scanPick[k] ? 'checked' : ''} onchange="pickScan('${k}',this.checked)">${n}</label>`).join('')}</div></div>`;
}
// What the page says while there is no list: no sign-in, no connection, or still loading. Empty when the list is there.
function scanWait(){
  if (noAccount()) return `<div class="card"><h2>Sign in to see the whole market</h2><p>After every close the app checks more than 3,000 US stocks for you. It finds the ones that break out, and the ones that break down.</p><p><button class="primary" onclick="window.__signin()">Sign in</button></p></div>`;
  if (!window.__scan || scanState === 'none') return '<div class="card"><h2>No list yet</h2><p>It comes with the next evening update, after 4:35 PM ET.</p></div>';
  if (scanState === 'error') return '<div class="card"><p role="alert">Could not load the list. Check your connection.</p><p><button class="primary" onclick="loadScan();render()">Try again</button></p></div>';
  if (scanList) return '';
  if (!scanState) loadScan();
  return '<div class="card"><p>Loading more than 3,000 stocks…</p></div>';
}
// Where the page of one stock goes back to.
const BACK_TO = {best:['best', 'the best stocks'], earn:['earnings', 'the earnings'], stars:['stars', 'my stars']};
function scanPage(){
  const one = cur.slice(5), top = body => `<div class="col full stocks-page scan-page"><div class="st-top"><h1>${one ? 'Check a stock' : 'Whole market'}</h1>${stockSwitch(one && BACK_TO[scanFrom]?.[0] || 'scan')}</div>${body}</div>`;
  const wait = scanWait();
  if (wait) return top(wait);
  const total = Object.keys(scanList.rows).length.toLocaleString('en-US'), asof = `Close of ${niceDay(scanList.asof)}`;
  if (one){
    const r = scanList.rows[one];
    if (r) setTimeout(() => loadScanChart(one));          // after this page is on the screen
    return top(`${scanSearch()}${!r ? `<div class="card"><p><b>${esc(one)}</b> is not in the scan. We check US stocks worth $300 million or more, at $3 or higher.</p></div>` : `<div class="scan-one"><div><h2>${esc(one)} <span>${esc(r.n)}</span></h2><p class="mute small">${asof}</p></div><p class="big-price"><b>$${f2(r.p)}</b> <span class="${tone(r.day)}">${arrow(r.day)}</span></p></div><div class="card scan-detail">${scanDetail(one)}</div>`}
      <p>${BACK_TO[scanFrom] ? `<button class="link" onclick="history.back()">← Back to ${BACK_TO[scanFrom][1]}</button>` : '<button class="link" onclick="go(\'scan\')">← Back to the whole market</button>'}</p>${scanHelp()}`);
  }
  const chip = (on, act, label) => `<button class="${on ? 'on' : ''}" aria-pressed="${on}" onclick="${act}">${label}</button>`, on = Object.keys(scanPick).filter(k => !['easy', 'star'].includes(k)).length;
  setTimeout(() => scanOpen && loadScanChart(scanOpen));
  return top(`<div class="st-top scan-bar"><p class="mute">${total} US stocks checked. ${asof}.</p>${scanSearch()}</div>
    <div class="scan-tabs" role="group" aria-label="Lists">${Object.entries(SCAN_TABS).map(([k, [n]]) => `<button class="${k === scanTab ? 'on' : ''}" aria-pressed="${k === scanTab}" onclick="setScan('${k}',scanFrame)">${scanPic(k)}<span>${n}</span><b>${scanRows(k).length.toLocaleString('en-US')}</b></button>`).join('')}</div>
    <p class="scan-say">${SCAN_TABS[scanTab][1]()}</p>
    <div class="st-top"><div class="sc-chips">${chip(!!scanPick.easy, `pickScan('easy',${!scanPick.easy})`, 'Easy to trade')}${starPick(scanPick.star, "pickScan('star',%)")}<button class="filter-toggle ${on ? 'on' : ''}" aria-expanded="${scanPanel}" onclick="scanPanel=!scanPanel;render()">Filters${on ? ` ${on}` : ''} ${scanPanel ? '▴' : '▾'}</button></div>
      <div class="sc-chips st-view"><label class="line-sort">Sort <select class="field" id="scan-sort" onchange="scanSort=this.value;scanShow=SCAN_PAGE;drawScan()">${Object.entries(SCAN_SORTS).map(([k, n]) => `<option value="${k}" ${k === scanSort ? 'selected' : ''}>${n}</option>`).join('')}</select></label><span role="group" aria-label="Chart">${chip(scanFrame === 'D', "setScan(scanTab,'D')", 'Days')}${chip(scanFrame === 'W', "setScan(scanTab,'W')", 'Weeks')}</span></div></div>
    ${scanPanel ? scanFilters() : ''}
    <div id="scan-list">${scanTable()}</div>${scanHelp()}`);
}
const scanHelp = () => `<details class="card fold" id="scan-help"><summary>What this means</summary>
    <p>This is a list of stocks to look at. It is not a list to buy. <b>We have not tested if these stocks make money.</b> Many breakouts fail.</p>
    <dl>${Object.entries(SCAN_TABS).map(([, [n, say]]) => `<div><dt>${n}</dt><dd>${say()}</dd></div>`).join('')}</dl>
    <p><b>Best first</b> puts the stocks with the most good signs on top. This order is our own choice.</p>
    <dl>${Object.values(SCAN_SIGNS).map(([n, say]) => `<div><dt>${n}</dt><dd>${say}.</dd></div>`).join('')}</dl>
    <p><b>Easy to trade</b> means $20 million or more is traded on a normal day. <b>Late</b> means the price is already 2 normal days or more over its level. <b>New</b> means it happened at this close.</p>
    <p>On the charts, green is the 8 line, red is the 21 line and gold is the long 200 line. A blue arrow shows the breakout.</p></details>`;
