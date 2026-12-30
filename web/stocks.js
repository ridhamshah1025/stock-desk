// Stocks: every stock in one list. Easy view: one calm row per stock, tap it to see every number. Table: the same numbers side by side.
// Loaded after lines.js and simple.js.
let stockFilter = 'All', stockFind = '', stockPanel = false, openStock = null;
const listNear = k => picked.near === k ? picked.within : NEAR_LINES[k][1]();

// How far the price is from a line or a level, in %. Above is plus, below is minus, 0 is inside the level.
function gapOf(t, k){
  const S = DATA[t], px = stockQuote(t).price;
  if (k === 'sup' || k === 'res'){
    const z = S.zones.find(q => q.kind === (k === 'sup' ? 'S' : 'R'));
    if (!z) return null;
    const at = px > z.hi ? z.hi : px < z.lo ? z.lo : null;
    return at ? {at:'$' + f2(at), pct:tenth((px / at - 1) * 100)} : {at:'$' + [z.lo, z.hi].map(v => v < 100 ? f2(v) : Math.round(v).toLocaleString('en-US')).join('–'), pct:0, inside:true};
  }
  const at = k === 'w200' ? S.weeks?.rows.at(-1)[6] : S[k].at(-1);
  return at ? {at:'$' + f2(at), pct:tenth((px / at - 1) * 100)} : null;
}
const tenth = x => Math.round(x * 10) / 10 || 0;         // the filter uses the same number as the list shows
const NEAR_LINES = {e8:['8-day line', () => 1], e21:['21-day line', () => 1], e200:['200-day line', () => 3], w200:['200-week line', () => nearLimit()], sup:['Support', () => 3], res:['Resistance', () => 3]};
const WITHIN = [1, 2, 3, 5, 10];
const isNear = (t, k, max) => { const g = gapOf(t, k); return !!g && Math.abs(g.pct) <= max; };

// ---------- the columns ----------
// Each one: name, what it means, cell => [html, value to sort by, class]. up: the first tap puts the smallest first.
const small = x => x ? `<small>${x}</small>` : '';
const gapCol = (k, n, say) => ({n, say, up:true, f:({t}) => {
  const g = gapOf(t, k), level = k === 'sup' || k === 'res';
  if (!g) return [k === 'w200' && DATA[t].weeks ? '<span class="mute">Too new</span>' : '—', null, 'mute'];
  return [`<b>${gapWord(g)}</b>${small(g.at)}`, Math.abs(g.pct), `${level ? '' : tone(g.pct)}${Math.abs(g.pct) <= listNear(k) ? ' near' : ''}`]; }});
const ivCol = (n, say, get) => ({n, say, f:r => { const v = get(r); return [v == null ? '—' : num(v) + '%', v, ivTone(v)]; }});
const coCol = (n, say, f) => ({n, say, f:r => DATA[r.t].co ? f(DATA[r.t].co, r) : ['<span class="mute">' + (DATA[r.t].etf ? 'Fund' : '—') + '</span>', null]});
// The app's own weekly and daily trend (options_desk.direction in the job), in one word.
const TRENDS = {Up:['Up', 3, 'good'], Dip:['Dip', 2, 'mid'], Bounce:['Bounce', 1, 'mid'], Down:['Down', 0, 'bad']};
function trendOf(x){
  const {week, day} = x?.direction || {};
  if (!['up', 'down'].includes(week) || !day) return null;
  return {k:week === 'up' ? (day === 'Up' ? 'Up' : 'Dip') : day === 'Down' ? 'Down' : 'Bounce', say:`Week ${week}, day ${day.toLowerCase()}`};
}
const SHORT_WHY = [[/^All 9|All 9 checks/, 'All 9 checks passed'], [/Practice only/, 'Practice only'], [/^(\d+) reasons for it, (\d+) against/, (_, a, b) => `${a} for, ${b} against`], [/disagree/, 'Week and day disagree'],
  [/^Too big/, 'Too big for your limit'], [/hard to buy/, 'Hard to buy and sell'], [/^No good option/, 'No good option today'], [/^Waiting for/, 'Checked again tonight'], [/^Trading is paused/, 'Trading is paused']];
