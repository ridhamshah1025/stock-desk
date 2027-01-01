// Market scanners for every larger US stock after each close (job/scan.py), and a check of any one of them.
// The list is loaded only when this page opens. It needs a sign-in, like the rest of the account.
const isScan = key => key === 'scan' || key === 'falling' || /^scan:[A-Z]{1,5}(\.[A-Z])?$/.test(key);
let scanList = null, scanState = '', scanTab = 'conf', scanFrame = 'D', scanShow = 20, scanSort = 'recent', scanFind = '', scanOpen = null, scanPanel = false, scanFrom = '', scanQueue = [];
const scanCharts = {}, SCAN_PAGE = 20, LATE = 2, REPORT_SOON = 7;
let scanPick = {}, scanLayout = 'cards', scanFailure = 'held', scanScreen = '';
const MARKET_STAGES = {scan:['near','broke','conf','fail'], falling:['sup','down','broken']};
const scanPrice = (r,f = scanFrame) => f === 'W' ? r.wp ?? r.p : r.p;
const supportLevel = x => x.sup.watch == null ? x.sup.hi : x.sup.lo;
const barWord = (n, f = scanFrame) => (f === 'D' ? 'day' : 'week') + (n === 1 ? '' : 's');

// Name, description, membership, reference level and ordering date.
const SCAN_TABS = {
  near:['Watch', () => 'Resistance is within reach. Watch for a close at least 1% above the line.', x => !!x.near && !x.brk, x => x.near.lv, x => x.near.in],
  broke:['Broke out', f => `A close cleared resistance by 1%. Confirmation needs a later close 1% above that ${barWord(1,f)}’s high.`, x => x.brk?.s === 'breakout', x => x.brk.lv, x => x.brk.d],
  conf:['Confirmed', f => f === 'W' ? 'The breakout held. It stays here until the next weekly close.' : 'The breakout held. It stays here for seven calendar days including the confirmation day.', x => x.brk?.s === 'confirmed', x => x.brk.lv, x => x.brk.conf],
  fail:['Failed', () => 'A close more than 2% below the line after breaking out. The count covers confirmed failures only.', x => !!x.fail, x => x.fail.lv, x => x.fail.end],
  sup:['Watch', () => 'The stock is within 7% above support. A close at least 1% below support starts a breakdown.', x => !!x.sup && (x.sup.watch ?? x.sup.atrs <= 1) && !x.down, supportLevel, x => x.sup.in],
  down:['Broke down', f => `Price closed at least 1% below support. A later close at least 1% below that ${barWord(1,f)}’s low confirms the drop within 15 calendar days.`, x => x.down?.s === 'warning', x => x.down.lv, x => x.down.d],
  broken:['Broken confirmed', () => 'A later close confirmed the drop. A new confirmation stays for one completed candle.', x => x.down?.s === 'confirmed', x => x.down.lv, x => x.down.conf || x.down.d]};
// A small picture for each list: the level (dashed) and what the price did.
const SCAN_PICS = {near:['R', 'M2 24 12 13 20 19 30 11 38 16 48 11', 'blue'], broke:['R', 'M2 25 12 14 20 21 30 13 38 17 48 4', 'up'], conf:['R', 'M2 26 10 15 17 21 26 13 32 6 38 9 48 1', 'up'],
  broken:['S', 'M2 4 11 17 20 8 29 20 38 18 48 28', 'dn'], sup:['S', 'M2 3 12 17 20 9 30 17 38 10 48 16', 'blue'], down:['S', 'M2 2 12 17 20 9 30 17 38 12 48 27', 'dn'], fail:['R', 'M2 25 12 14 20 20 30 5 38 14 48 23', 'grey']};
const scanPic = k => { const [side, path, color] = SCAN_PICS[k], y = side === 'R' ? 10 : 18; return `<svg class="scan-pic" viewBox="0 0 50 29" aria-hidden="true"><path d="M1 ${y}H49" stroke="var(--mute)" stroke-dasharray="3 3"/><path d="${path}" stroke="var(--${color})" stroke-width="2.6" stroke-linejoin="round" stroke-linecap="round"/></svg>`; };
const SCAN_SIGNS = {trend:['The big trend is up', 'Over its 200-day line, and the 8-day line is over the 21-day line'], week:['The weeks go up too', 'The 8-week line is over the 21-week line'],
  spy:['Stronger than the market', 'It did better than SPY in 3 months'], vol:['Strong volume', '1.5 times a normal day or more when it broke out'],
  top:['Highest price in 3 months', 'No higher close in the last 60 trading days'], touch:['A tested level', 'The level over the price was touched 3 times or more']};
const SIZE_NAMES = {mega:['Giant, $200B or more', 200000, Infinity], large:['Big, $10B to $200B', 10000, 200000], mid:['Middle, $2B to $10B', 2000, 10000], small:['Small, under $2B', 0, 2000]};
// The indexes come from the job, like "5N" for the S&P 500 and the Nasdaq 100.
const INDEX_NAMES = {5:'S&P 500', N:'Nasdaq 100', 4:'S&P MidCap 400', 6:'S&P SmallCap 600'};
const sizeFits = (r, k) => !k || (SIZE_NAMES[k] ? (r.cap ?? 0) >= SIZE_NAMES[k][1] && (r.cap ?? 0) < SIZE_NAMES[k][2] : (r.ix || '').includes(k.slice(2)));
const sizeOptions = on => { const one = (v, n) => `<option value="${v}" ${on === v ? 'selected' : ''}>${esc(n)}</option>`; return `${one('', 'Size or index')}<optgroup label="Size">${Object.entries(SIZE_NAMES).map(([k, [n]]) => one(k, n)).join('')}</optgroup><optgroup label="Index">${['5', 'N', '4', '6'].map(k => one('ix' + k, INDEX_NAMES[k])).join('')}</optgroup>`; };
const SCAN_SORTS = {recent:'Most recent', best:'Best first', close:'Closest to the level', wk:'Best in 1 week', mo:'Best in 1 month', yr:'Best in 1 year', cap:'Biggest company'};

// ---------- one stock in the list ----------
const scanLine = (r, k = scanTab, f = scanFrame) => SCAN_TABS[k][3](r[f]);
const scanLevel = (r, k = scanTab, f = scanFrame) => {
  const x = r[f];
  const value = k === 'broke' ? x.brk.target : k === 'down' ? x.down.target :
    k === 'conf' ? x.brk.confirmedAt : k === 'broken' ? x.down.confirmedAt : null;
  return value ?? scanLine(r,k,f);
};
const scanGap = (r, k, f) => (scanPrice(r,f) / scanLevel(r, k, f) - 1) * 100;
// How far the price is from the level, in words. The way up is counted from the price, like everywhere else.
const levelWord = (r, k = scanTab, f = scanFrame) => { const g = scanGap(r, k, f), up = (scanLevel(r, k, f) / scanPrice(r,f) - 1) * 100; return k === 'near' ? (up > 0 ? `${num(up)}% to go` : 'It is there') : g >= 0 ? `${num(g)}% over it` : `${num(-g)}% under it`; };
const reportIn = r => { const n = r.rep ? days(TODAY, r.rep) : -1; return n >= 0 ? n : null; };
const isLate = (r, f = scanFrame) => (r[f].brk?.late ?? 0) >= LATE;
const scanWarn = (r, f = scanFrame) => [reportIn(r) != null && reportIn(r) <= REPORT_SOON && ['Report ' + (reportIn(r) < 1 ? 'today' : reportIn(r) === 1 ? 'tomorrow' : `in ${reportIn(r)} days`), 'The price can jump on that day'],
  isLate(r, f) && ['Late', 'The price is already far over its level'], r.dv < 20 && ['Hard to trade', 'Under $20 million is traded on a normal day']].filter(Boolean);
