// Earnings of the whole market: who reports in the next 10 trading days, and what the last reports did to the price (job/reports.py).
let earnAll = null, earnLoad = '', earnPart = 'soon', earnDay = '', earnShow = 10, earnSort = 'cap', earnPick = {billion:true}, earnLayout = 'calendar', earnFind = '';
const earnExpanded = new Set();
const EARN_PAGE = 10, EARN_PARTS = {done:'Reported', soon:'Coming up', later:'After that'};
const EARN_SORTS = {soon:{cap:'Biggest company', day:'By day', x:'Biggest expected move', u:'Biggest usual move'}, done:{cap:'Biggest company', day:'Newest first', mv:'Biggest real move', u:'Biggest usual move'}};
const WHEN = {b:'Before the open', d:'In the trading day', a:'After the close'}, whenWord = s => WHEN[s] || 'Time unknown';
const plusMinus = x => x == null ? '—' : `±${num(x)}%`;
const weekDay = d => new Date(d + 'T12:00Z').toLocaleDateString('en-US', {weekday:'short', timeZone:'UTC'});

// ---------- who is on the page ----------
const earnDays = (part = earnPart) => part === 'done' ? earnAll.back : earnAll.ahead.slice(...(part === 'soon' ? [0, 5] : [5, 10]));
const earnSlot = (d, list) => list.find(s => d <= s);                  // a report on a Saturday belongs to Monday
function earnRows(part = earnPart){
  const q = earnFind.trim().toUpperCase();
  const cut = earnAll.ahead[4], from = part === 'done' ? earnAll.done : earnAll.next;
  return Object.entries(from).filter(([t, e]) => scanList.rows[t] && (part === 'done' || (e.d <= cut) === (part === 'soon'))).map(([t, e]) => [t, e, scanList.rows[t]])
    .filter(([t, , r]) => (!q || t.includes(q) || r.n.toUpperCase().includes(q)) &&
      (!earnPick.billion || r.cap >= 1000) && (!earnPick.setups || starred(t) || hasSetup(r)) &&
      Object.entries(BEST_FILTERS).every(([k, [, f]]) => !earnPick[k] || f(r, t, earnPick[k])) && sizeFits(r, earnPick.size));
}
function earnSorted(){
  const list = earnDays(), key = EARN_SORTS[earnPart === 'done' ? 'done' : 'soon'][earnSort] ? earnSort : 'cap', time = e => e.d + ({b:1, d:2, a:3}[e.s] || 4);
  const by = {cap:() => 0, day:(a, b) => earnPart === 'done' ? time(b[1]).localeCompare(time(a[1])) : time(a[1]).localeCompare(time(b[1])), x:(a, b) => (b[1].x ?? -1) - (a[1].x ?? -1), u:(a, b) => (b[1].u ?? -1) - (a[1].u ?? -1), mv:(a, b) => Math.abs(b[1].mv ?? 0) - Math.abs(a[1].mv ?? 0)}[key];
  return earnRows().filter(([, e]) => !earnDay || earnSlot(e.d, list) === earnDay).sort((a, b) => starred(b[0]) - starred(a[0]) || (key === 'cap' ? hasSetup(b[2]) - hasSetup(a[2]) : 0) || by(a, b) || (b[2].cap ?? 0) - (a[2].cap ?? 0) || a[0].localeCompare(b[0]));
}