function shortWhy(t, x){
  const w = plainWhy(t, x), hit = SHORT_WHY.find(([r]) => r.test(w));
  return !hit ? w : typeof hit[1] === 'string' ? hit[1] : hit[1](...w.match(hit[0]));
}
// The line the price is closest to. With a near filter on, that line.
function closestLine(t){
  const k = NEAR_LINES[picked.near] ? picked.near : QUICK[stockFilter]?.near || ['e8', 'e21', 'e200', 'w200'].filter(q => gapOf(t, q)).sort((a, b) => Math.abs(gapOf(t, a).pct) - Math.abs(gapOf(t, b).pct))[0];
  return k && gapOf(t, k) ? {k, ...gapOf(t, k)} : null;
}
const gapWord = g => g.inside ? 'At it' : g.pct ? pct(g.pct) : '0.0%';
// Where the price sits between its support (left) and its resistance (right).
function levelBar(t, px){
  const zone = k => DATA[t].zones.find(z => z.kind === k), a = zone('S'), b = zone('R');
  if (!a && !b) return ['—', null, 'mute'];
  if (!a || !b){ const z = a || b, v = px > z.hi ? 'Over' : px < z.lo ? 'Under' : 'At'; return [`<b>${v} $${f2(px > z.hi ? z.hi : z.lo)}</b><small>${a ? 'No resistance found' : 'No support found'}</small>`, null]; }
  const at = b.lo > a.hi ? Math.min(1, Math.max(0, (px - a.hi) / (b.lo - a.hi))) : .5, near = isNear(t, 'sup', listNear('sup')) || isNear(t, 'res', listNear('res'));
  return [`<span class="lv ${near ? 'close' : ''}" role="img" aria-label="Support $${f2(a.hi)}, resistance $${f2(b.lo)}"><i style="left:${(at * 100).toFixed(1)}%"></i></span><span class="lv-ends"><small>$${f2(a.hi)}</small><small>$${f2(b.lo)}</small></span>`, at.toFixed(4)];
}
const STOCK_COLS = {
  trend:{n:'Trend', say:'The big trend of the weeks and the days. Up means both are up. Dip means the weeks are up and the days are weaker. Bounce means the weeks are down and the days are better. Down means both are down.', f:({x}) => {
    const d = trendOf(x); return d ? [`<span class="trend ${TRENDS[d.k][2]}">${d.k}</span>${small(d.say)}`, TRENDS[d.k][1]] : ['—', null, 'mute']; }},
  says:{n:'App says', say:'Ready means all 9 checks passed. Early means practice only. Wait means one thing is missing. Skip means not today.', up:true, f:({t, x}) => [`${answerWord(x?.verdict)}<small title="${esc(plainWhy(t, x))}">${esc(shortWhy(t, x))}</small>`, ANSWER_ORDER[x?.verdict] ?? 2]},
  close:{n:'Closest', say:'The average line that is closest to the price.', up:true, f:({t}) => { const g = closestLine(t); return g ? [`<b>${gapWord(g)}</b>${small(NEAR_LINES[g.k][0].replace(/-(day|week) line/, ' $1'))}`, Math.abs(g.pct), Math.abs(g.pct) <= listNear(g.k) ? 'near' : ''] : ['—', null, 'mute']; }},
  level:{n:'Support to resistance', say:'The dot is the price. On the left it is close to its support, on the right close to its resistance.', up:true, f:({t, q}) => levelBar(t, q.price)},
  qual:{n:'Company', say:'Is the business strong, and is the price high or low for its profits.', f:({t, V}) => DATA[t].co ? [`<b class="${V.co[1]}">${V.co[0]}</b>${small({good:'Low price', mid:{'No P/E':'No P/E', 'Usual price':'Usual price'}[V.price[0]] || 'Fair price', bad:'High price'}[V.price[1]])}`, {good:2, mid:1, bad:0}[V.co[1]]] : [`<span class="mute">${DATA[t].etf ? 'Fund' : '—'}</span>`, null]},
  ivs:{n:'IV', say:'How expensive options are now, for about 90 days. Under 35% is calm, 50% or more is high.', f:({iv, V}) => [iv.iv == null ? '—' : `<b>${num(iv.iv, 0)}%</b>${small(V.opt[0].split(',')[0])}`, iv.iv, iv.iv == null ? 'mute' : '']},
  answer:{n:'Answer', say:'What the app says today. Ready, Early, Wait or Skip.', up:true, f:({x}) => [answerWord(x?.verdict), ANSWER_ORDER[x?.verdict] ?? 2]},
  price:{n:'Price', say:'The newest price we have.', f:({q}) => [`<b>$${f2(q.price)}</b><small class="day ${tone(q.change)}">${arrow(q.change)}</small>`, q.price]},
  day:{n:'1 day', say:'Change since the close before.', f:({q}) => [arrow(q.change), q.change, tone(q.change)]},
  e8:gapCol('e8', '8 day', 'How far the price is from its 8-day line. This line is fast.'),
  e21:gapCol('e21', '21 day', 'How far the price is from its 21-day line. This line is slower.'),
  cross:{n:'8 and 21', say:'Is the 8-day line above or below the 21-day line, since when, and the move since. Not a signal.', up:true, f:({t}) => {
    const S = DATA[t], l = shortLine(S), back = l.last && lastIdx(S) - l.last.i;
    return l.up == null ? ['—', null, 'mute'] : [`<b>${l.up ? '▲ Above' : '▼ Below'}</b>${small(!l.last ? '' : `${lineDay(l.last.d)} · ${back ? pct(l.last.since) : 'New'}`)}`, back, l.up ? 'good' : 'bad']; }},
  e200:gapCol('e200', '200 day', 'How far the price is from its 200-day line. Above it, the long trend is up.'),
  w200:gapCol('w200', '200 week', 'How far the price is from its 200-week line, about 4 years of prices.'),
  sup:gapCol('sup', 'Support', 'How far the price is from the closest place where buyers stopped a fall before.'),
  res:gapCol('res', 'Resistance', 'How far the price is from the closest place where sellers stopped a rise before.'),
  rsi:{n:'RSI', say:'0 to 100. Over 70 ran up a lot, under 30 fell a lot.', f:({t}) => {
    const S = DATA[t], v = S.rsi.at(-1), s = rsiSignals(S).find(q => lastIdx(S) - q.b - 5 <= 20);
    return [`<b>${num(v, 0)}</b>${small(v > 70 ? 'High' : v < 30 ? 'Low' : s ? (s.bull ? 'Bullish div.' : 'Bearish div.') : '')}`, v]; }},
  earn:{n:'Earnings', say:'Days until the next report.', up:true, f:({t}) => {
    const d = DATA[t].co?.next, n = d ? days(TODAY, d) : -1;
    return DATA[t].etf ? ['<span class="mute">Fund</span>', null] : n < 0 ? ['—', null, 'mute'] : [`<b>${n < 1 ? 'Today' : n === 1 ? 'Tomorrow' : n + ' days'}</b>${small(dateConflict(t) ? 'Check the date' : shortDay(d))}`, n, n <= 14 ? 'pending' : '']; }},
  stage:{n:'Stage', say:'Where the chart is now. New means it changed at the last close.', f:({t}) => { const S = DATA[t]; return [STATUS[stageOf(S)] + newBadge(t), STAGE_ORDER.indexOf(stageOf(S))]; }},
  clues:{n:'Clues', say:'How many of the 5 bullish clues agree.', f:({t}) => [`${clueCount(DATA[t])}/5`, clueCount(DATA[t])]},
  vol:{n:'Volume', say:'Shares traded at the last close, compared with a normal day. 1.5x is strong.', f:({t}) => { const S = DATA[t], v = S.vavg.at(-1) ? S.v.at(-1) / S.vavg.at(-1) : null; return [v == null ? '—' : v.toFixed(1) + 'x', v, v >= 1.5 ? 'good' : '']; }},
  m3:{n:'3 months', say:'Change in 3 months. The small number is SPY.', f:({t}) => [`<b>${pct(DATA[t].perf3)}</b>${small('SPY ' + pct(DATA[t].spy3))}`, DATA[t].perf3, tone(DATA[t].perf3)]},
  hi:{n:'From high', say:'How far the price is under its highest price of the last 52 weeks.', f:({t, q}) => { const v = (q.price / DATA[t].hi52 - 1) * 100; return [`<b>${pct(v)}</b>${small('$' + f2(DATA[t].hi52))}`, v]; }},
  usual:{n:'Normal day', say:'How much it moves on a normal day, up or down.', f:({t}) => { const v = usualDay(DATA[t]); return ['±' + v.toFixed(1) + '%', v]; }},
  review:{n:'Review', say:'The result of the review checks on the stock page.', f:({t}) => [verdictText(t), decision(t).word, 'words']},
  why:{n:'Why', say:'The reason for the answer.', f:({t, x}) => [esc(plainWhy(t, x)), plainWhy(t, x), 'words']},
  co:coCol('Company', 'Strong passes at least 4 of 5 business checks.', (C, {V}) => [V.co[0], {good:2, mid:1, bad:0}[V.co[1]], V.co[1]]),
  fair:coCol('Price check', 'Is the price high or low for its profits.', (C, {V}) => { const pe = V.price[2].match(/P\/E ([\d.]+)/)?.[1]; return [V.price[0] + small(pe && 'P/E ' + pe), pe, V.price[1]]; }),
  sales:coCol('Sales growth', 'Sales compared with a year ago.', (C, {V}) => [pct(V.growth), V.growth, cls(V.growth, 10, 0)]),
  margin:coCol('Margin', 'Profit from each $100 of sales, before tax and interest.', C => [C.om == null ? '—' : num(C.om) + '%', C.om, cls(C.om, 15, 5)]),
  analysts:coCol('Analysts', 'The average rating of analysts.', C => { const a = analystSummary(C), [w, s] = a.average.split(' · '); return [w + small(s), s ? 5 - s : null]; }),
  target:coCol('Target', 'How far the average analyst target is from the price.', (C, {q}) => { const v = C.target?.targetMeanPrice, p = v > 0 ? (v / q.price - 1) * 100 : null; return p == null ? ['—', null] : [`<b>${pct(p)}</b>${small('$' + f2(v))}`, p, tone(p)]; }),
  size:coCol('Size', 'What the whole company costs today.', C => [B(C.mcap), C.mcap]),
  sector:{n:'Sector', say:'The kind of business.', f:({t}) => { const s = DATA[t].sector, n = s ? SECTOR_NAME[SECTOR_FUND[s]] || s : ''; return [esc(n) || '<span class="mute">Fund</span>', n]; }},
  iv:ivCol('90-day IV', 'How expensive options are now. Under 50% is easier to pay.', r => r.iv.iv),
  rank:{n:'IV rank', say:'0 is the lowest IV of the year, 100 the highest.', f:({iv}) => [iv.rank ?? '—', iv.rank]},
  pctl:{n:'IV percentile', say:'On how many days of the year IV was lower than now.', f:({iv}) => [iv.percentile == null ? '—' : iv.percentile + '%', iv.percentile]},
  move:{n:'90-day move', say:'How far options think the price can go in 90 days, up or down.', f:({iv}) => [iv.move == null ? '—' : `±$${f2(iv.move)}${small('±' + num(iv.move / iv.price * 100) + '%')}`, iv.move == null ? null : iv.move / iv.price]},
  leaps:ivCol('1-year IV', 'IV of options that end in about 1 year (LEAPS).', r => leapsIV(r.t)[0]),
  ext:{n:'Extra hours', say:'The move before the market opens or after it closes.', f:({q}) => q.ext ? [`<b>${arrow(q.ext.pct)}</b>${small((q.ext.kind === 'pre-market' ? 'Before' : 'After') + ' · $' + f2(q.ext.p))}`, q.ext.pct, tone(q.ext.pct)] : ['—', null, 'mute']}};