const cash = m => m == null ? '—' : m >= 1e6 ? '$' + (m / 1e6).toFixed(2) + 'T' : m >= 1000 ? '$' + (m / 1000).toFixed(m < 1e4 ? 1 : 0) + 'B' : '$' + Math.round(m) + 'M';
const sectorWord = r => SECTOR_NAME[SECTOR_FUND[r.sec]] || r.sec || '';
const scanEvent = {near:x => [`${x.near.n} times`, x.near.k === 'line' ? 'Falling line' : 'Flat level'], broke:x => [shortDay(x.brk.d), volWord(x.brk.vol)], conf:x => [shortDay(x.brk.conf), `Broke out ${shortDay(x.brk.d)}`],
  sup:x => [`${x.sup.n} times`, x.near ? 'Also near a breakout' : ''], broken:x => [shortDay(x.down.conf || x.down.d), 'Drop confirmed'], down:x => [shortDay(x.down.d), x.down.s === 'confirmed' ? 'Then even lower' : x.down.heavy ? 'Strong volume' : 'First close under it'], fail:x => [shortDay(x.fail.end), x.fail.why.replace('Closed back under the line', 'Closed back under')]};
const volWord = v => v == null ? '' : `${v.toFixed(1)}x volume`;
const upDown = (on, name) => on == null ? '' : `<span class="ud ${on ? 'good' : 'bad'}">${on ? '▲' : '▼'} ${name}</span>`;
const signDots = r => `<span class="dots" role="img" aria-label="${r.ok.length} of 6 good signs">${Object.keys(SCAN_SIGNS).map(k => `<i class="${r.ok.includes(k) ? 'on' : ''}" title="${SCAN_SIGNS[k][0]}"></i>`).join('')}</span>`;

const setupVolume = (x,k) => {
  const event = x[({broke:'brk',conf:'brk',broken:'down'})[k] || k];
  return (['conf','broken'].includes(k) ? event?.confVol : null) ?? event?.vol ?? (event?.heavy ? 1.5 : null);
};
const SCAN_FILTERS = {easy:['Easy to trade', r => r.dv >= 20], vol:['Strong volume', (r, x, t, k) => setupVolume(x,k) >= 1.5], trend:['Big trend up', r => r.ok.includes('trend')], calm:['No report in 7 days', r => reportIn(r) == null || reportIn(r) > REPORT_SOON],
  fresh:['New at this close', (r, x, t, k) => newInScan(r,k)],
  soon:['Reports in 7 days', r => reportIn(r) != null && reportIn(r) <= REPORT_SOON], did:['Reported in the last 5 days', r => !!r.did]};
// Only for the stocks over their support: signs that buyers came back there.
const KNIFE_FILTERS = {bt:['Buyers came back', x => !!x.sup?.bounce], btok:['Buyers came back, next candle agreed', x => x.sup?.bounce?.ok === true], btvol:['Buyers came back with volume', x => x.sup?.bounce?.vol >= 1.2],
  long:['Support is at the 200-day line', x => !!x.sup?.long], flat:['No rising support lines', x => !((x.sup || x.down)?.slope > 0)]};
// Without an older list to compare with, a stage is new when it began at this close.
const mondayOf = d => { const x = new Date(d + 'T12:00Z'); x.setUTCDate(x.getUTCDate() - (x.getUTCDay() + 6) % 7); return x.toISOString().slice(0, 10); };
const changesFrom = () => scanList.since || scanList.periodFrom?.[scanFrame === 'W' ? 'wtd' : 'day'];
function newInScan(r, k){
  if (scanList.since) return r[scanFrame].freshSupport === k || r.new?.[scanFrame] === k;
  const began = SCAN_TABS[k][2](r[scanFrame]) && SCAN_TABS[k][4]?.(r[scanFrame]);
  return !!began && (scanFrame === 'W' ? mondayOf(began) === mondayOf(scanList.weekClose || scanList.asof) : began === scanList.asof);
}
const scanFits = (t, r, tab) => { const x = r[scanFrame];
  const q = scanFind.trim().toUpperCase();
  if (q && !t.includes(q) && !r.n.toUpperCase().includes(q)) return false;
  if (scanPick.momentum && (scanFrame === 'D' ? r.up : r.wup) !== (scanPick.momentum === 'up')) return false;
  if (scanPick.volume && !(setupVolume(x,tab) >= Number(scanPick.volume))) return false;
  const long = scanFrame === 'D' ? r.big : r.wbig;
  if (scanPick.long && (long == null || (long >= 0) !== (scanPick.long === 'up'))) return false;
  if (cur === 'falling' && Object.entries(KNIFE_FILTERS).some(([k, [, f]]) => scanPick[k] && !f(x))) return false;
  return Object.entries(SCAN_FILTERS).every(([k, [, f]]) => !scanPick[k] || f(r, x, t, tab)) && (!scanPick.star || inStars(t, scanPick.star)) && sizeFits(r, scanPick.size) && (!scanPick.sec || r.sec === scanPick.sec) && (!scanPick.ind || r.ind === scanPick.ind) && (!scanPick.div || r.div === scanPick.div); };
function scanRows(k = scanTab, failure = scanFailure){
  const rows = Object.entries(scanList.rows).filter(([t, r]) => !r.themeOnly && SCAN_TABS[k][2](r[scanFrame]) && scanFits(t, r, k)
    && (k !== 'fail' || (r[scanFrame].fail.why === 'Confirmed, did not hold') === (failure === 'held')));
  if (k !== scanTab) return rows;
  const gap = ([, r]) => Math.abs(scanGap(r)), when = ([, r]) => SCAN_TABS[k][4]?.(r[scanFrame]) || '', good = ([, r]) => r.ok.length - scanWarn(r).length, cap = ([, r]) => r.cap ?? 0;
  const by = {recent:(a,b) => when(b).localeCompare(when(a)) || cap(b)-cap(a),
    best:['down', 'broken', 'fail'].includes(k) ? (a, b) => when(b).localeCompare(when(a)) || cap(b) - cap(a) : (a, b) => good(b) - good(a) || (k === 'near' || k === 'sup' ? gap(a) - gap(b) : when(b).localeCompare(when(a))) || cap(b) - cap(a),
    close:(a, b) => gap(a) - gap(b), cap:(a, b) => cap(b) - cap(a)}[scanSort] || ((a, b) => (b[1][scanSort] ?? -1e9) - (a[1][scanSort] ?? -1e9));
  return rows.sort((a, b) => by(a, b) || a[0].localeCompare(b[0]));
}
const SCAN_HEADS = {broken:'Confirmed at', near:'Breakout line', broke:'Confirms above', conf:'Confirmed at', sup:'Support', down:'Confirms below', fail:'Failed level'}, EVENT_HEADS = {broken:'Confirmed', near:'Touched', broke:'Broke out', conf:'Confirmed', sup:'Touched', down:'Broke', fail:'Failed'};
const scanHeading = () => scanList.periodFrom ? SCAN_HEADS[scanTab] : 'Level';
function scanRow([t, r]){
  const x = r[scanFrame], [a, b] = scanEvent[scanTab](x), warn = scanWarn(r), open = scanOpen === t;
  return `<tr data-t="${t}" class="${open ? 'is-open' : ''}" onclick="openScan(event,'${t}')"><td><span class="st-name"><button class="row-more" aria-expanded="${open}" aria-label="Chart of ${esc(t)}">›</button><span><b>${esc(t)}</b>${starred(t) ? ' <i class="starred">★</i>' : ''}${newInScan(r,scanTab) ? ' <i class="is-new">New</i>' : ''}<small title="${esc(r.n)}">${esc(r.n)}</small></span></span></td>
    <td><b>$${f2(scanPrice(r))}</b><small class="day ${tone(dailyChange(r))}">${scanFrame === 'D' ? arrow(dailyChange(r)) : 'Weekly'}</small></td>
    <td><b>$${f2(scanLevel(r))}</b><small>${levelWord(r)}</small></td>
    <td class="c-event">${a}<small>${b}</small></td>
    <td class="c-ud">${upDown(r.up, 'Days')}${upDown(r.wup, 'Weeks')}</td>
    <td class="c-mo ${tone(r.mo)}">${arrow(r.mo)}</td>
    <td class="c-signs">${signDots(r)}<small>${r.ok.length} of 6</small></td>
    <td class="c-co">${businessLabel(t,r)}<small>${cash(r.cap)}</small></td>
    <td class="c-warn">${warn.map(([w, why]) => `<span class="trend mid" title="${why}">${w}</span>`).join('')}</td></tr>${open ? scanMore(t) : ''}`;
}
// The list a stock was opened from, for Next and Previous.
const queueFor = from => MARKET_STAGES[from] ? scanRows().map(([t]) => t) : from === 'earn' ? earnSorted().map(([t]) => t)
  : [...(window.event?.target?.closest?.('.rank-panel,.home-stage,.home-card,table')?.querySelectorAll('[data-t],[data-kind="stock"]') || [])].map(el => el.dataset.t || el.dataset.name);
