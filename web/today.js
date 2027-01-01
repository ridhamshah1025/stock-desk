// The Today page: the market first, then breakouts, falling knives, earnings, the best, the week ahead and the news.
// Breakouts and falling knives use one set of rules, the one of their own pages (job/scan.py).
let homeFrame = 'D', scanLive = null, liveLoad = '';
const HOME_STAGES = {
  scan:{title:'Breakouts', say:'The price goes over a line it could not pass before.', list:{near:'Close to the line', broke:'First close over it', conf:'A second, higher close'}},
  falling:{title:'Falling knives', say:'The price falls to or under its support. Wait, do not catch it.', list:{sup:'Close to support', down:'First close under it', broken:'A second, lower close'}}};
const HOME_ROWS = 5;

// ---------- prices during the day (job/live.py) ----------
const liveOn = () => !!(scanLive && scanList && scanLive.asof === scanList.asof && scanLive.day > scanList.asof && scanLive.day === TODAY);
const livePrice = t => liveOn() ? scanLive.p[t] || null : null;
const liveClock = () => scanLive.at ? clock12(scanLive.at.slice(11, 16)) : '';
const quietNow = () => !/^(INPUT|TEXTAREA|SELECT)$/.test(document.activeElement?.tagName);
async function loadLive(){
  if (!window.__scan || liveLoad === 'load') return;
  liveLoad = 'load';
  const was = scanLive?.at;
  try { scanLive = await window.__scan('_live') || scanLive; liveLoad = 'done'; } catch { liveLoad = 'error'; }
  if (scanLive && scanList && scanLive.asof > scanList.asof){            // a page left open over the evening: take the new lists
    const got = await Promise.all([window.__scan('_list'), window.__scan('_earn')]).catch(() => null);
    if (got?.[0]){ scanList = got[0]; earnAll = got[1] || earnAll; for (const t of Object.keys(scanCharts)) delete scanCharts[t]; if (quietNow()) render(); return; }
  }
  if (scanLive?.at !== was && liveOn() && (['home', 'scan', 'falling'].includes(cur) || cur.startsWith('scan:')) && quietNow()) render();
}
setInterval(() => { if (!document.hidden && scanList && ['home', 'scan', 'falling'].includes(cur)) loadLive(); }, 5 * 60 * 1000);
// What the price of this moment means for a stage. It is only a hint: the lists count closes.
function liveHint(t, r, k, f = 'D'){
  const now = livePrice(t)?.[0], x = r[f];
  if (now == null) return null;
  if (k === 'near') return now >= (x.near.trigger ?? x.near.lv) ? ['Over the line now', 'good'] : null;
  if (k === 'sup') return now <= (x.sup.trigger ?? x.sup.lo) ? ['Under support now', 'bad'] : null;
  const soon = f === 'W' ? 'Can confirm this week' : 'Can confirm today';
  if (k === 'broke') return x.brk.target && now >= x.brk.target ? [soon, 'good'] : now < x.brk.lv * .98 ? ['Back under the line', 'bad'] : null;
  if (k === 'conf') return now < x.brk.lv * .98 ? ['Back under the line', 'bad'] : null;
  if (k === 'down') return x.down.target && now <= x.down.target ? [soon, 'bad'] : now > x.down.lv * 1.02 ? ['Back over it', 'good'] : null;
  return null;
}

