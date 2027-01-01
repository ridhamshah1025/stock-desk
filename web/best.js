// Market leaders. Calendar returns and rolling returns use different bases.
let bestTime = 'day', bestPick = {}, bestExpanded = new Set();
const BEST_TIMES = {day:'Today', wtd:'This week', mtd:'This month', ytd:'This year'};
const BEST_PAGE = 10, MIN_GROUP = 3;
const groupWord = s => (s || '').replace(/\s*—\s*/g, ', ');
const middle = v => { const s = [...v].sort((a, b) => a - b), n = s.length >> 1; return s.length % 2 ? s[n] : (s[n - 1] + s[n]) / 2; };
const bigMove = x => x == null || Math.abs(x) < 100 ? arrow(x) : `${x > 0 ? '▲' : '▼'} ${Math.round(Math.abs(x)).toLocaleString('en-US')}%`;
const moreButton = (name, shown, all) => all > shown ? `<p class="best-more"><button class="link" onclick="${name}+=BEST_PAGE*2;render()">Show ${Math.min(all - shown, BEST_PAGE * 2)} more</button> <span class="mute small">${shown} of ${all.toLocaleString('en-US')}</span></p>` : '';
const BEST_NOW = {conf:['Confirmed', 'good'], broke:['Broke out', 'good'], down:['Broke down', 'bad'], broken:['Broken confirmed', 'bad'], near:['Breakout Watch', 'level'], fail:['Failed', 'bad'], sup:['Falling Knife Watch', 'mid']};
const bestNow = (r, f = 'D') => Object.keys(BEST_NOW).find(k => SCAN_TABS[k][2](r[f]));
const BEST_FILTERS = {easy:['Easy to trade', r => r.dv >= 20], now:['Breakout now', r => MARKET_STAGES.scan.slice(0,3).some(k => SCAN_TABS[k][2](r.D))], star:['★ My stars', (r, t, list) => inStars(t, list)]};
const hasSetup = r => !r.themeOnly && !!(bestNow(r) || bestNow(r, 'W'));
function setupBadges(r, full = false){
  return ['D','W'].map(f => {
    const stages = full ? Object.keys(BEST_NOW).filter(k => SCAN_TABS[k][2](r[f])) : [bestNow(r,f)].filter(Boolean);
    return stages.map(k => `<span class="market-tag ${BEST_NOW[k][1]}">${BEST_NOW[k][0]} · ${f === 'D' ? 'Daily' : 'Weekly'}</span>`).join('');
  }).join('');
}

const themeMembers = Object.entries(MARKET_THEMES).map(([name, tickers]) => [name, new Set(tickers.split(' '))]);
const marketSector = r => ({'Consumer Cyclical':'Consumer Discretionary','Consumer Defensive':'Consumer Staples','Financial Services':'Financials','Basic Materials':'Materials',Healthcare:'Health Care'})[r.sec] || r.sec;
const isBest = key => key === 'best' || /^best:(theme|sector|industry|groups|members):/.test(key);
const bestRoute = (kind, name = '') => `best:${kind}:${encodeURIComponent(name)}`;
const rankMove = r => r.period ? r.period[bestTime] : bestTime === 'day' ? r.day : null;
// Retain full precision for sorting. Use basis points for breadth and the displayed change.
const basisPoints = n => Math.sign(n) * Math.round(Math.abs(n) * 100);
const dailyChange = r => r.period ? (r.period.day == null ? null : basisPoints(r.period.day) / 100) : r.day;
const rankUp = s => basisPoints(s.move) > 0;
const rankPct = n => {
  if (n == null) return '—';
  const change = basisPoints(n) / 100;
  if (Math.abs(change) < .05) return '0.0%';
  const figure = Number(change.toFixed(1)).toLocaleString('en-US',{minimumFractionDigits:1, maximumFractionDigits:1});
  return (change > 0 ? '+' : '') + figure + '%';
};
const rankOrder = (a, b) => b.move - a.move || a.name.localeCompare(b.name);
function groupRanks(stocks, kind){
  const groups = new Map();
  for (const s of stocks){
    const keys = kind === 'theme' ? themeMembers.filter(([,members]) => members.has(s.name)).map(([name]) => name)
      : [kind === 'sector' ? marketSector(s.r) : s.r.ind];
    for (const name of keys) if (name){
      if (!groups.has(name)) groups.set(name, []);
      groups.get(name).push(s);
    }
  }
  return [...groups].map(([name, rows]) => ({
    name, kind, rows, move:rows.length < MIN_GROUP ? null : middle(rows.map(s => s.move)),
    up:rows.filter(rankUp).length, setups:rows.filter(s => hasSetup(s.r)).length
  })).sort((a,b) => (a.move == null) - (b.move == null) || rankOrder(a,b));
}