const COL_GROUPS = {
  lines:['Lines', 'answer price day e8 e21 cross e200 w200 sup res rsi earn'],
  chart:['Chart', 'answer price day stage rsi vol clues m3 hi usual why'],
  company:['Company', 'answer price co fair sales margin analysts target size sector earn'],
  options:['Options', 'answer price day iv rank pctl move leaps usual ext earn']};
const EASY = 'price trend says close e8 e21 e200 w200 level rsi qual ivs earn'.split(' ');
const ANSWER_ORDER = {'Setup ready':0, 'Early':1, 'Wait':2, 'Skip':3};
const colGroup = () => COL_GROUPS[store.get('stockCols', 'lines')] ? store.get('stockCols', 'lines') : 'lines';
const easyView = () => store.get('stockView', 'easy') !== 'table';
const shownCols = () => easyView() ? EASY : COL_GROUPS[colGroup()][1].split(' ');
// Keep the sorted column when the columns change. The sort goes back to the answer when that column is gone.
function pickCols(k){
  const by = shownCols()[tableSort.stocks?.i - 1];
  store.set('stockView', k === 'easy' ? 'easy' : 'table');
  if (COL_GROUPS[k]) store.set('stockCols', k);
  sortStocks(by, tableSort.stocks?.up);
  render();
  $('#stock-list .table-view')?.scrollTo(0, 0);
}
function sortStocks(k, up){ const i = shownCols().indexOf(k); if (i < 0) delete tableSort.stocks; else tableSort.stocks = {i:i + 1, up}; }

