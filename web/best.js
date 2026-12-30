// Best stocks and groups: what moved the most in 1 week, 1 month and 1 year, in the whole market. Same list as scan.js.
let bestTime = 'mo', bestSide = 'up', bestGroup = '', bestShow = 10, groupShow = 10, bestPick = {easy:true};
const BEST_TIMES = {wk:'1 week', mo:'1 month', yr:'1 year'}, MIN_GROUP = 5, BEST_PAGE = 10;
const groupWord = s => (s || '').replace(/\s*—\s*/g, ', ');           // Yahoo writes some names with a long dash
const middle = v => { const s = [...v].sort((a, b) => a - b), n = s.length >> 1; return s.length % 2 ? s[n] : (s[n - 1] + s[n]) / 2; };

// ---------- groups ----------
// The move of a group is the move of its middle stock, so one wild stock cannot carry a whole group.
let groupCache = null;
function groupRows(){
  if (groupCache?.of === scanList) return groupCache.rows;
  const all = {}, rows = [];
  for (const r of Object.values(scanList.rows)) if (r.ind) (all[r.ind] ||= []).push(r);
  for (const [name, list] of Object.entries(all)){
    const g = {name, n:list.length, up:{}, of:{}};
    for (const k in BEST_TIMES){ const v = list.map(r => r[k]).filter(x => x != null); g.of[k] = v.length; g[k] = v.length >= MIN_GROUP ? middle(v) : null; g.up[k] = v.filter(x => x > 0).length; }
    if (g.wk != null) rows.push(g);
  }
  // In the best (or the weakest) fifth of all groups in every one of the three times.
  const cut = Math.round(rows.length / 5), place = {};
  for (const k in BEST_TIMES) place[k] = rows.filter(g => g[k] != null).sort((a, b) => b[k] - a[k]);
  for (const g of rows) g.all = Object.values(place).every(p => p.indexOf(g) >= 0 && p.indexOf(g) < cut) ? 'up' : Object.values(place).every(p => p.indexOf(g) >= p.length - cut) ? 'down' : '';
  groupCache = {of:scanList, rows};
  return rows;
}
const bySide = (a, b) => bestSide === 'up' ? b - a : a - b;
const sortedGroups = () => groupRows().filter(g => g[bestTime] != null).sort((a, b) => bySide(a[bestTime], b[bestTime]) || a.name.localeCompare(b.name));

// ---------- stocks ----------
// What the price does at its levels now, in days. The first one that fits.
const BEST_NOW = {conf:['Confirmed', 'good'], broke:['Broke out', 'good'], down:['Broke support', 'bad'], near:['Near a breakout', 'level'], fail:['Failed', 'bad'], sup:['On support', 'mid']};
const bestNow = r => Object.keys(BEST_NOW).find(k => SCAN_TABS[k][2](r.D));
const BEST_FILTERS = {easy:['Easy to trade', r => r.dv >= 20], now:['Breakout now', r => ['conf', 'broke', 'near'].includes(bestNow(r))], star:['★ My stars', (r, t) => starred(t)]};
function bestStocks(){
  const s = SIZE_NAMES[bestPick.size];
  return Object.entries(scanList.rows).filter(([t, r]) => r[bestTime] != null && (!bestGroup || r.ind === bestGroup) && Object.entries(BEST_FILTERS).every(([k, [, f]]) => !bestPick[k] || f(r, t)) && (!s || (r.cap ?? 0) >= s[1] && (r.cap ?? 0) < s[2]))
    .sort((a, b) => bySide(a[1][bestTime], b[1][bestTime]) || a[0].localeCompare(b[0]));
}