// ---------- parts ----------
function homeList(k, f = homeFrame){
  const [, , has, , when] = SCAN_TABS[k], gap = r => Math.abs(scanGap(r, k, f)), good = r => r.ok.length - scanWarn(r, f).length;
  return Object.entries(scanList.rows).filter(([, r]) => !r.themeOnly && r.dv >= 20 && has(r[f]))
    .map(([t, r]) => ({t, r, hint:liveHint(t, r, k, f), date:when?.(r[f]) || ''}))
    .sort((a, b) => !!b.hint - !!a.hint || starred(b.t) - starred(a.t) || (['near', 'sup'].includes(k) ? good(b.r) - good(a.r) || gap(a.r) - gap(b.r) : b.date.localeCompare(a.date) || good(b.r) - good(a.r)) || (b.r.cap ?? 0) - (a.r.cap ?? 0));
}
function homeRow({t, r, hint}, k, f){
  const x = r[f], live = livePrice(t), px = live?.[0] ?? scanPrice(r, 'D'), day = live ? live[1] : liveOn() ? null : dailyChange(r), line = scanLine(r, k, f), goal = k === 'near' ? x.near.trigger ?? line : k === 'sup' ? x.sup.trigger ?? line : line, away = Math.abs(goal / px - 1) * 100;
  const short = v => '$' + (v >= 1000 ? Math.round(v).toLocaleString('en-US') : f2(v));
  const say = {near:() => `${num(away)}% to ${short(goal)}`, sup:() => `${num(away)}% to ${short(goal)}`, broke:() => `${shortDay(x.brk.d)} · ${short(line)}`, conf:() => `${shortDay(x.brk.conf)} · ${short(line)}`,
    down:() => `${shortDay(x.down.d)} · ${short(line)}`, broken:() => `${shortDay(x.down.conf || x.down.d)} · ${short(line)}`}[k]();
  return `<button class="home-row" data-t="${esc(t)}" onclick="openFrom('home','${esc(t)}')"><span><b>${esc(t)}</b>${starred(t) ? ' <i class="starred">★</i>' : ''}${r[f].freshSupport === k || r.new?.[f] === k ? ' <i class="is-new">New</i>' : ''}</span><b>$${f2(px)}</b>
    <small>${hint ? `<em class="${hint[1]}">${hint[0]}</em>` : say}</small><small class="${day == null || Math.abs(day) < .05 ? '' : tone(day)}">${day == null ? 'No trade yet' : Math.abs(day) < .05 ? '0.0%' : arrow(day)}</small></button>`;
}
function openStage(page, tab){
  const view = {tab, frame:homeFrame, sort:'best', layout:scanScreen === page ? scanLayout : scannerViews[page]?.layout, pick:{easy:true}};
  if (scanScreen === page) scanScreen = '';                       // so the page takes the new view
  scannerViews[page] = view;
  go(page);
}
function homeStages(page){
  const {title, say, list} = HOME_STAGES[page];
  const column = ([k, what], i) => { const rows = homeList(k);
    return `<section class="home-stage" data-stage="${k}"><div class="stage-top">${scanPic(k)}<div><h3>${i + 1}. ${SCAN_TABS[k][0].replace('Broken confirmed', 'Confirmed')}</h3><small>${what}</small></div><b>${rows.length.toLocaleString('en-US')}</b></div>
      ${rows.slice(0, HOME_ROWS).map(x => homeRow(x, k, homeFrame)).join('') || '<p class="home-none">No stock here now.</p>'}
      ${rows.length > HOME_ROWS ? `<button class="home-all" onclick="openStage('${page}','${k}')">See all ${rows.length.toLocaleString('en-US')}</button>` : ''}</section>`; };
  return `<section class="card home-card ${page}" id="home-${page}"><div class="home-head"><h2>${title}</h2><small>${say}</small></div><div class="stage-cols">${Object.entries(list).map(column).join('')}</div></section>`;
}