// ---------- small parts, also on the page of one stock ----------
// The last reports as bars, the oldest first: up is green, down is red.
function reportBars(moves){
  const v = [...moves].reverse(), top = Math.max(...v.map(x => Math.abs(x ?? 0)), 1);
  if (!v.some(x => x != null)) return '';
  return `<svg class="report-bars" viewBox="0 0 ${v.length * 11} 26" width="${v.length * 11}" height="26" role="img" aria-label="Moves after the last reports, oldest first: ${v.map(x => x == null ? 'not known' : pct(x)).join(', ')}"><path d="M0 13H${v.length * 11}" stroke="var(--line)"/>${v.map((x, i) => { const h = Math.max(1.5, Math.abs(x ?? 0) / top * 12); return x == null ? '' : `<rect x="${i * 11 + 1.5}" y="${x >= 0 ? 13 - h : 13}" width="8" height="${h.toFixed(1)}" rx="1.5" fill="var(--${x >= 0 ? 'up' : 'dn'})"><title>${pct(x)}</title></rect>`; }).join('')}</svg>`;
}
const beatWord = e => e.est == null || e.act == null ? ['No estimate', 'mute'] : e.act > e.est ? ['Beat', 'good'] : e.act < e.est ? ['Missed', 'bad'] : ['As expected', 'mute'];
function reportCard(E, r){
  const fact = (n, v, c = '') => `<div><dt>${n}</dt><dd class="${c}">${v}</dd></div>`, next = E?.next || (reportIn(r) == null ? null : {d:r.rep, s:r.rs, sure:r.sure}), n = next ? days(TODAY, next.d) : null;
  return `<h3>Earnings</h3><dl>${fact('Next report', next && n >= 0 ? `${shortDay(next.d)}<small>${n < 1 ? 'today' : n === 1 ? 'tomorrow' : `in ${n} days`}</small>` : 'Not known')}${next && n >= 0 ? fact('When', `${whenWord(next.s)}${next.sure ? '' : '<small>can change</small>'}`) : ''}${E?.x != null && n >= 0 ? fact('Options expect', `<b>${plusMinus(E.x)}</b>`) : ''}${E?.u != null ? fact('Usual move', `<b>${plusMinus(E.u)}</b>`) : ''}
    ${(E?.past || []).map(e => fact(`${shortDay(e.d)}, ${e.d.slice(0, 4)}`, `<span class="${beatWord(e)[1]}">${beatWord(e)[0]}</span> <b class="${tone(e.mv)}">${e.mv == null ? '—' : arrow(e.mv)}</b>`)).join('')}</dl>`;
}