// ---------- the list ----------
const rowFacts = (t, x = setupView(t)) => ({t, x, q:stockQuote(t), V:verdicts(t), iv:stockIV(t)});
function stockTable(rows){
  const cols = shownCols(), easy = easyView();
  return `<div class="card stock-table ${easy ? 'easy' : ''}" style="--head:${$('header').offsetHeight}px"><table data-sort="stocks" aria-label="All stocks"><thead><tr><th>Stock</th>${cols.map(k => `<th class="c-${k}" title="${esc(STOCK_COLS[k].say)}" ${STOCK_COLS[k].up ? 'data-up' : ''}>${STOCK_COLS[k].n}</th>`).join('')}</tr></thead><tbody>
    ${rows.map(([t, x]) => { const r = rowFacts(t, x), open = easy && openStock === t;
      return `<tr data-t="${t}" class="${open ? 'is-open' : ''}" onclick="${easy ? `openRow(event,'${t}')` : `if(!event.target.closest('a'))go('${t}')`}"><td><span class="st-name">${easy ? `<button class="row-more" aria-expanded="${open}" aria-label="Every number of ${esc(t)}">›</button>` : starButton(t)}<span><a data-route href="#${t}"><b>${esc(t)}</b></a>${easy && starred(t) ? ' <i class="starred">★</i>' : ''}<small>${checkedAt(t) ? 'Check only' : esc(DATA[t].name)}</small></span></span></td>${cols.map(k => { const [html, v, c] = STOCK_COLS[k].f(r); return `<td class="c-${k} ${c || ''}" data-v="${esc(v ?? '')}">${html}</td>`; }).join('')}</tr>${open ? moreRow(t) : ''}`; }).join('')}</tbody></table></div>`;
}
// Tap a row: every number of that stock opens under it. Tap again to close it.
const MORE = [['Lines', 'e8 e21 e200 w200 cross'], ['Chart', 'sup res stage rsi vol clues m3 hi usual'], ['Company', 'co fair sales margin analysts target size sector'], ['Options and earnings', 'iv rank pctl move leaps ext earn']];
function moreRow(t){
  const r = rowFacts(t), S = DATA[t], n = 45, from = Math.max(0, S.c.length - n), cut = v => v.slice(from), fact = k => { const [html, , c] = STOCK_COLS[k].f(r); return `<div><dt>${STOCK_COLS[k].n}</dt><dd class="${(c || '').replace('words', '')}">${html}</dd></div>`; };
  return `<tr class="more-row" data-t="${t}"><td colspan="${shownCols().length + 1}"><div class="more-in">
    <div class="more-top"><div>${answerWord(r.x?.verdict)} <span>${esc(plainWhy(t, r.x))}.</span></div><div>${starButton(t)}<button class="primary" onclick="go('${t}')">Open ${esc(t)} →</button></div></div>
    <div class="more-grid"><section><h3>Last ${n} days</h3>${miniCandles(cut(S.c).map((_, i) => [S.o[from+i], S.h[from+i], S.l[from+i], S.c[from+i]]), [[cut(S.e8), 'var(--up)'], [cut(S.e21), 'var(--dn)']], [], `${t}: last ${n} days with the 8 and 21-day lines`)}<p class="mute small">Green is the 8-day line, red the 21-day line.</p></section>
      ${MORE.map(([name, keys]) => `<section><h3>${name}</h3>${name === 'Company' && !S.co ? `<p class="mute small">${S.etf ? 'This is a fund. It holds many companies.' : 'No company data.'}</p>` : `<dl>${keys.split(' ').filter(k => k !== 'earn' || !S.etf).map(fact).join('')}</dl>`}</section>`).join('')}</div></div></td></tr>`;
}
function openRow(e, t){
  if (e.target.closest('a')) return;
  const row = e.currentTarget, was = openStock;
  document.querySelector('.stock-table .more-row')?.remove();
  document.querySelectorAll('.stock-table .is-open').forEach(r => { r.classList.remove('is-open'); r.querySelector('.row-more').setAttribute('aria-expanded', 'false'); });
  openStock = was === t ? null : t;
  if (!openStock) return;
  row.classList.add('is-open');
  row.querySelector('.row-more').setAttribute('aria-expanded', 'true');
  row.insertAdjacentHTML('afterend', moreRow(t));
  const gap = row.nextElementSibling.getBoundingClientRect().bottom - innerHeight + (innerWidth < 721 ? 80 : 12), room = row.getBoundingClientRect().top - $('header').offsetHeight - 46;
  if (gap > 0) scrollBy(0, Math.min(gap, room));                       // show all of it, and keep its row in sight
}
// One tap finds. near: that line, closest first.
const QUICK = {All:{f:() => true}, Ready:{f:(t, x) => x?.verdict === 'Setup ready'}, 'Near 200 day':{near:'e200'}, 'New cross':{f:t => CHOICES.find(c => c[0] === 'cross')[3](t, 'new')}, 'Near support':{near:'sup'}, 'Earnings soon':{f:t => soon(t) != null}, '★':{f:t => starred(t)}};
const quick = (k, t, x) => QUICK[k].near ? isNear(t, QUICK[k].near, NEAR_LINES[QUICK[k].near][1]()) : QUICK[k].f(t, x);
function stockList(){
  const q = stockFind.trim().toLowerCase(), near = picked.near || QUICK[stockFilter].near, gap = t => Math.abs(gapOf(t, near).pct);
  const rows = TICK.filter(t => (t + ' ' + DATA[t].name).toLowerCase().includes(q) && matches(t)).map(t => [t, setupView(t)]).filter(([t, x]) => quick(stockFilter, t, x))
    .sort((a, b) => (near ? gap(a[0]) - gap(b[0]) : (ANSWER_ORDER[a[1]?.verdict] ?? 2) - (ANSWER_ORDER[b[1]?.verdict] ?? 2)) || a[0].localeCompare(b[0]));
  const sym = stockFind.trim().toUpperCase(), pending = (window.__list || []).find(r => r.ticker === sym), on = filtersOn(), all = '<button class="link" onclick="showAllStocks()">Show all</button>';
  if (rows.length) return `<div class="find-head"><b>${rows.length === TICK.length ? `${TICK.length} stocks` : `${rows.length} of ${TICK.length} stocks`}${rows.length < TICK.length ? ' ' + all : ''}</b><span class="mute small">${easyView() ? 'Tap a row to see every number. Blue is near.' : colGroup() === 'lines' ? '+ is above the line, − is below. Blue is near.' : ''} Tap a column name to sort. <button class="link" onclick="go('explain')">What do these numbers mean?</button></span></div>${stockTable(rows)}`;
  if (on) return `<p class="mute">No stock matches. Turn one filter off. ${all}</p>`;
  if (!q) return stockFilter === '★' ? '<p class="mute">No stars yet. Open a row and tap ☆.</p>' : `<p class="mute">No stock here today. ${all}</p>`;
  if (pending) return `<p>${esc(sym)} is on your list. ${esc(pending.error || 'Its chart usually comes in 2 to 5 minutes, at most 1 hour.')}</p>${pending.error ? '' : '<button onclick="location.reload()">Look again</button>'}`;
  if (!/^[A-Z][A-Z0-9.\-]{0,9}$/.test(sym)) return '<p class="mute">Not on your list. Type the short name, like PLTR.</p>';
  return window.__user ? `<p>${esc(sym)} is not on your list.</p><div class="found"><button class="primary" onclick="addFound(this,'${esc(sym)}',true)">Just check ${esc(sym)}</button><button onclick="addFound(this,'${esc(sym)}')">Add to my list</button></div><p class="mute small">Just check: you see its chart and setup, and it leaves your list after 1 day. It sends no messages.</p>` : `<p>${esc(sym)} is not on this list. <button class="link" onclick="window.__signin&&window.__signin()">Sign in</button> to add it.</p>`;
}
function drawStocks(){ const el = $('#stock-list'); el.innerHTML = stockList(); prepareControls(el); }
async function addFound(b, t, once){ b.disabled = true; const err = await (once ? window.__check : window.__add)(t); if (err){ b.disabled = false; return alert(err); } drawStocks(); }
function pickQuick(k){ stockFilter = k; if (QUICK[k].near) delete tableSort.stocks; render(); }
function showAllStocks(){ picked = {}; stockFilter = 'All'; stockFind = ''; delete tableSort.stocks; render(); }