function scanStep(n){
  const t = scanQueue[scanQueue.indexOf(cur.slice(5)) + n], y = scrollY, url = new URL(location.href);
  if (!t || !scanQueue.includes(cur.slice(5))) return;
  url.hash = 'scan:' + t;
  history.replaceState({visit}, '', url);              // Back still goes to the list
  showPage('scan:' + t);
  scrollTo(0, y);
}
function stepButtons(t){
  const i = scanQueue.indexOf(t), n = scanQueue.length;
  return i < 0 || n < 2 ? '' : `<span class="steps"><button aria-label="Previous stock" ${i ? '' : 'disabled'} onclick="scanStep(-1)">‹</button><span>${(i + 1).toLocaleString('en-US')} of ${n.toLocaleString('en-US')}</span><button aria-label="Next stock" ${i < n - 1 ? '' : 'disabled'} onclick="scanStep(1)">›</button></span>`;
}
document.addEventListener('keydown', e => {
  const n = {ArrowLeft:-1, ArrowRight:1}[e.key];
  if (!n || !cur.startsWith('scan:') || e.altKey || e.ctrlKey || e.metaKey || e.shiftKey || /^(INPUT|SELECT|TEXTAREA)$/.test(e.target.tagName)) return;
  scanStep(n);
});
const scanMore = t => `<tr class="more-row" data-t="${t}"><td colspan="9"><div class="more-in scan-detail">${scanDetail(t)}</div></td></tr>`;
function scanTable(){
  if (scanLayout === 'cards') return scanCards();
  const rows = scanRows(), shown = rows.slice(0, scanShow), left = rows.length - shown.length;
  if (!rows.length) return `<div class="card"><p>No stock here with these filters. <button class="link" onclick="scanClear()">Clear the filters</button></p></div>`;
  return `<div class="card stock-table easy scan-table" style="--head:${$('header').offsetHeight}px"><table aria-label="${SCAN_TABS[scanTab][0]}"><thead><tr><th>Stock</th><th>Price</th><th>${scanHeading()}</th><th class="c-event">${EVENT_HEADS[scanTab]}</th><th class="c-ud">Trend</th><th class="c-mo">1 month</th><th class="c-signs">Good signs</th><th class="c-co">Business</th><th class="c-warn">Careful</th></tr></thead>
    <tbody>${shown.map(scanRow).join('')}</tbody></table></div>${left ? `<p><button class="wide-btn" onclick="scanShow+=SCAN_PAGE;drawScan()">Show ${Math.min(left, SCAN_PAGE)} more</button> <span class="mute small">${shown.length} of ${rows.length.toLocaleString('en-US')} shown</span></p>` : ''}`;
}
function drawScan(){ const el = $('#scan-list'); if (!el) return; el.innerHTML = scanTable(); prepareControls(el); mountScanner(); }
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
const supportCandle = b => 'Buyers came back '+shortDay(b.d)+' · '+esc(b.name)+(b.vol != null ? ' · '+volWord(b.vol) : '')+(b.ok === true ? ' · next candle agreed' : b.ok === null ? ' · wait for the next candle' : '');
function scanSay(r, f){
  const x = r[f], px = scanPrice(r,f), one = barWord(1, f), many = barWord(2, f), out = [], on = d => (f === 'D' ? 'on ' : 'in the week of ') + shortDay(d);
  if (x.brk) out.push(x.brk.s === 'confirmed' ? `<b class="good">Confirmed.</b> It broke over $${f2(x.brk.at ?? x.brk.lv)} ${on(x.brk.d)} and closed higher again ${on(x.brk.conf)}.` : `<b class="good">Broke out.</b> It closed over $${f2(x.brk.at ?? x.brk.lv)} ${on(x.brk.d)}. It needs a later close${x.brk.target ? ' at or above $' + f2(x.brk.target) : ' above that high'}.`, isLate(r, f) ? 'The price is already far over that level.' : '');
  else if (x.fail) out.push(`<b class="bad">Failed.</b> It broke over $${f2(x.fail.at ?? x.fail.lv)} ${on(x.fail.d)}. ${{'Never confirmed':`It did not confirm in time.`, 'Closed back under the line':`It closed back under it ${on(x.fail.end)}.`}[x.fail.why] || `It confirmed, but fell back ${on(x.fail.end)}.`}`);
  if (x.near) out.push(x.near.gap > 0 ? `${x.brk ? 'The next level' : 'The level'} to beat is <b>$${f2(x.near.lv)}</b>, ${num(x.near.gap)}% higher.` : `The price is right at resistance, <b>$${f2(x.near.lv)}</b>.`);
  else if (x.res && !x.brk) out.push(`The next resistance is <b>$${f2(x.res.hi)}</b>, ${num(Math.max(0, x.res.hi / px - 1) * 100)}% higher.`);
  if (x.down) out.push(`<b class="bad">${x.down.s === 'confirmed' ? 'Breakdown confirmed' : 'Broke support'}.</b> It closed under $${f2(x.down.at ?? x.down.lv)} ${on(x.down.d)}${x.down.heavy ? ' with strong volume' : ''}.${x.down.conf ? ' Confirmed ' + on(x.down.conf) + '.' : x.down.target ? ' Confirmation needs $' + f2(x.down.target) + ' or lower' + (x.down.expires ? ' by ' + shortDay(x.down.expires) : '') + '.' : ''}`);
  if (x.sup) out.push(`Support is <b>$${f2(x.sup.lo)}${x.sup.lo === x.sup.hi ? '' : '–$' + f2(x.sup.hi)}</b>, ${px >= x.sup.hi ? num((1 - x.sup.hi / px) * 100) + '% lower' : px < x.sup.lo ? 'just above the price' : 'and the price is in it now'}.`);
  if (x.sup?.bounce && !x.down) out.push(supportCandle(x.sup.bounce) + '.');
  return out.filter(Boolean).join(' ') || `No clear level near the price on the ${many}.`;
}
// Keep the summary and the plotted lines on the same setup, including a failed breakout.
function chartLevels(x){
  const failure = (cur === 'scan' || scanFrom === 'scan' && cur.startsWith('scan:')) && scanTab === 'fail' && x.fail;
  const top = failure || x.brk || x.near;
  const resistance = top?.lv ?? x.res?.hi;
  const support = x.down?.lv ?? (x.sup && supportLevel(x));
  return {
    failure,
    L:resistance == null ? null : [resistance, failure ? 'Failed' : x.brk ? 'Broke' : 'Resist.', 'dn', top],
    S:support == null ? null : [support, x.down ? 'Broke' : 'Support', 'up', x.down || x.sup]
  };
}
function levelSummary(r, f){
  const {L,S,failure} = chartLevels(r[f]), price = scanPrice(r,f);
  const item = (name, level) => {
    if (!level) return `<div><span>${name}</span><b>—</b></div>`;
    const [value,,color,setup] = level, gap = (value / price - 1) * 100;
    const distance = Math.abs(gap) < .05 ? 'At price' : num(Math.abs(gap)) + '% ' + (gap > 0 ? 'above' : 'below');
    const pivots = setup?.first && setup.second ? `<small>From ${niceDay(setup.first)} and ${niceDay(setup.second)}</small>` : '';
    return `<div><span>${name}</span><b class="${color === 'up' ? 'good' : 'bad'}">$${f2(value)}</b><small>${distance}</small>${pivots}</div>`;
  };
  return `<div class="level-summary">${item(failure ? 'Failed level' : r[f].brk ? 'Breakout line' : 'Resistance', L)}${item(r[f].down ? 'Broken support' : 'Support', S)}</div>`;
}
function scanDetail(t){
  const r = scanList.rows[t], own = !!DATA[t], S = scanList.spy, fact = (n, v, c = '') => `<div><dt>${n}</dt><dd class="${c}">${v}</dd></div>`, warn = scanWarn(r, MARKET_STAGES[cur] ? scanFrame : 'D');
  const move = (n, k) => r[k] == null ? '' : fact(n, `<b>${arrow(r[k])}</b><small>SPY ${arrow(S[k])}</small>`, tone(r[k])), rep = reportIn(r);
  return `<div class="more-top"><div>${warn.map(([w, why]) => `<span class="trend mid">${w}</span> <span class="mute small">${why}.</span>`).join(' ') || `<span class="mute small">${rep == null ? 'We do not know the next report day. Check it before you trade.' : `The next report is in ${rep} days.`}</span>`}</div>
      <div>${starButton(t)}${own ? `<button class="primary" onclick="go('${t}')">Open ${esc(t)} →</button>` : `<button class="primary" onclick="scanAdd(this,'${t}')">Add to my stocks</button>`}</div></div>
    <div class="company-read" data-business="${t}">${businessRead(t,r)}</div>
    <div class="scan-two">${[['D', 'Daily'], ['W', 'Weekly']].map(([f, name]) => `<section><h3>${name} · ${(f === 'D' ? r.up : r.wup) == null ? 'Momentum unavailable' : (f === 'D' ? r.up : r.wup) ? 'Rising' : 'Falling'}${f === 'W' && r.wp != null && scanList.weekClose ? ' · $'+f2(r.wp)+' at '+shortDay(scanList.weekClose)+' close' : ''}</h3>${levelSummary(r,f)}<div class="scan-chart" data-chart="${t}:${f}"><p class="mute small">Loading the chart…</p></div><p>${scanSay(r, f)}</p></section>`).join('')}</div>
    <div class="scan-facts"><section><h3>Good signs, ${r.ok.length} of 6</h3><ul class="sign-list">${Object.entries(SCAN_SIGNS).map(([k, [n, say]]) => `<li class="${r.ok.includes(k) ? 'yes' : ''}" title="${say}"><i aria-hidden="true">${r.ok.includes(k) ? '✓' : '–'}</i><span>${n}</span></li>`).join('')}</ul></section>
      <section><h3>Moves</h3><dl>${move('In 1 week', 'wk')}${move('In 1 month', 'mo')}${move('In 1 year', 'yr')}${fact('RSI', `<b>${r.rsi}</b>${r.rsi > 70 ? '<small>High</small>' : r.rsi < 30 ? '<small>Low</small>' : ''}`)}${r.big == null ? '' : fact('200-day line', `<b>${pct(r.big)}</b>`, tone(r.big))}</dl></section>
      <section><h3>Company</h3><dl>${fact('Size', cash(r.cap))}${fact('Sector', esc(sectorWord(r)) || '—')}${fact('Group', r.ind ? `<button class="link" data-ind="${esc(r.ind)}" onclick="scanGroup(this.dataset.ind)">${esc(groupWord(r.ind))}</button>` : '—')}${fact('Traded a day', cash(r.dv))}${r.ix ? fact('Index', [...r.ix].map(k => esc(INDEX_NAMES[k])).join(', ')) : ''}</dl></section>
      <section data-earn="${t}">${reportCard(scanCharts[t]?.E, r)}</section></div>`;
}
async function scanAdd(b, t){
  b.disabled = true;
  const err = await window.__add(t);
  if (err){ b.disabled = false; return alert(err); }
  b.outerHTML = '<span class="good small">Added. Its full page comes in 2 to 5 minutes.</span>';
}
function scanGroup(ind){ bestPick = {volume:'all'}; go(bestRoute('industry',ind)); }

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
      else scanCharts[t] = {D:await openPack(raw.D), W:await openPack(raw.W), E:raw.E, about:raw.about};
    }
    for (const el of document.querySelectorAll('[data-business]')) if (el.dataset.business === t) el.innerHTML = businessRead(t,scanList.rows[t]);
    for (const el of document.querySelectorAll('[data-earn]')) if (el.dataset.earn === t && scanCharts[t]) el.innerHTML = reportCard(scanCharts[t].E, scanList.rows[t]);
  } catch { say = 'Could not load the chart. Tap the row again.'; }
  for (const el of document.querySelectorAll('[data-chart]')){
    const [sym, f] = el.dataset.chart.split(':');
    if (sym === t) el.innerHTML = say ? `<p class="mute small">${say}</p>` : scanChart(scanCharts[t][f], scanList.rows[t], f, `${t}: ${f === 'D' ? 'the last 6 months in days' : 'the last 2 years in weeks'}`);
  }
}
function chartRsi(c){
  const out = c.map(() => null);
  if (c.length < 15) return out;
  let up = 0, down = 0;
  for (let i = 1; i < c.length; i++){
    const d = c[i] - c[i - 1], g = Math.max(d, 0), l = Math.max(-d, 0);
    if (i < 15){ up += g / 14; down += l / 14; } else { up = (up * 13 + g) / 14; down = (down * 13 + l) / 14; }
    if (i >= 14) out[i] = up + down ? 100 * up / (up + down) : 50;
  }
  return out;
}
// The last two highs or lows, 5 candles on each side: price and RSI that go different ways. Same rule as job/analyze.py.
function rsiPairs(all, rsi){
  const out = [], N = all.length;
  for (const [k, sign, name] of [[2, 1, 'Bear'], [3, -1, 'Bull']]){
    const at = [];
    for (let i = Math.max(5, N - 90); i < N - 5; i++){
      if (rsi[i] == null) continue;
      const v = all[i][k] * sign;
      if (all.slice(i - 5, i + 6).every((b, j) => j === 5 || b[k] * sign <= v)) at.push(i);
    }
    const [a, b] = at.slice(-2);
    if (b - a >= 5 && (all[b][k] - all[a][k]) * sign > 0 && (rsi[a] - rsi[b]) * sign > 2) out.push([a, b, name]);
  }
  return out;
}
const quickEma = (v, n) => { let e = v[0]; return v.map((x, i) => (e = i ? x * 2 / (n + 1) + e * (1 - 2 / (n + 1)) : x, i >= n - 1 ? e : null)); };
const barDay = n => `${n}`.replace(/(\d{4})(\d\d)(\d\d)/, '$1-$2-$3');
function scanChart(all, r, f, label){
  if (all.length < 2) return '<p class="mute small">Too new for this chart.</p>';
  const n = Math.min(all.length, f === 'D' ? 126 : 104), from = all.length - n, rows = all.slice(from), x = r[f], small = innerWidth < 721, W = small ? 360 : 640, RSI = small ? 58 : 72, H = (small ? 230 : 270) + RSI, foot = 18 + RSI, volH = 34, right = 54;
  const closes = all.map(b => b[4]), curves = [[quickEma(closes, 8), 'up', 1.7], [quickEma(closes, 21), 'dn', 1.7], [all.map(b => b[6]), 'gold', 2.4]].map(([v, c, w]) => [v.slice(from), c, w]);
  // The levels: what it broke or has to beat, and the support under it.
  const {failure,L,S} = chartLevels(x);
  const supportFirst = cur === 'falling' || scanFrom === 'falling' && cur.startsWith('scan:');
  const levels = (supportFirst ? [S,L] : [L,S]).filter(Boolean);
  const prices = rows.flatMap(b => [b[2], b[3]]), top = Math.max(...prices), low = Math.min(...prices), close = v => v <= top * 1.12 && v >= low * .88;
  const shown = levels.filter(([v]) => close(v)), hi = Math.max(top, ...shown.map(l => l[0])), lo = Math.min(low, ...shown.map(l => l[0])), base = H - foot - volH, step = (W - right) / n;
  const X = i => (i + .5) * step, Y = p => 10 + (hi - p) / (hi - lo || 1) * (base - 18), bw = Math.max(1.2, step * .64), vMax = Math.max(...rows.map(b => b[5]), 1);
  const bars = rows.map((b, i) => { const c = b[4] >= b[1] ? 'var(--up)' : 'var(--dn)'; return `<path d="M${X(i).toFixed(1)} ${Y(b[2]).toFixed(1)}V${Y(b[3]).toFixed(1)}" stroke="${c}"/><rect x="${(X(i) - bw / 2).toFixed(1)}" y="${Y(Math.max(b[1], b[4])).toFixed(1)}" width="${bw.toFixed(1)}" height="${Math.max(1, Math.abs(Y(b[1]) - Y(b[4]))).toFixed(1)}" fill="${c}"/><rect x="${(X(i) - bw / 2).toFixed(1)}" y="${(H - foot - b[5] / vMax * (volH - 6)).toFixed(1)}" width="${bw.toFixed(1)}" height="${(b[5] / vMax * (volH - 6)).toFixed(1)}" fill="${c}" opacity=".38"/>`; }).join('');
  const lines = curves.map(([v, c, w]) => `<path d="${v.map((p, i) => p == null || p > hi * 1.02 || p < lo * .98 ? '' : `${i && v[i-1] != null && v[i-1] <= hi * 1.02 && v[i-1] >= lo * .98 ? 'L' : 'M'}${X(i).toFixed(1)} ${Y(p).toFixed(1)}`).join('')}" fill="none" stroke="var(--${c})" stroke-width="${w}"/>`).join('');
  const volumePath = [];
  let sum = 0;
  for (let i = Math.max(0,from-49); i < all.length; i++){
    sum += all[i][5];
    if (i > Math.max(49,from)) sum -= all[i-50][5];
    if (i < Math.max(49,from)) continue;
    const y = H - foot - Math.min(1, sum / 50 / vMax) * (volH - 6);
    volumePath.push(`${volumePath.length ? 'L' : 'M'}${X(i-from).toFixed(1)} ${y.toFixed(1)}`);
  }
  const normal = volumePath.length ? `<path class="volume-average" d="${volumePath.join('')}" fill="none" stroke="var(--mute)" opacity=".85"><title>50-bar average volume</title></path>` : '';
  // The names keep the order of the prices, 27 apart, inside the price part of the chart.
  const names = [...shown].sort((p, q) => q[0] - p[0]), at = new Map(names.map(l => [l, Y(l[0]) + 4]));
  if (names.length === 2 && at.get(names[1]) - at.get(names[0]) < 27){
    const first = Math.min(Math.max(12, (at.get(names[0]) + at.get(names[1])) / 2 - 13.5), base - 35);
    at.set(names[0], first).set(names[1], first + 27);
  }
  const flat = shown.map(level => {
    const [v,w,c] = level, y = Y(v), ty = at.get(level);
    const edge = level[3];
    let start = n - 1;
    if (edge?.slope) while (start > 0 && n-start <= edge.span && v-edge.slope*(n-start) >= lo && v-edge.slope*(n-start) <= hi) start--;
    const line = start === n - 1 ? '' : `<path d="M${X(start)} ${Y(v-edge.slope*(n-1-start))}L${X(n-1)} ${y}" stroke="var(--${c})" stroke-width="2.3"/>`;
    return `${line}<path d="M0 ${y.toFixed(1)}H${W - right + 4}" stroke="var(--${c})" opacity="${line ? .6 : 1}" stroke-width="1.8" stroke-dasharray="7 4"/><text x="${W - right + 7}" y="${ty.toFixed(1)}" fill="var(--${c})"><tspan font-weight="700">${v >= 1000 ? Math.round(v).toLocaleString('en-US') : f2(v)}</tspan><tspan x="${W - right + 7}" dy="12" font-size="10.5">${w}</tspan></text>`; }).join('');
  const mark = (d, word) => { const i = d ? rows.findIndex(b => barDay(b[0]) === d) : -1; return i < 0 ? '' : `<path d="M${X(i).toFixed(1)} ${(Y(rows[i][3]) + 5).toFixed(1)}l-5 9h10z" fill="var(--blue)"><title>${word} ${shortDay(d)}</title></path>`; };
  const ticks = [0, 1, 2, 3].map(k => Math.round((n - 1) * (k + .1) / 4)).map(i => `<text x="${X(i).toFixed(1)}" y="${H - RSI - 4}" fill="var(--mute)">${new Date(barDay(rows[i][0]) + 'T12:00Z').toLocaleDateString('en-US', f === 'D' ? {month:'short', day:'numeric', timeZone:'UTC'} : {month:'short', year:'numeric', timeZone:'UTC'})}</text>`).join('');
  const rsi = chartRsi(closes), rTop = H - RSI + 6, rH = RSI - 10, rY = v => rTop + (1 - v / 100) * rH, now = rsi.at(-1);
  const pairs = rsiPairs(all, rsi).filter(([a]) => a >= from).map(([a, b, name]) => `<path class="rsi-pair" d="M${X(a - from).toFixed(1)} ${rY(rsi[a]).toFixed(1)}L${X(b - from).toFixed(1)} ${rY(rsi[b]).toFixed(1)}" stroke="var(--${name === 'Bull' ? 'up' : 'dn'})" stroke-width="2"><title>${name === 'Bull' ? 'Selling gets weaker' : 'Buying gets weaker'}</title></path><text x="${X(b - from).toFixed(1)}" y="${(rY(rsi[b]) + (name === 'Bull' ? 13 : -5)).toFixed(1)}" text-anchor="middle" font-size="10.5" font-weight="700" fill="var(--${name === 'Bull' ? 'up' : 'dn'})">${name}</text>`).join('');
  const strength = now == null ? '' : `<g class="rsi"><rect x="0" y="${rY(70).toFixed(1)}" width="${W - right + 4}" height="${(rY(30) - rY(70)).toFixed(1)}" fill="var(--grid)" opacity=".6"/><path d="${rsi.slice(from).map((v, i, a) => v == null ? '' : `${i && a[i - 1] != null ? 'L' : 'M'}${X(i).toFixed(1)} ${rY(v).toFixed(1)}`).join('')}" fill="none" stroke="var(--blue)" stroke-width="1.5"/>${pairs}<text x="${W - right + 7}" y="${(rY(50) + 4).toFixed(1)}" fill="var(--mute)">RSI <tspan font-weight="700" fill="${now > 70 ? 'var(--dn)' : now < 30 ? 'var(--up)' : 'var(--ink)'}">${Math.round(now)}</tspan></text></g>`;
  return `<svg viewBox="0 0 ${W} ${H}" role="img" aria-label="${esc(label)}" font-size="12">${bars}${strength}${normal}${lines}${flat}${mark(failure?.end, 'Failed')}${mark(failure?.d || x.brk?.d, 'Broke out')}${mark(x.brk?.conf, 'Confirmed')}${mark(x.down?.d,'Broke down')}${mark(x.down?.conf,'Drop confirmed')}${ticks}</svg>`;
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
function scanGo(t){
  scanFind = '';
  openFrom(isBest(cur) ? 'best' : MARKET_STAGES[cur] ? cur : '', t);
}
const scanSearch = () => `<div class="scan-search"><input class="field sc-find" id="scan-find" type="search" autocomplete="off" placeholder="Check any stock, like COST" aria-label="Check any stock" value="${esc(scanFind)}" oninput="scanFind=this.value;drawFound();filterScanner()" onkeydown="if(event.key==='Enter'&&scanMatches()[0])scanGo(scanMatches()[0][0])"><div id="scan-found"></div></div>`;

// ---------- the page ----------
const stockSwitch = on => `<div class="switch" role="group" aria-label="Which stocks">${[['stocks', 'My stocks'], ['best', 'Best'], ['scan', 'Breakout'], ['falling', 'Falling Knife'], ['earnings', 'Earnings'], ['stars', '★ Stars']].map(([k, n]) => `<button class="${on === k ? 'on' : ''}" aria-pressed="${on === k}" onclick="go('${k}')">${n}</button>`).join('')}</div>`;
async function loadScan(){
  scanState = 'load';
  try { const got = await window.__scan('_list'); scanList = got; scanState = got ? '' : 'none'; } catch { scanState = 'error'; }
  if (isScan(cur) || isBest(cur) || ['earnings', 'stars'].includes(cur)) render();
}
function pickScan(k, v){ if (v) scanPick[k] = v; else delete scanPick[k]; if (k === 'sec') delete scanPick.ind; scanShow = SCAN_PAGE; scanOpen = null; render(); }
function scanClear(){ scanPick = {}; scanFind=''; scanOpen=null; scanShow = SCAN_PAGE; render(); }
function setScan(tab, frame){ scanTab = tab; scanFrame = frame; scanShow = SCAN_PAGE; scanOpen = null; render(); }
function scanFilters(){
  const all = Object.values(scanList.rows).filter(r=>!r.themeOnly), pick = (k, name, options) => `<label class="pick">${name}<select class="field" id="scan-${k}" onchange="pickScan('${k}',this.value)"><option value="">Any</option>${options.map(([v, n]) => `<option value="${esc(v)}" ${scanPick[k] === v ? 'selected' : ''}>${esc(n)}</option>`).join('')}</select></label>`;
  const list = (key, from) => [...new Set(from.map(r => r[key]).filter(Boolean))].sort();
  return `<div class="card stock-filters"><div class="filter-list"><label class="pick">Size or index<select class="field" id="scan-size" onchange="pickScan('size',this.value)">${sizeOptions(scanPick.size)}</select></label>${pick('sec', 'Sector', list('sec', all).map(s => [s, SECTOR_NAME[SECTOR_FUND[s]] || s]))}${pick('ind', 'Group', list('ind', all.filter(r => !scanPick.sec || r.sec === scanPick.sec)).map(s => [s, groupWord(s)]))}${pick('volume','Minimum relative volume', ['1','1.5','2','3','5'].map(n => [n,n+'× average']))}${pick('momentum','8/21 EMA', [['up','Rising'],['down','Falling']])}${pick('long','200 EMA', [['up','Above'],['down','Below']])}${pick('div', 'Daily RSI sign', [['Bull', 'Selling gets weaker'], ['Bear', 'Buying gets weaker']])}
    ${Object.entries({...SCAN_FILTERS, ...(cur === 'falling' ? KNIFE_FILTERS : {})}).filter(([k]) => k !== 'easy').map(([k, [n]]) => `<label><input id="scan-${k}" type="checkbox" ${scanPick[k] ? 'checked' : ''} onchange="pickScan('${k}',this.checked)">${n}</label>`).join('')}</div></div>`;
}
// What the page says while there is no list: no sign-in, no connection, or still loading. Empty when the list is there.
function scanWait(){
  if (noAccount()) return `<div class="card"><h2>Sign in to see the market scanners</h2><p>After every close the app checks more than 3,000 US stocks for you. It finds the ones that break out, and the ones that break down.</p><p><button class="primary" onclick="window.__signin()">Sign in</button></p></div>`;
  if (!window.__scan || scanState === 'none') return '<div class="card"><h2>No list yet</h2><p>It comes with the next evening update, after 4:35 PM ET.</p></div>';
  if (scanState === 'error') return '<div class="card"><p role="alert">Could not load the list. Check your connection.</p><p><button class="primary" onclick="loadScan();render()">Try again</button></p></div>';
  if (scanList) return '';
  if (!scanState) loadScan();
  return '<div class="card"><p>Loading more than 3,000 stocks…</p></div>';
}
// Where the page of one stock goes back to.
const BACK_TO = {home:['', 'Today'], scan:['scan','Breakout'], falling:['falling','Falling Knife'], best:['best', 'the rankings'], earn:['earnings', 'the earnings'], stars:['stars', 'my stars']};
function scanPage(){
  const one = cur.startsWith('scan:') ? cur.slice(5) : '', top = body => `<div class="col full stocks-page scan-page"><div class="st-top"><h1>${one ? 'Check a stock' : pages[cur]}</h1>${stockSwitch(one && BACK_TO[scanFrom]?.[0] || (one ? 'scan' : cur))}</div>${body}</div>`;
  const wait = scanWait();
  if (wait) return top(wait);
  const total = Object.values(scanList.rows).filter(r=>!r.themeOnly).length.toLocaleString('en-US'), asof = `Close of ${niceDay(scanList.asof)}`;
  if (one){
    const r = scanList.rows[one];
    if (!liveLoad) loadLive();
    if (r) setTimeout(() => loadScanChart(one));          // after this page is on the screen
    return top(`<div class="st-top one-top">${scanSearch()}${stepButtons(one)}${BACK_TO[scanFrom] ? `<button class="link" onclick="history.back()">← Back to ${BACK_TO[scanFrom][1]}</button>` : ''}</div>${!r ? `<div class="card"><p><b>${esc(one)}</b> is not in the scan. We check US stocks worth $300 million or more, at $3 or higher.</p></div>` : `<div class="scan-one"><div><h2>${esc(one)} <span>${esc(r.n)}</span></h2><p class="mute small">${asof}</p></div><p class="big-price"><b>$${f2(r.p)}</b> <span class="${tone(dailyChange(r))}">${arrow(dailyChange(r))}</span></p>${liveLine(one, r, '', 'D')}</div><div class="card scan-detail">${scanDetail(one)}</div>`}
      <p>${BACK_TO[scanFrom] ? `<button class="link" onclick="history.back()">← Back to ${BACK_TO[scanFrom][1]}</button>` : '<button class="link" onclick="go(\'scan\')">← Back to Breakout</button>'}</p>${scanHelp()}`);
  }
  return top(scannerBody(total, asof));
}
const scanHelp = () => `<details class="card fold" id="scan-help"><summary>What this means</summary>
    <p>This is a list of stocks to look at. It is not a list to buy. <b>We have not tested if these stocks make money.</b> Many breakouts fail.</p>
    <dl>${Object.entries(SCAN_TABS).map(([, [n, say]]) => `<div><dt>${n}</dt><dd>${say(scanFrame)}</dd></div>`).join('')}</dl>
    <p><b>Best first</b> puts the stocks with the most good signs on top. This order is our own choice.</p>
    <dl>${Object.values(SCAN_SIGNS).map(([n, say]) => `<div><dt>${n}</dt><dd>${say}.</dd></div>`).join('')}</dl>
    <p><b>Easy to trade</b> means $20 million or more is traded on a normal day. <b>Late</b> means the price is already 2 normal days or more over its level. <b>New</b> means it happened at this close.</p>
    <p>We scan US company shares priced at $3 or more with a market value of at least $300 million. Funds and smaller shares can appear on other sites. Our line comes from two swing highs or lows, each checked against at least three candles on either side. A daily support retest needs five on each side. Watch means resistance is at most 10% above the price or the stock is at most 7% above support. Open a stock to see the two dates we used.</p>
    <p>A breakout has 20 trading sessions to confirm. A breakdown has 15 calendar days and ends early if the price closes more than 2% above support. Expired setups leave the list.</p>
    <p>The price on a Watch card is the line. After a break, the card shows the price needed to confirm. After confirmation it shows the closing price that confirmed the move. A sloping line changes with each candle.</p>
    <p>Relative volume compares the selected candle with the 50-bar average. Watch uses the latest completed candle. Support tags flag positive candle patterns near support in the past three bars.</p>
    <p>Resistance is red and support is green. Dashed lines show the current levels. Blue arrows mark breaks and confirmations. The thin green, red and gold curves track the 8, 21 and 200 period averages. The grey line across the volume bars shows their 50-bar average.</p></details>`;

// Where the price is between the lowest and the highest price of one year.
function yearRange(t, r){
  const bars = scanCharts[t]?.D;
  if (!bars || bars.length < 200) return '';
  const low = Math.min(...bars.map(b => b[3])), high = Math.max(...bars.map(b => b[2])), at = Math.min(100, Math.max(0, (r.p - low) / (high - low || 1) * 100));
  return `<div class="year-range"><span>1-year low <b>$${f2(low)}</b></span><i role="img" aria-label="The price is ${Math.round(at)}% of the way from the low to the high"><u style="left:${at.toFixed(1)}%"></u></i><span>1-year high <b>$${f2(high)}</b></span></div>`;
}

// Keep the business result separate from the six technical signs.
const businessTests = ['Sales grew year over year','Positive net income','Positive operating cash flow','Positive levered free cash flow'];
function businessLabel(t,r){
  if (DATA[t]?.co){
    const {co:[word,color],tests} = verdicts(t), known = tests.filter(x => x[1] != null);
    return known.length ? `<b class="${color === 'mid' ? 'mid-word' : color}" title="${word} on the full company checks">Company ${known.filter(x => x[1]).length}/${known.length}</b>` : 'Company data limited';
  }
  const checks = r.business?.checks || [], known = checks.filter(x => x != null);
  const yes = known.filter(Boolean).length;
  return known.length ? `<b class="${yes === known.length ? 'good' : yes * 2 >= known.length ? 'mid-word' : 'bad'}" title="${yes} of ${known.length} company checks are good">Company ${yes}/${known.length}</b>` : 'Company data limited';
}
function businessRead(t,r){
  const personal = DATA[t]?.co ? verdicts(t) : null, reports = scanCharts[t]?.E?.past || [];
  const checks = personal?.tests || (r.business?.checks || []).map((v,i) => [businessTests[i],v]);
  const actual = reports.filter(x => x.act != null), estimates = actual.filter(x => x.est != null);
  const earnings = actual.length ? `Profit per share was positive in ${actual.filter(x=>x.act>0).length} of ${actual.length} reports.${estimates.length ? ' It beat estimates in '+estimates.filter(x=>x.act>x.est).length+' of '+estimates.length+'.' : ''}` : '';
  const context = personal ? `${personal.price[0]}${personal.price[2]} · Full company checks`
    : checks.length ? `${r.themeOnly ? 'Sales growth for the latest quarter, other checks for the last 12 months' : 'Last 12 months'} · screened ${esc(r.business.asof)}` : 'Full financial statements unavailable in this scan.';
  return `<div><h3>How good is the company?</h3>${businessLabel(t,r)}<small>${context}</small>
    ${checks.length ? `<ul class="business-tests">${checks.map(([label,ok,value]) => `<li><b class="${ok == null ? 'mute' : ok ? 'good' : 'bad'}">${ok == null ? '—' : ok ? '✓' : '×'}</b> ${label} ${value || ''}</li>`).join('')}</ul>` : ''}
    ${earnings ? `<p class="small">${earnings}</p>` : ''}${scanCharts[t]?.about ? `<p class="small about"><b>What it does</b> ${esc(scanCharts[t].about)}</p>` : ''}</div>
    <div><h3>Where is the stock now?</h3>${r.themeOnly ? '<small>Theme only · Outside the regular scanner and alert lists. Chart levels are shown for reference.</small>' : ''}<div class="market-tags">${setupBadges(r,true) || 'No current setup'}</div>
    <p class="small">${r.big == null ? '200-day average unavailable' : `${num(Math.abs(r.big))}% ${r.big >= 0 ? 'above' : 'below'} its 200-day average`}. RSI ${r.rsi} · ${r.ok.length}/6 positive chart signs.</p>
    ${yearRange(t,r)}<small>Price change</small>
    <div class="period-read">${Object.entries(BEST_TIMES).map(([k,n]) => { const v = k === 'day' ? dailyChange(r) : r.period?.[k]; return `<span>${n}<b class="${tone(v)}">${rankPct(v)}</b></span>`; }).join('')}</div></div>`;
}

const scannerViews = {};
function scannerSettings(){
  return {tab:scanTab, frame:scanFrame, layout:scanLayout, sort:scanSort, pick:{...scanPick}, failure:scanFailure};
}
function enterScanner(){
  if (scanScreen === cur) return;
  if (scanScreen) scannerViews[scanScreen] = scannerSettings();
  scanScreen = cur; scanPanel = false;
  const saved = scannerViews[cur] || store.get('scanPrefs',{})['$'+cur] || {};
  scanTab = MARKET_STAGES[cur].includes(saved.tab) ? saved.tab : cur === 'scan' ? 'near' : 'sup';
  scanFrame = saved.frame === 'W' ? 'W' : 'D';
  scanSort = Object.hasOwn(SCAN_SORTS,saved.sort) ? saved.sort : 'recent';
  scanLayout = saved.layout === 'table' ? 'table' : 'cards';
  scanPick = {...saved.pick};
  scanFailure = saved.failure === 'early' ? 'early' : 'held';
  scanFind = ''; scanOpen = null; scanShow = SCAN_PAGE;
}
function saveScanner(button){
  store.set('scanPrefs',{...store.get('scanPrefs',{}), ['$'+cur]:scannerSettings()},true);
  button.textContent = 'View saved';
}
function scannerCsv(){
  const fields = ['Ticker','Stage','Timeframe','Price',scanHeading(),'From shown price (%)','Market cap ($M)','Industry','Earnings','Event date','Chart signs','Current line','Close date'];
  const rows = scanRows().map(([t,r]) => [t, SCAN_TABS[scanTab][0],scanFrame,scanPrice(r),scanLevel(r),+scanGap(r).toFixed(2),r.cap,r.ind,r.rep,SCAN_TABS[scanTab][4]?.(r[scanFrame]),r.ok.length,scanLine(r),scanFrame === 'W' ? scanList.weekClose : scanList.asof]);
  const quote = v => typeof v === 'number' ? String(v) : '"' + String(v ?? '').replace(/^[=+@-]/,"'$&").replaceAll('"','""') + '"';
  const url = URL.createObjectURL(new Blob([[fields,...rows].map(row=>row.map(quote).join(',')).join('\r\n')],{type:'text/csv'}));
  const link = document.createElement('a');
  link.href = url; link.download = `${cur}-${scanTab}-${scanFrame}-${scanList.asof}.csv`; link.click();
  setTimeout(()=>URL.revokeObjectURL(url),1000);
}
// The price of this moment under the price of the close, while the market is open (today.js).
function liveLine(t, r, k, f){
  const now = livePrice(t), hint = liveHint(t, r, k, f);
  return now ? `<p class="live-line">Now <b>$${f2(now[0])}</b> <span class="${tone(now[1])}">${arrow(now[1])}</span>${hint ? ` <em class="${hint[1]}">${hint[0]}</em>` : ''}</p>` : '';
}
function scanCard([t,r]){
  const f = scanFrame, x = r[f], stage = scanTab, basis = scanLine(r);
  const event = ['broke','conf'].includes(stage) ? x.brk : ['down','broken'].includes(stage) ? x.down : null;
  const target = event?.target, confirmed = event?.s === 'confirmed';
  const title = scanHeading(), value = scanLevel(r);
  const [when,what] = scanEvent[stage](x);
  const note = event ? `${stage === 'down' || stage === 'broken' ? 'Support' : 'Resistance'} $${f2(event.at ?? basis)} · ${shortDay(event.d)}${event.vol != null ? ' · '+volWord(event.vol) : ''}`
    : stage === 'fail' ? `${when} · ${what}` : `${when} touched · ${levelWord(r)}`;
  const watch = stage === 'sup' ? x.sup : stage === 'near' ? x.near : null;
  const limit = stage === 'broke' ? [`Fails below`, x.brk.lv * .98] : stage === 'down' ? ['Ends above', x.down.lv * 1.02] : null;
  const next = watch?.trigger ? `Breaks ${stage === 'sup' ? 'below' : 'above'} $${f2(watch.trigger)}` :
    !confirmed && target ? `${num(100*Math.abs(target/scanPrice(r)-1))}% to confirmation` : '';
  return `<article class="setup-tile"><div class="tile-title"><div><button class="link" onclick="openFrom(cur,'${t}')">${esc(t)} ↗</button>
      ${newInScan(r,stage) ? '<i class="is-new">New</i>' : ''}<small>${esc(r.n)}</small></div>
      <div><b>$${f2(scanPrice(r))}</b><small>${cash(r.cap)}</small></div>${starButton(t)}</div>
    ${liveLine(t,r,stage,f)}
    <button class="tile-chart scan-chart" aria-label="Open ${t} charts and company" data-chart="${t}:${f}" onclick="openFrom(cur,'${t}')">Loading chart…</button>
    <div class="tile-data"><div><span>${title}</span><b>$${f2(value)}</b></div>
      <small>${note}</small>${next ? `<small>${next}</small>` : ''}${limit ? `<small>${limit[0]} $${f2(limit[1])}</small>` : ''}${watch?.in ? `<small>On Watch since ${f === 'W' ? 'the week of ' : ''}${shortDay(watch.in)}</small>` : ''}${confirmed ? `<small>Confirmed ${shortDay(event.conf)}${event.confVol ? ' · '+volWord(event.confVol) : ''}</small>` : ''}
      ${stage==='down' && event.expires ? `<small>Confirm by ${shortDay(event.expires)}</small>` : ''}
      ${stage==='sup' && watch.bounce ? `<small>${supportCandle(watch.bounce)}</small>` : ''}
      <small>${businessLabel(t,r)} · ${r.ok.length}/6 chart signs</small>
      <div class="market-tags">${scanWarn(r).map(([label,detail])=>`<span class="market-tag mid" title="${esc(detail)}">${label}</span>`).join('')}</div>
    </div><button class="rank-more" onclick="openFrom(cur,'${t}')">Company and price levels →</button></article>`;
}
function scanCards(){
  const rows = scanRows(), count = Math.min(rows.length,scanShow === SCAN_PAGE ? 9 : scanShow);
  if (!count) return '<div class="card">No stocks in this stage with these filters. <button class="link" onclick="scanClear()">Clear filters</button></div>';
  return `<div class="setup-grid">${rows.slice(0,count).map(scanCard).join('')}</div>
    ${rows.length > count ? `<button class="wide-btn load-cards" onclick="scanShow=${count+9};drawScan()">Load more · ${rows.length-count} remaining</button>` : ''}`;
}
let scannerObserver;
function mountScanner(){
  scannerObserver?.disconnect();
  if (!$('#scan-list')) return;
  if (scanLayout === 'table'){ if (scanOpen) loadScanChart(scanOpen); return; }
  scannerObserver = new IntersectionObserver(entries => {
    for (const entry of entries) if (entry.isIntersecting && entry.target.isConnected){
      scannerObserver.unobserve(entry.target);
      loadScanChart(entry.target.dataset.chart.split(':')[0]);
    }
  }, {rootMargin:'180px'});
  document.querySelectorAll('.tile-chart').forEach(el => scannerObserver.observe(el));
}
function filterScanner(){
  if (!$('#scan-list')) return;
  scanOpen = null; scanShow = SCAN_PAGE;
  $('#scanner-stages').innerHTML = scannerStages();
  drawScan();
}
function scannerStages(){
  const stages = MARKET_STAGES[cur];
  const buttons = stages.map((k,i) => {
    const count = scanRows(k,'held').length;
    return `<button aria-pressed="${k === scanTab}" class="${k === scanTab ? 'on' : ''}" onclick="setScan('${k}',scanFrame)">
      <span>${i+1} · ${SCAN_TABS[k][0]}</span>${scanPic(k)}<b>${count.toLocaleString('en-US')}</b></button>`;
  });
  return `<div class="scan-tabs market-stages ${cur}" role="group" aria-label="Stages">${buttons.join('')}</div>
    <p class="scan-say">${scanList.periodFrom ? SCAN_TABS[scanTab][1](scanFrame) : 'Saved scan from before the rule update. The next scan applies the new thresholds.'}</p>
    ${scanTab === 'fail' ? `<div class="market-segment" role="group" aria-label="Failure type">${[['held','Confirmed then failed'],['early','Never confirmed']].map(([k,n])=>`<button aria-pressed="${scanFailure===k}" onclick="scanFailure='${k}';setScan('fail',scanFrame)">${n} · ${scanRows('fail',k).length}</button>`).join('')}</div>` : ''}`;
}
function scannerBody(total,asof){
  enterScanner();
  const chip = (on,act,label) => `<button class="${on ? 'on' : ''}" aria-pressed="${!!on}" onclick="${act}">${label}</button>`;
  const on = Object.keys(scanPick).filter(k=>!['easy','star'].includes(k)).length;
  const changes = MARKET_STAGES[cur].flatMap(k=>(k === 'fail' ? ['held','early'] : ['held']).map(failure =>
    [k,Object.values(scanList.rows).filter(r=>newInScan(r,k) && SCAN_TABS[k][2](r[scanFrame])
      && (k !== 'fail' || !!r[scanFrame].fail.conf === (failure === 'held'))).length,failure])).filter(([,n])=>n);
  setTimeout(mountScanner);
  if (!liveLoad) loadLive();
  return `<div class="st-top scan-bar"><p class="mute small">${total} US stocks · ${scanFrame === 'W' && scanList.weekClose ? 'Week ending '+niceDay(scanList.weekClose) : asof}</p>
    <div class="market-segment" role="group" aria-label="Chart">${chip(scanFrame==='D',"setScan(scanTab,'D')",'Daily')}${chip(scanFrame==='W',"setScan(scanTab,'W')",'Weekly')}</div></div>
    ${changesFrom() && changes.length ? `<div class="scan-changes">Since ${shortDay(changesFrom())} · all stocks ${changes.map(([k,n,failure])=>`<button class="link" onclick="scanFind='';scanPick={fresh:true};scanFailure='${failure}';setScan('${k}',scanFrame)">+${n} ${failure==='early' ? 'Never confirmed' : SCAN_TABS[k][0]}</button>`).join('')}</div>` : ''}
    <div id="scanner-stages">${scannerStages()}</div>
    <div class="st-top scanner-tools">${scanSearch()}<div class="sc-chips market-tools">
      ${chip(scanPick.easy,`pickScan('easy',${!scanPick.easy})`,'Easy to trade')}${starPick(scanPick.star,"pickScan('star',%)")}
      <button aria-expanded="${scanPanel}" onclick="scanPanel=!scanPanel;render()">Filters${on ? ' ('+on+')' : ''} ${scanPanel ? '▴' : '▾'}</button>
      <select class="field" aria-label="Sort setups" id="scan-sort" onchange="scanSort=this.value;scanShow=SCAN_PAGE;drawScan()">${Object.entries(SCAN_SORTS).map(([k,n])=>`<option value="${k}" ${k===scanSort?'selected':''}>${n}</option>`).join('')}</select>
      <div class="market-segment" role="group" aria-label="Layout">${['cards','table'].map(k=>chip(scanLayout===k,`scanLayout='${k}';scanOpen=null;scanShow=SCAN_PAGE;render()`,k==='cards'?'Cards':'Table')).join('')}</div>
      <button onclick="saveScanner(this)">Save view</button><button onclick="scannerCsv()">Export CSV</button></div></div>
    ${scanPanel ? scanFilters()+'<button class="link" onclick="scanClear()">Clear filters</button>' : ''}
    <div id="scan-list">${scanTable()}</div>${scanHelp()}`;
}