// Which way the market leans. The five checks come from the evening scan (market_bias in job/scan.py).
const LEANS = {up:['▲', 'Leans up', 'good'], down:['▼', 'Leans down', 'bad'], mixed:['◆', 'Mixed', 'mid']};
function marketTile(name, value, change, note, route, line){
  const inside = `<small>${name}</small><b>${value}</b><span class="${route === 'plain' ? 'mute' : tone(change)}">${change == null ? '' : arrow(change)}</span>${line ? spark(line, 74, 24) : ''}${note ? `<small>${note}</small>` : ''}`;
  return DATA[route] ? `<button class="tile" onclick="go('${route}')">${inside}</button>` : `<div class="tile">${inside}</div>`;
}
function homeMarket(){
  const B = scanList?.bias, [icon, word, color] = LEANS[B?.word] || ['', 'Market', ''], V = PULSE().context?.values || {}, Q = PULSE().quotes || {}, last = barDate('SPY');
  const fund = ([t, name]) => { const S = DATA[t]; if (!S) return ''; const q = Q[t], fresh = q?.p && String(q.at).slice(0, 10) > last && q.state === 'REGULAR';
    return marketTile(name, '$' + f2(fresh ? q.p : S.c.at(-1)), fresh ? q.pct : move(t, 1).p, '', t, S.c.slice(-30)); };
  const vix = V['^VIX'], rate = V['^TNX'];
  // The same numbers as "Sectors" in Best and worst: the middle stock of each sector in the S&P 500.
  const groups = {};
  if (scanList) for (const r of Object.values(scanList.rows)) if (!r.themeOnly && r.dv >= 20 && sizeFits(r, 'ix5') && Number.isFinite(r.period?.day)) (groups[marketSector(r)] ||= []).push(r.period.day);
  const sectors = Object.entries(groups).filter(([, v]) => v.length >= MIN_GROUP).map(([name, v]) => [name, middle(v)]).sort((a, b) => b[1] - a[1]), top = Math.max(...sectors.map(s => Math.abs(s[1])), .5);
  return `<section class="card home-card" id="home-market"><div class="home-head"><h2>Market now</h2><small>Close of ${niceDay(last)}</small></div><div class="market-cols">
    <div class="lean ${color}">${B ? `<p class="lean-word">${icon} ${word}</p><div class="lean-bar" role="img" aria-label="${B.up} of ${B.checks.length} checks point up, ${B.down} point down">${B.checks.map(c => c[0]).sort((a, b) => b - a).map(v => `<i class="${v > 0 ? 'good' : v < 0 ? 'bad' : 'mid'}"></i>`).join('')}</div>
      <ul>${B.checks.map(([v, say]) => `<li><b class="${v > 0 ? 'good' : v < 0 ? 'bad' : 'mid'}" aria-label="${v > 0 ? 'Up' : v < 0 ? 'Down' : 'Between'}">${v > 0 ? '▲' : v < 0 ? '▼' : '◆'}</b>${esc(say)}</li>`).join('')}</ul>
      <small>${B.rose.toLocaleString('en-US')} stocks rose and ${B.fell.toLocaleString('en-US')} fell at the last close. This shows the market now. It is not a forecast.</small>`
      : `<p class="lean-word">Market direction</p><p class="mute">${noAccount() ? 'Sign in to see it.' : scanList || !window.__scan || scanState === 'none' ? 'It comes with the next evening update.' : scanState === 'error' ? 'Could not load it.' : 'Loading…'}</p>`}</div>
    <div class="tiles">${[['SPY', 'S&amp;P 500 (SPY)'], ['QQQ', 'Nasdaq 100 (QQQ)'], ['DIA', 'Dow Jones (DIA)'], ['IWM', 'Small companies (IWM)']].map(fund).join('')}
      ${vix ? marketTile('Fear index (VIX)', f2(vix.v), vix.pct, vix.v < 16 ? 'Calm' : vix.v < 22 ? 'Normal' : vix.v < 30 ? 'Nervous' : 'Fear', 'plain') : ''}${rate ? marketTile('10-year rate', f2(rate.v) + '%', null, 'Higher can hurt growth stocks', 'plain') : ''}</div>
    ${sectors.length ? `<div class="sector-bars"><h3>Sectors at the last close</h3>${sectors.map(([name, v]) => `<button data-name="${esc(name)}" onclick="go(bestRoute('sector',this.dataset.name))"><span>${esc(name)}</span><i class="${tone(v)}" style="--w:${(Math.abs(v) / top * 50).toFixed(1)}%;--x:${v < 0 ? (50 - Math.abs(v) / top * 50).toFixed(1) : 50}%"></i><b class="${tone(basisPoints(v))}">${rankPct(v)}</b></button>`).join('')}</div>` : ''}</div></section>`;
}
function homeEarnings(){
  const head = '<div class="home-head"><h2>Earnings</h2><small>Prices can jump after a report</small></div>', wrap = body => `<section class="card home-card" id="home-earnings">${head}${body}</section>`;
  if (!earnAll) return wrap(`<p class="home-none">${earnLoad === 'error' ? 'Could not load the reports.' : earnLoad === 'none' ? 'They come with the next evening update.' : 'Loading…'}</p>`);
  const big = ([t, , r]) => r && (r.cap >= 1000 || starred(t)), order = (a, b) => starred(b[0]) - starred(a[0]) || (b[2].cap ?? 0) - (a[2].cap ?? 0);
  const join = from => Object.entries(from).map(([t, e]) => [t, e, scanList.rows[t]]).filter(big).sort(order), next = join(earnAll.next), done = join(earnAll.done);
  const chip = ([t, e]) => `<button class="earn-chip" data-t="${esc(t)}" onclick="openFrom('home','${esc(t)}')" title="${esc(scanList.rows[t].n)}"><b>${starred(t) ? '★ ' : ''}${esc(t)}</b><small>${{b:'before open', d:'in the day', a:'after close'}[e.s] || 'time open'}${e.x != null ? ` ${plusMinus(e.x)}` : ''}</small></button>`;
  const days5 = earnAll.ahead.filter(d => d >= TODAY), busy = days5.map(d => [d, next.filter(([, e]) => earnSlot(e.d, earnAll.ahead) === d)]).filter(([, l]) => l.length).slice(0, 4);
  return wrap(`${busy.map(([d, l]) => `<div class="earn-day"><b>${relativeDay(d)}</b><div>${l.slice(0, 4).map(chip).join('')}${l.length > 4 ? `<small class="mute">and ${l.length - 4} more</small>` : ''}</div></div>`).join('') || '<p class="home-none">No big company reports in the next days.</p>'}
    ${done.length ? `<h3>Just reported</h3>${done.sort((a, b) => b[1].d.localeCompare(a[1].d) || order(a, b)).slice(0, 4).map(([t, e]) => `<button class="home-row" data-t="${esc(t)}" onclick="openFrom('home','${esc(t)}')"><span><b>${esc(t)}</b> <em class="${beatWord(e)[1]}">${beatWord(e)[0]}</em></span><b class="${tone(e.mv)}">${e.mv == null ? 'Next close' : bigMove(e.mv)}</b></button>`).join('')}` : ''}
    <button class="home-all" onclick="go('earnings')">All earnings</button>`);
}
function homeBest(){
  const rows = Object.entries(scanList.rows).filter(([, r]) => r.dv >= 20 && Number.isFinite(rankMove(r))).map(([name, r]) => ({name, r, move:rankMove(r)})).sort(rankOrder), own = rows.filter(x => !x.r.themeOnly && sizeFits(x.r, 'ix5'));
  const groups = (from, kind) => groupRanks(from, kind).filter(g => g.move != null), lists = [['Stocks', own], ['Themes', groups(rows, 'theme')], ['Sectors', groups(own, 'sector')]];
  const line = x => `<button class="best-line" ${x.r ? `data-t="${esc(x.name)}"` : `data-kind="${x.kind}"`} data-name="${esc(x.name)}" onclick="${x.r ? "openFrom('home',this.dataset.name)" : 'go(bestRoute(this.dataset.kind,this.dataset.name))'}"><span>${esc(groupWord(x.name))}</span><b class="${tone(basisPoints(x.move))}">${rankPct(x.move)}</b></button>`;
  const names = {day:'Day', wtd:'Week', mtd:'Month', ytd:'Year'};
  return `<section class="card home-card" id="home-best"><div class="home-head"><h2>Best and worst</h2><span class="market-segment" role="group" aria-label="Period">${Object.entries(names).map(([k, n]) => `<button aria-pressed="${bestTime === k}" onclick="bestTime='${k}';render()">${n}</button>`).join('')}</span></div>
    <div class="best-cols"><b class="good">Best</b><b class="bad">Worst</b>${lists.map(([name, l]) => `<h3>${name}</h3><div>${l.slice(0, 3).map(line).join('')}</div><div>${l.slice(-3).reverse().map(line).join('')}</div>`).join('')}</div>
    <button class="home-all" onclick="go('best')">All best and worst</button></section>`;
}
const homeEvent = e => { const who = e.source === 'Fed' && e.t.match(/\b(?:Governor|Chair|President)\b.*?([A-Z][a-z]+)$/); return who ? `Fed speech, ${who[1]}` : plainEvent(e.t); };
// Economy news, market holidays and the reports of your own stocks, by day.
function homeWeek(){
  const end = addDays(TODAY, 7), rows = [];
  for (const e of econ().filter(e => !eventPast(e) && e.d <= end && ['High', 'Medium'].includes(e.impact))) rows.push({d:e.d, time:e.time, big:e.impact === 'High', t:homeEvent(e), when:/NYSE closed/.test(e.t) ? 'All day' : clock12(e.time)});
  for (const e of upcomingEarnings(7).filter(e => !dateConflict(e.t))) rows.push({d:e.d, time:'23', big:true, t:`${e.t} earnings`, when:'Your list', go:e.t});
  const seen = new Set(), by = {};
  for (const r of rows.sort((a, b) => (a.d + a.time).localeCompare(b.d + b.time))){ const key = r.d + r.t; if (!seen.has(key)){ seen.add(key); (by[r.d] ||= []).push(r); } }
  const line = r => `<button class="week-line" onclick="go('${esc(r.go || 'calendar')}')"><i class="${r.big ? 'big' : ''}" title="${r.big ? 'Big effect' : 'Medium effect'}"></i><span>${esc(r.t)}</span><small>${r.when}</small></button>`;
  return `<section class="card home-card" id="home-week"><div class="home-head"><h2>Coming up this week</h2><small><i class="big-dot"></i> big effect</small></div>
    ${Object.entries(by).slice(0, 6).map(([d, l]) => { const some = [...l].sort((a, b) => b.big - a.big).slice(0, 3); return `<div class="week-day"><b>${relativeDay(d)}</b><div>${l.filter(x => some.includes(x)).map(line).join('')}${l.length > 3 ? `<small class="mute">and ${l.length - 3} smaller</small>` : ''}</div></div>`; }).join('') || '<p class="home-none">Nothing big in the next 7 days.</p>'}
    ${calendarSnapshot().gaps.length ? '<p class="home-none">This list is not complete yet. Some economy dates did not come in, so big reports can be missing here.</p>' : ''}
    <button class="home-all" onclick="go('calendar')">Full calendar</button></section>`;
}
const ago = at => { const m = Math.round((Date.now() - Date.parse(at)) / 6e4); return !Number.isFinite(m) ? '' : m < 1 ? 'now' : m < 60 ? `${m} min ago` : m < 1440 ? `${Math.round(m / 60)} h ago` : `${Math.round(m / 1440)} d ago`; };
function homeNews(){
  const desk = PULSE().desk || {}, old = (PULSE().items || []).filter(x => x.topic === 'Tech & AI'), isAi = x => /\bai\b|nvidia|openai|anthropic|artificial/i.test(x.t);
  const boxes = [['AI news', desk.ai?.length ? desk.ai : old.filter(isAi)], ['Tech news', desk.tech?.length ? desk.tech : old.filter(x => !isAi(x))], ['World news', desk.world || []]];
  return `<div class="home-three" id="home-news">${boxes.map(([name, l]) => `<section class="card home-card"><div class="home-head"><h2>${name}</h2></div>${l.filter(x => x.url?.startsWith('https://')).slice(0, 5).map(x => `<a class="news-line" href="${esc(x.url)}" target="_blank" rel="noopener noreferrer"><span>${esc(x.t)}</span><small>${esc(x.src)} · ${ago(x.at)}</small></a>`).join('') || '<p class="home-none">It comes with the next news update.</p>'}</section>`).join('')}</div>`;
}