// ---------- the page ----------
function setBest(change){ change(); bestShow = groupShow = BEST_PAGE; render(); }
function pickBest(k, v){ if (v) bestPick[k] = v; else delete bestPick[k]; bestShow = BEST_PAGE; render(); }
function pickGroup(name){
  bestGroup = bestGroup === name ? '' : name; bestShow = BEST_PAGE; render();
  if (bestGroup && innerWidth < 1000) scrollBy(0, $('#best-stocks').getBoundingClientRect().top - $('header').offsetHeight - 10);     // on a phone the stocks are under the groups
}
const openBest = t => { scanFrom = 'best'; go('scan:' + t); };
const bigMove = x => x == null || Math.abs(x) < 100 ? arrow(x) : `${x > 0 ? '▲' : '▼'} ${Math.round(Math.abs(x)).toLocaleString('en-US')}%`;
const moveCells = (x, top) => Object.keys(BEST_TIMES).map(k => `<td class="c-${k} ${tone(x[k])} ${k === bestTime ? 'is-time' : ''}">${bigMove(x[k])}${k === bestTime && x[k] != null ? `<i class="bar" aria-hidden="true"><i style="width:${Math.max(2, Math.min(100, Math.abs(x[k]) / top * 100)).toFixed(0)}%"></i></i>` : ''}</td>`).join('');
const timeHeads = () => Object.entries(BEST_TIMES).map(([k, n]) => `<th class="c-${k} ${k === bestTime ? 'is-time' : ''}" ${k === bestTime ? `aria-sort="${bestSide === 'up' ? 'descending' : 'ascending'}"` : ''}><button onclick="setBest(()=>bestTime='${k}')">${n}</button></th>`).join('');
const moreButton = (name, shown, all) => all > shown ? `<p class="best-more"><button class="link" onclick="${name}+=BEST_PAGE*2;render()">Show ${Math.min(all - shown, BEST_PAGE * 2)} more</button> <span class="mute small">${shown} of ${all.toLocaleString('en-US')}</span></p>` : '';
function groupTable(){
  const rows = sortedGroups(), top = Math.max(...rows.slice(0, 1).map(g => Math.abs(g[bestTime])), .1);
  return `<section class="card stock-table easy best-table" id="best-groups"><div class="best-head"><h2>${bestSide === 'up' ? 'Strongest' : 'Weakest'} groups</h2><p class="mute small">Tap a group to see its stocks.</p></div>
    <table aria-label="Groups"><thead><tr><th>Group</th>${timeHeads()}</tr></thead><tbody>${rows.slice(0, groupShow).map((g, i) => `<tr class="${g.name === bestGroup ? 'is-picked' : ''}" data-g="${esc(g.name)}" onclick="pickGroup(this.dataset.g)"><td><span class="best-name"><i>${i + 1}</i><span><button class="link" title="${esc(groupWord(g.name))}" aria-pressed="${g.name === bestGroup}">${esc(groupWord(g.name))}</button><small>${g.up[bestTime]} of ${g.of[bestTime]} went up${g.all ? ` <b class="${g.all === 'up' ? 'good' : 'bad'}">${g.all === 'up' ? 'Strong' : 'Weak'} in all 3</b>` : ''}</small></span></span></td>${moveCells(g, top)}</tr>`).join('')}</tbody></table>${moreButton('groupShow', Math.min(groupShow, rows.length), rows.length)}</section>`;
}
function bestTable(){
  const rows = bestStocks(), top = Math.max(...rows.slice(0, 1).map(([, r]) => Math.abs(r[bestTime])), .1), chip = k => `<button class="${bestPick[k] ? 'on' : ''}" aria-pressed="${!!bestPick[k]}" onclick="pickBest('${k}',${!bestPick[k]})">${BEST_FILTERS[k][0]}</button>`;
  const row = ([t, r], i) => { const now = bestNow(r), warn = scanWarn(r, 'D')[0]; return `<tr data-t="${t}" onclick="openBest('${t}')"><td><span class="best-name"><i>${i + 1}</i><span><button class="link" aria-label="Open ${esc(t)}">${esc(t)}</button>${starred(t) ? ' <i class="starred">★</i>' : ''}<small title="${esc(r.n)}">${esc(r.n)}</small></span></span></td>
      <td class="c-price">$${f2(r.p)}</td>${moveCells(r, top)}<td class="c-now">${now ? `<span class="trend ${BEST_NOW[now][1]}" title="${SCAN_TABS[now][1]()}">${BEST_NOW[now][0]}</span>` : '<span class="mute">—</span>'}${warn ? `<small title="${warn[1]}">${warn[0]}</small>` : ''}</td></tr>`; };
  return `<section class="card stock-table easy best-table" id="best-stocks"><div class="best-head"><h2>${bestSide === 'up' ? 'Strongest' : 'Weakest'} stocks</h2>${bestGroup ? `<button class="best-group" onclick="pickGroup('')" aria-label="Show all groups again">${esc(groupWord(bestGroup))} <span aria-hidden="true">✕</span></button>` : ''}
      <div class="sc-chips">${Object.keys(BEST_FILTERS).map(chip).join('')}<select class="field" id="best-size" aria-label="Company size" onchange="pickBest('size',this.value)"><option value="">Any size</option>${Object.entries(SIZE_NAMES).map(([k, [n]]) => `<option value="${k}" ${bestPick.size === k ? 'selected' : ''}>${n}</option>`).join('')}</select></div></div>
    ${rows.length ? `<table aria-label="Stocks"><thead><tr><th>Stock</th><th class="c-price">Price</th>${timeHeads()}<th class="c-now">Now</th></tr></thead><tbody>${rows.slice(0, bestShow).map(row).join('')}</tbody></table>${moreButton('bestShow', Math.min(bestShow, rows.length), rows.length)}` : `<p class="best-none">No stock fits. <button class="link" onclick="setBest(()=>bestPick={})">Clear the filters</button></p>`}</section>`;
}
function bestPage(){
  const top = body => `<div class="col full stocks-page scan-page best-page"><div class="st-top"><h1>Best stocks and groups</h1>${stockSwitch('best')}</div>${body}</div>`, wait = scanWait();
  if (wait) return top(wait);
  const all = Object.values(scanList.rows).map(r => r[bestTime]).filter(x => x != null), up = all.filter(x => x > 0).length, from = scanList.from?.[bestTime], spy = scanList.spy[bestTime], day = d => shortDay(d) + (bestTime === 'yr' ? ', ' + d.slice(0, 4) : '');
  const pick = (name, now, list, set) => `<span role="group" aria-label="${name}">${Object.entries(list).map(([k, n]) => `<button class="${k === now ? 'on' : ''}" aria-pressed="${k === now}" onclick="setBest(()=>${set}='${k}')">${n}</button>`).join('')}</span>`;
  return top(`<div class="st-top best-bar"><div class="sc-chips st-view">${pick('Time', bestTime, BEST_TIMES, 'bestTime')}${pick('Which end', bestSide, {up:'Strongest', down:'Weakest'}, 'bestSide')}</div>
      <p>The market (SPY) <b class="${tone(spy)}">${arrow(spy)}</b>. <b>${Math.round(up / all.length * 100)}%</b> of ${all.length.toLocaleString('en-US')} stocks went up. <span class="mute">${from ? `${day(from)} to ${day(scanList.asof)}.` : `Close of ${niceDay(scanList.asof)}.`}</span></p></div>
    <div class="best-two">${groupTable()}${bestTable()}</div>
    <details class="card fold" id="best-help"><summary>What this means</summary>
      <p>This shows what already happened. It is not a list to buy. <b>We have not tested if the strongest stocks keep going up.</b> After a big move a stock can fall fast.</p>
      <p><b>A group</b> is a line of business, like ships or banks. Its number is the move of the stock in the middle of the group. Groups with fewer than ${MIN_GROUP} stocks are left out.</p>
      <p><b>Strong in all 3</b> means the group is in the best fifth of all groups in 1 week, 1 month and 1 year.</p>
      <p><b>Now</b> shows where the price stands on the daily chart. <b>Breakout now</b> keeps the stocks that are near a breakout, broke out or confirmed.</p>
      <p>Dividends are not counted. A stock younger than a year has no 1 year number. A stock that almost nobody traded a year ago has none too.</p></details>`);
}