// ---------- filters ----------
const filtersOn = () => Object.entries(picked).filter(([k, v]) => v && k !== 'within').length;
function pickFilter(k, v){
  picked[k] = v;
  if (k === 'near'){                                   // show that column, closest first
    picked.within = v ? NEAR_LINES[v][1]() : null;
    if (v && !easyView() && !shownCols().includes(v)) store.set('stockCols', 'lines');
    sortStocks(v, true);
  }
  render();
  const list = $('#stock-list .table-view'), col = k === 'near' && v && list?.querySelector('th.c-' + v);
  if (list) list.scrollTo(col ? col.offsetLeft - list.querySelector('th').offsetWidth - 4 : 0, 0);      // on a phone the column can be off the screen
  document.getElementById('filter-' + k).focus({preventScroll:true});
}
function filterPanel(){
  const pick = (k, name, options, any = 'Any') => `<label class="pick">${name}<select class="field" id="filter-${k}" onchange="pickFilter('${k}',this.value)"><option value="">${any}</option>${options.map(([v, n]) => `<option value="${esc(v)}" ${picked[k] === v ? 'selected' : ''}>${esc(n)}</option>`).join('')}</select></label>`;
  const list = ([k, name, options]) => pick(k, name, options()), box = ([k, n]) => `<label><input id="filter-${k}" type="checkbox" ${picked[k] ? 'checked' : ''} onchange="pickFilter('${k}',this.checked)">${n}</label>`;
  const hidden = [...CHOICES.slice(MAIN_CHOICES), ...FILTERS].filter(([k]) => picked[k]).length, lines = Object.entries(NEAR_LINES).filter(([k]) => k !== 'w200' || TICK.some(t => DATA[t].weeks));
  const within = `<label class="pick">Near means within<select class="field" id="filter-within" ${picked.near ? '' : 'disabled'} onchange="pickFilter('within',+this.value)">${WITHIN.map(n => `<option value="${n}" ${(picked.within || 3) === n ? 'selected' : ''}>${n}%</option>`).join('')}</select></label>`;
  return `<div class="card stock-filters"><div class="filter-list">${pick('near', 'Near a line or level', lines.map(([k, [n]]) => [k, n]), 'Any distance')}${within}${CHOICES.slice(0, MAIN_CHOICES).map(list).join('')}</div>
      <details id="more-filters"><summary>More filters${hidden ? ` <b>(${hidden} on)</b>` : ''}</summary><div class="filter-list">${CHOICES.slice(MAIN_CHOICES).map(list).join('')}${FILTERS.map(box).join('')}</div>
        <p class="mute small">Index lists were checked on December 21, 2026, for the stocks we had then. A newer stock is not in them yet.</p></details></div>`;
}