// ---------- the page ----------
// Loads the scan once. The page is there at once, and each part fills in when its data comes.
async function loadHome(){
  if (!window.__scan) return;
  if (!scanList && !scanState) await loadScan();
  if (!earnAll && !earnLoad) await loadEarn();
  if (!liveLoad) await loadLive();
  if (cur === 'home') render();
}
function homeWait(){
  const text = noAccount() ? 'Sign in to see breakouts, falling knives, earnings and the best stocks.' : scanState === 'error' ? 'Could not load the market list. Check your connection.' : !window.__scan || scanState === 'none' ? 'The market list comes with the next evening update, after 4:35 PM ET.' : 'Loading the market…';
  return `<div class="card home-card" role="status"><p>${text}</p>${noAccount() ? '<button class="primary" onclick="window.__signin()">Sign in</button>' : scanState === 'error' ? '<button class="primary" onclick="scanState=\'\';loadHome();render()">Try again</button>' : ''}</div>`;
}
function simpleToday(){
  if (window.__scan && (!scanList && !scanState || !earnAll && !earnLoad && scanList || !liveLoad && scanList)) loadHome();
  const views = TICK.map(t => [t, setupView(t)]), wait = views.filter(([, x]) => x?.verdict === 'Wait'), cards = readJournal() ? openCards() : '<p class="bad">Your trades could not be loaded. Reload the page.</p>';
  const saved = barDate('SPY');
  const jump = [['market', 'Market'], ...(scanList ? [['scan', 'Breakouts'], ['falling', 'Falling knives'], ['earnings', 'Earnings'], ['best', 'Best'],] : []), ['week', 'This week'], ['news', 'News']];
  const frame = ([f, n]) => `<button aria-pressed="${homeFrame === f}" onclick="homeFrame='${f}';render()">${n}</button>`;
  return `<div class="col full home stocks-page"><div class="home-top"><p class="date-line">${dayName(TODAY)} · ${liveOn() ? `prices of ${liveClock()} ET` : `prices from ${shortDay(saved)}`}</p><div class="home-jump" role="group" aria-label="Go to">${jump.map(([id, n]) => `<button onclick="$('#home-${id}').scrollIntoView({behavior:'smooth'})">${n}</button>`).join('')}</div></div>
    <div class="home-you">${answerBox()}${setupNudge()}</div>
    ${homeMarket()}
    ${scanList ? `<div class="home-bar"><p>${liveOn() ? `<b>${scanLive.closed ? 'Prices of today\'s close. The new lists come this evening.' : 'Live prices, about 15 minutes late.'}</b> ` : 'Each list uses the last close. '}${homeFrame === 'W' ? 'On the weekly chart only the last close of the week counts.' : 'A breakout counts only at the 4 PM close.'} Stocks that are easy to trade, best ones first.</p><span class="market-segment" role="group" aria-label="Chart">${[['D', 'Daily chart'], ['W', 'Weekly chart']].map(frame).join('')}</span></div>
    <div class="home-pair">${homeStages('scan')}${homeStages('falling')}</div>
    <div class="home-three">${homeEarnings()}${homeBest()}${homeWeek()}</div>` : homeWait() + homeWeek()}
    ${homeNews()}
    ${cards || starCard() ? `<div class="home-pair own"><div>${cards ? `<h2>Your trades</h2>${cards}` : ''}</div><div>${starCard()}</div></div>` : ''}
    ${wait.length ? `<details class="card fold" id="home-wait"><summary>Option setups that are almost ready</summary><div>${wait.slice(0, 5).map(([t, x]) => stockLine(t, x)).join('')}</div></details>` : ''}
    <details class="card fold" id="more-today"><summary>More about the market</summary><div>${changedCard()}</div><div class="dashboard">${marketCard()}${morningReview()}${eventPanel()}${newsPulse()}${callsCard()}${marketBrief()}${analystPanel()}</div></details>
  </div>`;
}