function rankRow(item, index, full = false, worst = false, top = 1){
  const {name, r, kind, rows, move, up, setups} = item;
  const action = r ? "openFrom('best',this.dataset.name)" : "go(bestRoute(this.dataset.kind,this.dataset.name))";
  const note = r ? r.n : `${kind === 'theme' ? (worst ? rows.slice(-2).reverse() : rows.slice(0,2)).map(s => s.name).join(', ') + ' · ' : ''}${up} of ${rows.length} up`;
  const tags = r?.themeOnly ? '<span class="market-tag mid">Theme only</span>' : r ? setupBadges(r,true) : '';
  const color = tone(move == null ? null : basisPoints(move)), score = r ? businessLabel(name,r) : '';
  if (full){
    const facts = r ? [`$${f2(r.p)}`, cash(r.cap), score, `${r.ok.length}/6<i> chart signs</i>`] : [`${Math.round(up / rows.length * 100)}%<i> up</i>`, `${rows.length}<i> stocks</i>`, `${setups}<i> setups</i>`];
    return `<button class="rank-row wide ${r ? 'of-stocks' : 'of-groups'}" data-name="${esc(name)}" data-kind="${kind || 'stock'}" onclick="${action}"><span class="rank-num">${move == null ? '–' : index + 1}</span>
      <span class="rank-main"><b>${esc(groupWord(name))}${r && starred(name) ? ' ★' : ''}</b>${r ? ` <small>${esc(r.n)}</small>` : ''}</span>
      ${r ? '' : `<span class="rank-bar" aria-hidden="true">${move == null ? '' : `<i class="${color}" style="${move < 0 ? 'right' : 'left'}:50%;width:${(Math.abs(move) / top * 50).toFixed(1)}%"></i>`}</span>`}
      <b class="rank-return ${color}">${rankPct(move)}</b><span class="rank-facts">${facts.map(x => `<span>${x}</span>`).join('')}</span>${r ? `<span class="market-tags">${tags}</span>` : ''}</button>`;
  }
  return `<button class="rank-row" data-name="${esc(name)}" data-kind="${kind || 'stock'}" onclick="${action}">
    <span class="rank-num">${move == null ? '–' : index + 1}</span>
    <span class="rank-main"><b>${esc(groupWord(name))}${r && starred(name) ? ' ★' : ''}</b> <small>${esc(note)}${r?.business || DATA[name]?.co ? ' · ' + score : ''}</small></span>
    <b class="rank-return ${tone(move == null ? null : basisPoints(move))}" title="${move == null ? 'Unranked' : move.toFixed(4) + '%'}">${rankPct(move)}</b>${tags ? `<span class="market-tags">${tags}</span>` : ''}</button>`;
}
function expandRanks(key){
  if (bestExpanded.has(key)) bestExpanded.delete(key); else bestExpanded.add(key);
  render();
}
// Focus lists narrow what is displayed without changing the market's ranks or medians.
const rankVisible = item => !bestPick.star || (item.r ? inStars(item.name,bestPick.star) : item.rows.some(rankVisible));
function bestPanel(key, title, subtitle, ordered, worst, stocks = false){
  const split = Math.ceil(ordered.length/2);
  const ranked = worst ? ordered.slice(split).reverse() : ordered.slice(0,split);
  const items = ranked.map((item,i)=>({item,i})).filter(({item})=>rankVisible(item)).slice(0,stocks ? 50 : undefined);
  const n = items.length;
  const open = bestExpanded.has(key);
  return `<section class="rank-panel" id="best-${key}"><div class="rank-head"><h2>${title}</h2><small>${subtitle}</small></div>
    ${items.slice(0, open ? n : BEST_PAGE).map(({item,i}) => rankRow(item,i,false,worst)).join('') || '<p class="rank-empty">No qualifying results.</p>'}
    ${n > BEST_PAGE ? `<button class="rank-more" aria-expanded="${open}" onclick="expandRanks('${key}')">${open ? 'Show less' : 'Show more (' + n + ')'}</button>` : ''}</section>`;
}
function rankingUniverse(all){
  const index = bestPick.size?.startsWith('ix') ? INDEX_NAMES[bestPick.size.slice(2)] : null;
  const leaders = bestPick.universe || index ? all : all.filter(s => sizeFits(s.r,'ix5'));
  const scope = index || (bestPick.universe ? 'US' : 'S&P 500');
  return {leaders, scope};
}
function marketRanks({leaders,scope}, themeStocks){
  const grouped = arr => arr.filter(g => g.move != null);
  const themes = grouped(groupRanks(themeStocks,'theme')), sectors = grouped(groupRanks(leaders,'sector'));
  return `<div class="rank-board">${[false,true].map(worst => {
    const title = worst ? 'Worst' : 'Best', id = worst ? 'worst-' : '';
    return bestPanel(id+'stocks',title+' stocks',scope+' stocks by price change',leaders,worst,true)
      + bestPanel(id+'themes',title+' themes','Median change of eligible members',themes,worst)
      + bestPanel(id+'sectors',title+' sectors','Median change for '+scope+' stocks',sectors,worst);
  }).join('')}</div>
  <button class="link all-groups" onclick="go(bestRoute('groups'))">All industry groups →</button>`;
}
function rankDetail(all){
  const [,kind, raw] = cur.split(':');
  let name;
  try { name = decodeURIComponent(raw); } catch { name = ''; }
  const groups = kind === 'groups' || kind === 'sector';
  const selected = kind === 'theme' ? themeMembers.find(([key]) => key === name)?.[1] : null;
  const missing = selected ? [...selected].filter(t => !scanList.rows[t] || !Number.isFinite(rankMove(scanList.rows[t]))) : [];
  const members = all.filter(s => selected ? selected.has(s.name) : kind === 'industry' ? s.r.ind === name : kind === 'groups' || marketSector(s.r) === name);
  const title = kind === 'groups' ? 'All industry groups' : groupWord(name);
  const items = groups ? groupRanks(members, 'industry') : members;
  const active = items.map((item,i) => ({item,i})).filter(({item}) => rankVisible(item) && (!bestPick.setups || (groups ? item.setups : hasSetup(item.r))));
  const key = cur, open = bestExpanded.has(key);
  let unranked = false;
  const top = Math.max(...items.map(x => Math.abs(x.move ?? 0)), .01), home = kind === 'industry' && members[0] ? marketSector(members[0].r) : '';
  const cols = groups ? ['#', 'Group', 'Median move', 'Median', 'Up', 'Stocks', 'Setups'] : ['#', 'Stock', BEST_TIMES[bestTime], 'Price', 'Size', 'Company', 'Chart signs', 'On the scanners'];
  return `<section class="rank-panel rank-detail"><div class="rank-head"><button class="link" onclick="go('best')">← Best and worst</button>${home ? ` <span class="mute">›</span> <button class="link" data-sector="${esc(home)}" onclick="go(bestRoute('sector',this.dataset.sector))">${esc(home)}</button>` : ''}
    <h2>${esc(title)}${kind === 'sector' ? ' industries' : ''}</h2>
    <small>${selected ? members.length + ' of ' + selected.size + ' members eligible' : members.length + ' stocks'} · ${members.filter(rankUp).length} up · ${members.filter(s=>hasSetup(s.r)).length} on the scanners${!groups && members.length >= MIN_GROUP ? ' · Median ' + rankPct(middle(members.map(s=>s.move))) : ''}</small>
    ${missing.length ? `<small>Outside this scan or missing a close for this period · ${esc(missing.join(', '))}</small>` : ''}
    <div class="sc-chips">${kind === 'sector' || kind === 'members' ? `<button data-sector="${esc(name)}" onclick="go(bestRoute('${groups ? 'members' : 'sector'}',this.dataset.sector))">${groups ? 'All sector stocks' : 'Sector industries'}</button>` : ''}
    <button aria-pressed="${!!bestPick.setups}" class="${bestPick.setups ? 'on' : ''}" onclick="bestPick.setups=!bestPick.setups;render()">Setups only</button></div></div>
    ${active.length ? `<div class="rank-cols wide ${groups ? 'of-groups' : 'of-stocks'}" aria-hidden="true">${cols.map(c => `<span>${c}</span>`).join('')}</div>` : ''}
    ${active.slice(0, open ? undefined : 30).map(({item,i}) => {
      const label = !unranked && item.move == null; unranked ||= label;
      return (label ? '<p class="rank-empty">Fewer than three stocks · unranked</p>' : '') + rankRow(item,i,true,false,top);
    }).join('') || '<p class="rank-empty">No stocks match these filters.</p>'}
    ${active.length > 30 ? `<button class="rank-more" onclick="expandRanks(cur)">${open ? 'Show less' : 'Show all ('+active.length+')'}</button>` : ''}</section>`;
}
function pickBest(k,v){
  if (v) bestPick[k] = v; else delete bestPick[k];
  bestExpanded.clear(); render();
}
function bestPage(){
  const top = body => `<div class="col full stocks-page scan-page best-page"><div class="st-top"><h1>Best and worst</h1>${stockSwitch('best')}</div>${body}</div>`;
  const wait = scanWait();
  if (wait) return top(wait);
  const hasPeriods = !!scanList.periodFrom;
  if (!hasPeriods) bestTime = 'day';
  const base = scanList.periodFrom?.[bestTime], benchmark = scanList.spy?.period?.[bestTime];
  const eligible = Object.entries(scanList.rows).filter(([,r]) => Number.isFinite(rankMove(r))
    && (!bestPick.now || (!r.themeOnly && BEST_FILTERS.now[1](r))) && sizeFits(r,bestPick.size))
    .map(([name,r]) => ({name,r,move:rankMove(r)})).sort(rankOrder);
  const liquid = eligible.filter(s => BEST_FILTERS.easy[1](s.r));
  const themeStocks = bestPick.volume === 'liquid' ? liquid : eligible;
  const all = cur.startsWith('best:theme:') ? themeStocks :
    (bestPick.volume === 'all' ? eligible : liquid).filter(s => !s.r.themeOnly);
  const universe = cur === 'best' ? rankingUniverse(all) : null;
  const breadth = universe ? ` · ${universe.leaders.filter(rankUp).length.toLocaleString('en-US')} of ${universe.leaders.length.toLocaleString('en-US')} eligible ${esc(universe.scope)} stocks up` : '';
  const toggle = (k,n) => `<button aria-pressed="${!!bestPick[k]}" class="${bestPick[k] ? 'on' : ''}" onclick="pickBest('${k}',${!bestPick[k]})">${n}</button>`;
  const stamp = d => niceDay(d) + ', ' + d.slice(0,4);
  const focused = bestPick.star ? ' · Showing stars at their original ranks' : '';
  return top(`<div class="st-top rank-toolbar">${scanSearch()}<div class="market-segment" role="group" aria-label="Period">
    ${Object.entries(BEST_TIMES).map(([key,label]) => `<button aria-pressed="${bestTime === key}" ${!hasPeriods && key !== 'day' ? 'disabled' : ''} onclick="bestTime='${key}';bestExpanded.clear();render()">${label}</button>`).join('')}</div></div>
    <p class="rank-dates">${base ? 'From the ' + stamp(base) + ' close to ' : 'Close of '}${stamp(scanList.asof)}${focused}${benchmark != null ? ` · SPY <b class="${tone(benchmark)}">${rankPct(benchmark)}</b>` : ''}${breadth}</p>
    ${hasPeriods ? '' : '<p class="small mute">Calendar periods arrive with the next market scan. Today uses the last saved daily change.</p>'}
    <div class="sc-chips market-tools">${cur === 'best' && !bestPick.size?.startsWith('ix') ? toggle('universe','Include all US stocks') : ''}${toggle('now','Breakout now')}${starPick(bestPick.star,"pickBest('star',%)")}
    <select class="field" id="best-volume" aria-label="Daily trading volume" onchange="pickBest('volume',this.value)">
    <option value="">$20M/day except themes</option><option value="liquid" ${bestPick.volume === 'liquid' ? 'selected' : ''}>$20M/day for all</option><option value="all" ${bestPick.volume === 'all' ? 'selected' : ''}>All volumes</option></select>
    <select class="field" id="best-size" aria-label="Company size or index" onchange="pickBest('size',this.value)">${sizeOptions(bestPick.size)}</select>
    <button class="link" onclick="bestPick={};bestExpanded.clear();render()">Reset</button></div>
    ${cur === 'best' ? marketRanks(universe, themeStocks) : rankDetail(all)}
    <details class="card fold" id="best-help"><summary>How rankings work</summary>
    <p>Today compares two closes. Week, month and year start at the close before Monday, the first of the month or January 1. Missing starting prices are excluded. Returns exclude dividends. Ranks use the unrounded change. We round to 0.01 percentage point before counting stocks up and displaying one decimal place. Hover over a return to see more precision.</p>
    <p>Stocks and sectors start with the S&amp;P 500. Sector details and industries cover the wider scan. Groups need at least three eligible stocks. Stars keep their original ranks and group medians. Other filters change the eligible stocks and ranks.</p>
    <p>By default, stocks, sectors and industries require $20M in median daily trading over 20 sessions. Themes may overlap. They include additional members outside the regular scan, marked “Theme only”. Open a theme to see which members have prices. The volume filter can apply the same rule to everyone.</p>
    <p>The two halves show opposite ends of each ranking. Even the best sector can be down. Choose a group for its members, or a stock for its business results, price levels and charts.</p></details>`);
}