// ---------- the page ----------
function simpleStocks(){
  const views = TICK.map(t => [t, setupView(t)]), cols = shownCols(), easy = easyView(), on = filtersOn(), at = window.__PULSE?.at;
  const chip = (on, act, label, extra = '') => `<button class="${on ? 'on' : ''}" aria-pressed="${on}" ${extra} onclick="${act}">${label}</button>`;
  return `<div class="col full stocks-page"><div class="st-top"><h1>Stocks</h1>${stockSwitch('stocks')}<input class="field sc-find" id="stock-find" type="search" placeholder="Find or add a stock" aria-label="Find or add a stock" value="${esc(stockFind)}" oninput="stockFind=this.value;drawStocks()"></div>
    <div class="st-top"><div class="sc-chips st-quick" role="group" aria-label="Show">${Object.keys(QUICK).map(k => chip(stockFilter === k, `pickQuick('${k}')`, `${k} <span>${views.filter(([t, x]) => quick(k, t, x)).length}</span>`, k === '★' ? 'aria-label="My stars"' : '')).join('')}</div>
      <div class="sc-chips st-view"><button class="filter-toggle ${on ? 'on' : ''}" aria-expanded="${stockPanel}" onclick="stockPanel=!stockPanel;render()">Filters${on ? ` ${on}` : ''} ${stockPanel ? '▴' : '▾'}</button><span role="group" aria-label="View">${chip(easy, "pickCols('easy')", 'Easy view')}${chip(!easy, 'pickCols(colGroup())', 'Table')}</span></div></div>
    ${stockPanel ? filterPanel() : ''}
    ${easy ? '' : `<div class="sc-chips st-cols" role="group" aria-label="Columns"><span class="mute small">Columns</span>${Object.entries(COL_GROUPS).map(([k, [name]]) => chip(colGroup() === k, `pickCols('${k}')`, name)).join('')}</div>`}
    <div id="stock-list">${stockList()}</div>
    <p class="mute small">${at ? `Prices checked ${esc(newsTime(at))}, they can be late.` : `Prices from the close of ${lineDay(barDate('SPY'))}.`} The lines, levels and answers use the close of ${lineDay(barDate('SPY'))}.${TICK.some(t => DATA[t].weeks) || !cols.includes('w200') ? '' : ' The 200 week column fills with the next evening update, after 4:35 PM ET.'} For learning only, not advice.</p>
    <details class="card fold" id="col-help"><summary>What the columns mean</summary>
      ${easy ? '' : '<p><b>Ready</b> all 9 checks passed. <b>Early</b> it broke out before the big trend agrees, so practice only, not tested. <b>Wait</b> close, but one thing is missing. <b>Skip</b> not today.</p>'}
      ${cols.includes('e8') ? `<p><b>Blue</b> is near. That is within ${NEAR_LINES.e8[1]()}% for the 8 and 21 day, ${NEAR_LINES.w200[1]()}% for the 200 week and ${NEAR_LINES.e200[1]()}% for the others.</p>` : ''}
      <dl>${cols.map(k => `<div class="h-${k}"><dt>${STOCK_COLS[k].n}</dt><dd>${STOCK_COLS[k].say}</dd></div>`).join('')}</dl></details>
    <details class="card fold" id="signals"><summary>RSI signals and failed breakouts</summary>${rsiList()}${failedCard()}</details>
    ${ideasCard()}
    <h2>More tools</h2><div class="list pairs">${[['explain', 'What it all means', 'Every number with a picture, for any stock'], ['setups', 'All option setups', 'Every check, earnings trades and each limit'], ['lines', 'Average lines', 'Small charts of the 8 and 21-day crosses and the 200-week line'], ['sectors', 'Sectors', 'Which groups are strong now'], ['puts', 'Put finder', 'Compare puts to sell'], ['calendar', 'Calendar', 'Earnings and economic news'], ['add', 'My list', 'Add or remove stocks']].map(([k, a, b]) => `<button class="row-link" onclick="go('${k}')"><span><b>${a}</b><small>${b}</small></span><span>→</span></button>`).join('')}</div></div>`;
}