// ---------- the page ----------
async function loadEarn(){
  earnLoad = 'load';
  try { const got = await window.__scan('_earn'); earnAll = got; earnLoad = got ? '' : 'none'; } catch { earnLoad = 'error'; }
  if (['earnings', 'home'].includes(cur)) render();
}
function earnWait(){
  if (earnLoad === 'none') return '<div class="card"><h2>No reports yet</h2><p>They come with the next evening update, after 4:35 PM ET.</p></div>';
  if (earnLoad === 'error') return '<div class="card"><p role="alert">Could not load the reports. Check your connection.</p><p><button class="primary" onclick="loadEarn();render()">Try again</button></p></div>';
  if (earnAll) return '';
  if (!earnLoad) loadEarn();
  return '<div class="card"><p>Loading the reports…</p></div>';
}
function setEarn(change){ change(); earnShow = EARN_PAGE; render(); }
function pickEarn(k, v){ if (v) earnPick[k] = v; else delete earnPick[k]; earnShow = EARN_PAGE; render(); }
function openFrom(from, t){ scanQueue = queueFor(from); scanFrom = from; go('scan:' + t); scrollTo(0, 0); }
function earnRow([t, e, r], i){
  const done = earnPart === 'done', [word, color] = done ? beatWord(e) : [];
  const moves = done ? [] : e.last || [];
  return `<tr data-t="${t}" onclick="openFrom('earn','${t}')"><td><span class="best-name"><i>${i + 1}</i><span><button class="link" aria-label="Open ${esc(t)}">${esc(t)}</button>${starred(t) ? ' <i class="starred">★</i>' : ''}<small title="${esc(r.n)}">${esc(r.n)}</small></span></span></td>
    <td class="c-when"><b>${weekDay(e.d)}, ${shortDay(e.d)}</b><small>${whenWord(e.s)}${done || e.sure ? '' : '<span class="c-sure">, can change</span>'}</small></td>
    ${done ? `<td class="c-got"><b class="${color}">${word}</b><small>${e.act == null ? '' : num(e.act, 2)}${e.est == null ? '' : `, expected ${num(e.est, 2)}`}</small></td>
    <td class="c-mv ${tone(e.mv)}">${e.mv == null ? `<span class="mute">—</span><small>${e.s && e.d >= earnAll.asof ? 'Next close' : 'Time unknown'}</small>` : `<b>${bigMove(e.mv)}</b>`}</td>
    <td class="c-x">${plusMinus(e.x)}${e.x != null && e.mv != null ? `<small>${Math.abs(e.mv) > e.x ? 'It moved more' : 'It moved less'}</small>` : ''}</td>
    <td class="c-u">${plusMinus(e.u)}</td>` : `<td class="c-price">$${f2(r.p)}<small class="day ${tone(dailyChange(r))}">${arrow(dailyChange(r))}</small></td>
    <td class="c-cap">${cash(r.cap)}</td>
    <td class="c-x">${e.x == null ? '<span class="mute">—</span>' : `<b>${plusMinus(e.x)}</b><small>${e.xd === earnAll.asof ? `by ${shortDay(e.xe)}` : `price of ${shortDay(e.xd)}`}</small>`}</td>
    <td class="c-u"><span class="usual">${reportBars(moves)}<span>${plusMinus(e.u)}</span></span></td>`}
    <td class="c-now"><div class="market-tags">${setupBadges(r) || '—'}</div><small>${businessLabel(t,r)}</small></td></tr>`;
}
function earnTable(){
  const rows = earnSorted(), done = earnPart === 'done', shown = Math.min(earnShow, rows.length);
  if (!rows.length) return `<section class="card best-table"><p class="best-none">${Object.keys(earnRows()).length ? 'No report on this day' : 'No report'} with these filters. <button class="link" onclick="setEarn(()=>{earnPick={};earnDay='';earnFind=''})">Show all reports</button></p></section>`;
  const heads = done ? [['c-when', 'Reported'], ['c-got', 'Profit per share'], ['c-mv', 'Price moved'], ['c-x', 'Options expected'], ['c-u', 'Usual move']] : [['c-when', 'Reports on'], ['c-price', 'Price'], ['c-cap', 'Size'], ['c-x', 'Options expect'], ['c-u', 'Last 4 and usual move']];
  return `<section class="card stock-table easy best-table earn-table ${done ? 'is-done' : ''}" id="earn-table"><table aria-label="Reports"><thead><tr><th>Stock</th>${heads.map(([c, n]) => `<th class="${c}">${n}</th>`).join('')}<th class="c-now">Now</th></tr></thead><tbody>${rows.slice(0, earnShow).map(earnRow).join('')}</tbody></table>${moreButton('earnShow', shown, rows.length)}</section>`;
}
function earnGrid(){
  const list = earnDays(), rows = earnSorted(), done = earnPart === 'done';
  const item = ([t,e,r]) => {
    const move = done ? e.mv == null ? e.s ? 'Move pending' : 'Move unavailable' : `Moved <b class="${tone(e.mv)}">${rankPct(e.mv)}</b>` : '';
    const expected = e.x == null ? '' : `${done ? 'Expected' : 'Options'} ${plusMinus(e.x)}${e.xd && e.xd !== earnAll.asof ? ' on '+shortDay(e.xd) : ''}`;
    const tags = setupBadges(r);
    return `<div class="report-cell"><div class="report-top"><button class="link" onclick="openFrom('earn','${t}')">${esc(t)}</button><span>${cash(r.cap)}</span>${starButton(t)}</div>
      <button class="report-body" onclick="openFrom('earn','${t}')" aria-label="Open ${t} report and company">
        <span>${esc(r.n)}</span>
        ${e.d !== earnSlot(e.d,list) ? `<small>Report date · ${shortDay(e.d)}</small>` : ''}
        ${done ? `<small>${whenWord(e.s)}</small>` : ''}${tags ? `<span class="market-tags">${tags}</span>` : ''}
        ${move || expected ? `<span>${[move,expected].filter(Boolean).join(' · ')}</span>` : ''}
        ${done ? `<span class="${beatWord(e)[1]}">${beatWord(e)[0]}</span>` : !e.sure ? '<small>Estimated date</small>' : ''}
        ${e.u != null ? `<small>Usual move ${plusMinus(e.u)}</small>` : ''}
        <small>${businessLabel(t,r)}</small>
      </button></div>`;
  };
  const day = d => {
    const mine = rows.filter(([,e])=>earnSlot(e.d,list) === d);
    const header = `<div class="report-head"><b>${weekDay(d)} · ${shortDay(d)}</b><b>${mine.length}</b></div>`;
    const parts = done ? [['done','Reported']] : Object.entries({...WHEN,unknown:'Time not announced'});
    const sections = parts.map(([part,label]) => {
      const grouped = mine.filter(([,e])=>done || (WHEN[e.s] ? e.s : 'unknown') === part);
      if (!grouped.length) return '';
      const key = earnPart+d+part, expanded = earnExpanded.has(key);
      return `<section><h3>${label}</h3>${grouped.slice(0,expanded ? undefined : 5).map(item).join('')}
        ${grouped.length > 5 ? `<button class="rank-more" aria-expanded="${expanded}" onclick="toggleReports('${key}')">${expanded ? 'Show less' : 'Show all ('+grouped.length+')'}</button>` : ''}</section>`;
    }).join('');
    return `<article class="report-day ${d===TODAY?'today':''}">${header}${sections || '<p class="rank-empty">No reports</p>'}</article>`;
  };
  return `<div class="report-grid">${list.map(day).join('')}</div>`;
}
function toggleReports(key){
  if (earnExpanded.has(key)) earnExpanded.delete(key); else earnExpanded.add(key);
  render();
}
function earnResults(){
  const rows = earnRows();
  const summary = `<p class="rank-dates" role="status"><b>${rows.length}</b> ${rows.length === 1 ? 'company' : 'companies'} · <b>${rows.filter(([, ,r])=>hasSetup(r)).length}</b> on the scanners · <b>${rows.filter(([t])=>starred(t)).length}</b> starred · Yahoo calendar · Updated ${niceDay(earnAll.asof)}, ${earnAll.asof.slice(0,4)}</p>`;
  return summary + (earnLayout === 'calendar' ? earnGrid() : earnTable());
}
function searchReports(value){
  earnFind=value; earnShow=EARN_PAGE;
  const panel=$('#report-results');
  panel.innerHTML=earnResults(); prepareControls(panel);
}
function earnPage(){
  const top = body => `<div class="col full stocks-page scan-page best-page earn-page"><div class="st-top"><h1>Earnings</h1>${stockSwitch('earnings')}</div>${body}</div>`, wait = scanWait() || earnWait();
  if (wait) return top(wait);
  const done = earnPart === 'done', sorts = EARN_SORTS[done ? 'done' : 'soon'];
  const chip = (k,n) => `<button aria-pressed="${!!earnPick[k]}" class="${earnPick[k] ? 'on' : ''}" onclick="pickEarn('${k}',${!earnPick[k]})">${n}</button>`;
  return top(`<div class="st-top rank-toolbar"><div class="market-segment" role="group" aria-label="Time">${Object.entries(EARN_PARTS).map(([k,n]) => `<button aria-pressed="${k===earnPart}" onclick="setEarn(()=>{earnPart='${k}';earnDay='';earnSort='cap'})">${n}</button>`).join('')}</div>
    <input class="field sc-find" type="search" id="earn-search" placeholder="Find a ticker or company" aria-label="Find a ticker or company" value="${esc(earnFind)}" oninput="searchReports(this.value)"></div>
    <div class="sc-chips market-tools">${chip('billion','$1B and up')}${chip('setups','Setups and stars')}${chip('easy','Easy to trade')}${chip('now','Breakout now')}${starPick(earnPick.star, "pickEarn('star',%)")}
    <select class="field" id="earn-size" aria-label="Company size or index" onchange="pickEarn('size',this.value)">${sizeOptions(earnPick.size)}</select>
    <select class="field" aria-label="Sort reports" id="earn-sort" onchange="setEarn(()=>earnSort=this.value)">${Object.entries(sorts).map(([k,n])=>`<option value="${k}" ${k===earnSort?'selected':''}>${n}</option>`).join('')}</select>
    <div class="market-segment" role="group" aria-label="Earnings layout">${['calendar','table'].map(k=>`<button aria-pressed="${k===earnLayout}" onclick="setEarn(()=>earnLayout='${k}')">${k==='calendar'?'Calendar':'Table'}</button>`).join('')}</div>
    <button class="link" onclick="setEarn(()=>{earnPick={};earnFind='';earnDay=''})">Clear filters</button></div>
    ${earnAll.asof !== scanList.asof ? `<p role="alert">Earnings are from ${niceDay(earnAll.asof)}. Prices and setups are from ${niceDay(scanList.asof)}.</p>` : ''}
    <div id="report-results">${earnResults()}</div>
    <details class="card fold" id="earn-help"><summary>What this means</summary>
      <p>Coming up and After that each cover five trading days. Reported covers the last five. Dates come from Yahoo and can change. The default includes companies worth at least $1 billion, with stars and setups first in each session.</p>
      <p>A report shows how much a company sold and earned in 3 months. The price can jump on that day, so look here before you buy. This is not a list to buy.</p>
      <p><b>Options expect</b> is what a call plus a put costs now. It shows how far traders think the price can move until that day, up or down. It never says which way. You see it for reports in the next 6 trading days, when options have good prices.</p>
      <p><b>Usual move</b> is the average move after the last 4 reports. The bars show each one. Green went up, red went down.</p>
      <p><b>Price moved</b> goes from the last close before the report to the first close after it.</p>
      <p><b>Beat</b> means the profit per share was higher than analysts expected. A stock can still fall after that.</p>
      <p><b>Can change</b> means the company has not confirmed the day. Look at the company's own page before you trade. Your stars come first. Dates and results come from Yahoo, option prices from Alpaca. Close of ${niceDay(earnAll.asof)}.</p></details>`);
}
