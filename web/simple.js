// The simple pages: one answer first, details when you tap.
// Today: what do I do now? Stocks: ready, wait or skip? My trades: hold or get out? Set up: 3 questions, once.
const ANSWER = {'Setup ready':['Ready', 'good', '✓'], 'Early':['Early', 'early', '◐'], 'Wait':['Wait', 'pending', '●'], 'Skip':['Skip', 'mute', '✕']};
const shortDay = d => new Date(d + 'T12:00Z').toLocaleDateString('en-US', {month:'short', day:'numeric', timeZone:'UTC'});
const longDay = d => new Date(d + 'T12:00Z').toLocaleDateString('en-US', {month:'short', day:'numeric', year:'numeric', timeZone:'UTC'});
const whole = v => (v < 0 ? '−$' : '$') + Math.abs(Math.round(v)).toLocaleString('en-US');
const answerWord = v => { const [w, c, i] = ANSWER[v] || ANSWER.Wait; return `<b class="word ${c}">${i} ${w}</b>`; };

// ---------- plain words for the engine's result ----------
function betText(x){
  const n = x?.main?.name || '';
  if (n === 'Cash-secured put') return 'Get paid to buy it lower';
  if (n === 'Covered call') return 'Get paid on your shares';
  if (['Protective put', 'Collar'].includes(n)) return 'Protect your shares';
  if (movePlans.includes(n)) return 'Bet on a big move';
  return {Up:'Bet that it goes up', Down:'Bet that it goes down', Range:'Bet that it stays in its range'}[x?.bucket] || 'Direction not clear';
}
function plainWhy(t, x = setupView(t)){
  if (!x) return 'Waiting for the first check tonight';
  if (x.verdict === 'Setup ready') return betText(x) + '. All 9 checks passed';
  if (x.verdict === 'Early') return `It broke out, but the ${/daily/.test(x.direction?.why) ? 'daily' : 'big'} trend is not up yet. Practice only`;
  const w = x.why || '', bad = (x.checks || []).filter(c => !c.ok), size = (x.main?.maxLoss && /^0 contract/.test(w)) || (w.match(/most it can lose \$([\d.]+)/) || [])[1];
  if (/Paused/.test(w)) return 'Trading is paused this week';
  if (size){                                       // open trades use up part of the limit
    const limit = optSettings().account * optSettings().risk / (x.early ? 200 : 100), left = x.room?.room;
    return `Too big: it can lose ${whole(x.main?.maxLoss || +size)}, ${left < limit - 1 ? `you have ${whole(left)} left to risk` : `your limit is ${whole(limit)}`}`;
  }
  if (/disagree/.test(w)) return 'Weekly and daily charts disagree';
  if (/exit window/.test(w)) return 'Its option ends too soon';
  if (/knife/i.test(w)) return 'It is falling too fast';
  if (/Too few open|wide bid|bid-ask gap/.test(w)) return 'Its options are hard to buy and sell';
  if (/No qualifying strikes/.test(w)) return 'No good option found today';
  if (/earnings/i.test(w)) return 'Earnings come too soon';
  if (/facts for/.test(w)){ const n = w.match(/\d+/g) || []; return `${n[0] || 0} reasons for it, ${n[1] || 0} against. Not enough`; }
  if (/quote|Waiting|Update/.test(w)) return 'Waiting for the next evening check';
  return bad.length ? w : w || 'Not ready';
}
function spark(c, w = 68, h = 28){
  const lo = Math.min(...c), hi = Math.max(...c);
  return `<svg class="spark" viewBox="0 0 ${w} ${h}" aria-hidden="true"><polyline points="${c.map((v, i) => `${(2 + i * (w - 4) / (c.length - 1)).toFixed(1)},${(2 + (hi - v) / (hi - lo || 1) * (h - 4)).toFixed(1)}`).join(' ')}" fill="none" stroke="var(--grey)" stroke-width="1.8" stroke-linejoin="round"/></svg>`;
}
const stockLine = (t, x = setupView(t)) => `<button class="row-link stock-line" onclick="go('${t}')"><span><b>${esc(t)}${starred(t) ? ' <i class="starred">★</i>' : ''}</b>${checkedAt(t) ? ' <span class="pill check">Check only</span>' : ''}<small>${esc(plainWhy(t, x))}</small></span>${spark(DATA[t].c.slice(-30))}${answerWord(x?.verdict)}</button>`;

// ---------- which stocks may the app pick for sold puts? Match selection.good_to_own in the job ----------
const goodToOwn = t => !!DATA[t] && !DATA[t].supBreak && (DATA[t].etf || verdicts(t).co?.[0] === 'Strong');
const mayBuy = t => !!(scanPrefs(t).buy || (optSettings().autoPuts && goodToOwn(t)));

// ---------- open trades as simple cards ----------
const tradeKey = x => String(x.id || ['t', 'd', 'kind', 'strike', 'expiry'].map(k => x[k] ?? '').join('|'));
function autoMark(x){ const m = store.get('watchNow', null)?.marks?.[tradeKey(x)]; return m && m.on >= x.d ? m : null; }
function tradeAlerts(x){ return (store.get('watchNow', null)?.alerts || []).filter(a => a.id === tradeKey(x)); }
const tradeName = x => { const n = x.strategy || KIND[x.kind] || 'Trade', legs = tradeLegs(x), d = legs.length === 1 ? legs[0].side * (legs[0].type === 'C' ? 1 : -1) : {'Bull call spread':1, 'Bull put spread':1, 'Diagonal spread':1, 'Bear put spread':-1, 'Bear call spread':-1}[n]; return x.kind === 'shares' ? `${x.qty} shares` : d > 0 ? `${n}: up is good` : d < 0 ? `${n}: down is good` : n; };
function trackBar(x, now){
  const a = pnl(x, tradeNumber(x.stop)), b = pnl(x, tradeNumber(x.target));
  if (!(a < 0) || !(b > 0) || now == null) return now == null ? '' : `<p>Now <b class="${tone(now)}">${wholeGain(now)}</b></p>`;
  const at = v => Math.min(100, Math.max(0, (v - a) / (b - a) * 100));
  return `<div class="track"><s style="left:${at(0)}%"></s><i style="left:${at(now)}%"></i><em style="left:${Math.min(86, Math.max(14, at(now)))}%">Now ${wholeGain(now)}</em></div><div class="ends"><span>Get out at ${wholeGain(a)}</span><span>Take profit at ${wholeGain(b)}</span></div>`;
}
function needsAction(r){
  const al = tradeAlerts(r.x).filter(a => a.urgent);
  if (al.length) return al[0].text.replace(/^[^:]*:\s*/, '');
  return r.flags.find(f => /stop$|target$|Expiry week|Past expiry|time stop|Plan review due/.test(f) && !/^No stop/.test(f)) || '';
}
function tradeCard(r){
  const {x, i} = r, act = needsAction(r), end = x.reviewDay || (x.expiry ? addDays(x.expiry, -21) : '');
  return `<div class="card trade-card${act ? ' act' : ''}"><div class="section-head"><h2>${esc(x.t)} <span class="mute">${esc(tradeName(x))}</span></h2></div>
    ${trackBar(x, r.profit)}
    <p>${act ? `<b class="bad">! ${esc(act[0].toUpperCase() + act.slice(1))}</b>` : `<b class="good">✓ Nothing to do.</b> The app watches it.`}${end && !act ? ` Last day to hold: ${shortDay(end)}.` : ''}${r.mark == null && !r.share ? ' <span class="mute">The first price comes tonight.</span>' : ''}</p>
    <div class="tools"><button onclick="closeTrade(${i})">I closed it</button><button onclick="go('${esc(x.t)}')">See the stock</button><button onclick="openJournal();editTrade(${i})">Change</button></div></div>`;
}
const openCards = () => portfolio().map(tradeCard).join('');

// ---------- Today ----------
const clock12 = t => { const [h, m] = t.split(':').map(Number); return `${h % 12 || 12}:${String(m).padStart(2, '0')} ${h < 12 ? 'AM' : 'PM'}`; };
const PLAIN_EVENTS = [[/core pce|pce price/i, 'Inflation (PCE)'], [/\bcpi\b/i, 'Inflation (CPI)'], [/\bppi\b/i, 'Producer prices (PPI)'], [/non-farm|nonfarm|employment situation/i, 'Jobs report'], [/unemployment rate/i, 'Unemployment'], [/unemployment claims/i, 'New jobless claims'], [/fomc.*minutes/i, 'Notes from the last Fed meeting'], [/fomc|federal funds|fed interest/i, 'Fed decision'], [/consumer confidence/i, 'Consumer confidence'], [/consumer sentiment/i, 'Consumer mood'], [/retail sales/i, 'Retail sales'], [/\bgdp\b/i, 'Growth of the economy (GDP)'], [/nyse early close/i, 'Stock market closes early'], [/nyse closed/i, 'Stock market closed']];
const plainEvent = t => PLAIN_EVENTS.find(([r]) => r.test(t))?.[1] || t;
function comingUp(){
  const rows = econ().filter(e => !eventPast(e) && ['High', 'Medium'].includes(e.impact) && days(TODAY, e.d) <= 10).map(e => ({d:e.d, time:e.time, big:e.impact === 'High', hours:/^NYSE/.test(e.t), t:plainEvent(e.t), when:relativeDay(e.d) + (/NYSE closed/.test(e.t) ? '' : ' ' + clock12(e.time))}));
  const by = new Map(); for (const r of rows){ const k = r.d + r.time, q = by.get(k); if (q){ q.n++; q.big ||= r.big; if (r.big && !q.lead){ q.t = r.t; q.lead = true; } } else by.set(k, {...r, n:1, lead:r.big}); }
  const list = [...by.values()].map(r => ({...r, sub:r.hours ? 'No news. Only the hours change' : r.big ? 'Big effect. Prices can jump' : 'Medium effect'})).slice(0, 3);
  for (const e of upcomingEarnings(45).filter(e => !dateConflict(e.t)).slice(0, 2)) list.push({d:e.d, time:'23', t:`${e.t} reports earnings`, sub:'Prices can jump', when:shortDay(e.d), go:e.t});
  return list.sort((a, b) => (a.d + a.time).localeCompare(b.d + b.time)).slice(0, 4);
}
function answerBox(){
  const old = priceDateWarning('SPY'), pause = pauseReason(), act = (readJournal() ? portfolio() : []).filter(needsAction);
  const views = TICK.map(t => [t, setupView(t)]), ready = views.filter(([, x]) => x?.verdict === 'Setup ready'), early = views.filter(([, x]) => x?.verdict === 'Early');
  const box = (tone, head, body) => `<div class="card answer ${tone}"><h1>${head}</h1>${body}</div>`;
  if (old) return box('gold', 'Prices are old', '<p>Do not trade from this page now. It will update by itself after the next close.</p>');
  if (act.length) return box('bad-edge', act.length === 1 ? '1 trade needs you' : `${act.length} trades need you`, act.map(r => `<p><b>${esc(r.t)}</b>: ${esc(needsAction(r))}</p><button class="primary" onclick="go('journal')">See my trades</button>`).slice(0, 1).join('') + (act.length > 1 ? `<p class="mute">Also: ${act.slice(1).map(r => esc(r.t)).join(', ')}</p>` : ''));
  if (pause) return box('gold', 'Take a break', `<p>${esc(pause[0].toUpperCase() + pause.slice(1))}. No new trades now. Look at your last trades first.</p><button class="primary" onclick="go('journal')">See my trades</button>`);
  if (ready.length){ const [t, x] = ready[0], m = x.main; return box('blue', ready.length === 1 ? '1 trade is ready' : `${ready.length} trades are ready`, `<p><b>${esc(t)}</b>: ${betText(x).toLowerCase()}.</p>${x.pro?.length ? `<p class="mute">Why: ${x.pro.slice(0, 3).map(q => esc(factText(q))).join(' · ')}</p>` : ''}<p>You can lose ${whole(m.maxLoss * m.size)} at most.</p><button class="primary" onclick="go('${t}')">See the trade</button>${ready.length > 1 ? `<p class="mute more-ready">Also ready: ${ready.slice(1).map(([q]) => `<button class="link" onclick="go('${q}')">${esc(q)}</button>`).join(' ')}</p>` : ''}`); }
  return box('good-edge', 'Nothing to do today', (readJournal()?.some(openTrade) ? '<p>Your open trades are fine. There is no new trade today.</p>' : `<p>The app checked all ${TICK.length} stocks. None is ready. Waiting is a good trade too.</p>`) + (early.length ? `<p class="mute more-ready">Early, for practice only: ${early.map(([q]) => `<button class="link" onclick="go('${q}')">${esc(q)}</button>`).join(' ')}</p>` : ''));
}
function setupNudge(){
  if (!window.__user) return `<button class="row-link nudge" onclick="window.__signin&&window.__signin()"><span><b>Sign in to see your own trades</b><small>This page shows an example account of $10,000</small></span><span>→</span></button>`;
  return optSettings().easy ? '' : `<button class="row-link nudge" onclick="go('setup')"><span><b>Set up once: 3 questions</b><small>Then the app sets all your limits by itself</small></span><span>→</span></button>`;
}
// The stocks closest to a breakout, one level each. Match watch.early_list in the job.
const earlyPicks = (most = 5) => TICK.filter(t => DATA[t].early?.length && !DATA[t].knife && barDate(t) === barDate('SPY')).map(t => ({t, ...DATA[t].early[0]}))
  .sort((a, b) => a.atrs - b.atrs || b.n - a.n || (a.t < b.t ? -1 : 1)).slice(0, most);
function earlyCard(){
  if (priceDateWarning('SPY') || !TICK.some(t => DATA[t].early)) return '';
  const rows = earlyPicks().map(r => { const now = stockQuote(r.t).price, over = now > r.level, holds = over && now === DATA[r.t].c.at(-1);
    return `<button class="row-link" onclick="go('${r.t}')"><span><b>${esc(r.t)}</b><small>${holds ? 'Breaks out if the next close stays above this' : over ? `Over it now at $${f2(now)}. Not proven until the 4 PM close` : `Needs a close above its ${r.kind === 'line' ? 'falling line' : 'resistance'}`}</small></span><span class="when"><b>$${f2(r.level)}</b><small>${holds ? 'has to hold' : over ? 'over it' : num((r.level / now - 1) * 100) + '% away'}</small></span></button>`; });
  return `<h2>Close to breaking out</h2><div class="list">${rows.join('') || '<p class="mute">No stock is close tonight.</p>'}</div>
    <p class="mute small">Practice only. We did not test these early alerts.${rows.length && window.__user ? ' You get a Telegram message when one goes over its price.' : ''}</p>`;
}
function simpleToday(){
  const views = TICK.map(t => [t, setupView(t)]), wait = views.filter(([, x]) => x?.verdict === 'Wait'), cards = readJournal() ? openCards() : '<p class="bad">Your trades could not be loaded. Reload the page.</p>', news = (PULSE().items || []);
  const soonList = comingUp(), D = Object.fromEntries(TICK.map(t => [t, decision(t)])), saved = barDate('SPY'), aligned = TICK.filter(t => barDate(t) === saved), ranked = {confirmed:0, breakout:1, setting_up:2};
  const shortlist = aligned.filter(t => D[t].word !== 'Skip' && !DATA[t].knife && Object.hasOwn(ranked, stageOf(DATA[t])) && !(breakAge(DATA[t]) > 15)).sort((a, b) => ranked[stageOf(DATA[a])] - ranked[stageOf(DATA[b])] || (breakAge(DATA[a]) ?? 99) - (breakAge(DATA[b]) ?? 99));
  return `<div class="col full today"><p class="date-line">${dayName(TODAY)} · prices from ${shortDay(saved)}</p>
    <div class="two"><div class="main-col">${answerBox()}${setupNudge()}
    ${cards ? `<h2>Your trades</h2>${cards}` : ''}
    ${starCard()}
    ${earlyCard()}
    ${wait.length ? `<h2>Almost ready</h2><div class="list">${wait.slice(0, 5).map(([t, x]) => stockLine(t, x)).join('')}</div>` : ''}
    </div><div class="side-col"><h2>Coming up</h2><div class="list">${soonList.map(e => `<button class="row-link" onclick="go('${e.go || 'calendar'}')"><span><b>${esc(e.t)}</b><small>${e.sub}${e.n > 1 ? ` · ${e.n} reports` : ''}</small></span><small class="when">${esc(e.when)}</small></button>`).join('') || '<p class="mute">Nothing big in the next days.</p>'}</div>
    <h2>Market</h2><div class="list">${['SPY', 'QQQ'].filter(t => DATA[t]).map(t => { const w = trendWhy(t).word; return `<button class="row-link stock-line" onclick="go('${t}')"><span><b>${t}</b><small>${t === 'SPY' ? '500 big US companies' : 'Big tech companies'}</small></span>${spark(DATA[t].c.slice(-30))}<b class="word ${w === 'Up' ? 'good' : w === 'Down' ? 'bad' : 'mute'}">${{Up:'▲ Trend up', Down:'▼ Trend down', Mixed:'◆ Mixed'}[w] || 'No data'}</b></button>`; }).join('')}</div>
    ${changedCard()}
    ${news.length ? `<h2>News</h2><div class="list news">${news.slice(0, 3).map(x => article(x, true)).join('')}</div>` : ''}</div></div>
    <details class="card fold" id="more-today"><summary>More about the market</summary><div class="dashboard">${marketCard()}${morningReview()}${eventPanel()}${setupPanel(D, shortlist, aligned, priceDateWarning('SPY'))}${newsPulse()}${callsCard()}${marketBrief()}${analystPanel()}</div></details>
  </div>`;
}

// ---------- one stock: the answer, the trade, the reason ----------
function ticket(t, x){
  const m = x.main, n = m.size, end = exitMoney(m), wrong = wrongText(t, x), mixed = m.legs.some(q => q.exp !== m.exp), inst = m.legs.every(q => q.bid >= 0 && q.ask > 0) ? Math.abs(m.legs.reduce((v, q) => v + (q.side > 0 ? q.ask : -q.bid), 0)) : m.net, limit = m.net + (inst - m.net) / 2, stage = store.get('paper', null)?.stats?.n || 0;
  return `<div class="card ticket"><h2>The trade</h2>
    <div class="sc-facts"><div><small>Most you can lose</small><b class="bad">${whole(m.maxLoss * n)}</b></div><div><small>Most you can make</small><b class="good">${mixed ? 'It depends' : m.maxProfit == null ? 'No limit' : whole(m.maxProfit * n)}</b></div><div><small>Rough chance to make money</small><b>${m.chance == null ? '—' : Math.round(m.chance * 100) + '%'}</b></div></div>
    ${stage < 20 ? `<p class="practice"><b>Practice first.</b> ${stage} of 20 practice trades are finished. Until then use no real money, or very little. The app makes the practice trades by itself.</p>` : ''}
    <p><b>Type this in Wealthsimple:</b></p><ol>${[...m.legs].sort((a, b) => b.side - a.side).map(q => `<li>${q.side > 0 ? 'Buy' : 'Sell'} ${n} ${esc(t)} <b>$${q.strike} ${q.type === 'C' ? 'call' : 'put'}</b>, ${longDay(q.exp)}</li>`).join('')}<li>One order for all parts. Limit price <b>$${m.net.toFixed(2)}</b>, and never ${m.credit ? 'less' : 'more'} than $${limit.toFixed(2)}</li></ol>
    <p class="mute">Not in the first or last 15 minutes of the day. Look at the price again before you send it.</p>
    <p><b>When to get out:</b> take profit at about ${wholeGain(end.win)}, stop at about ${wholeGain(-end.loss)}, or on ${shortDay(m.exits.review || m.exp)}.${wrong ? ` Also if ${wrong}.` : ''}</p>
    ${m.legs.length > 1 && !mixed || m.legs.length === 1 ? payoffSvg(m.legs, m.net, m.credit, DATA[t].c.at(-1), 's') : ''}
    <button class="primary" onclick="placeTrade('${t}')">I placed this trade</button>
    <p class="mute small">The app never places orders for you. <button class="link" onclick="go('learn:${School.slug(m.name)}')">What is a ${esc(m.name.toLowerCase())}?</button></p></div>`;
}
// Early idea: what the app follows with pretend money. No order steps and no "I placed this trade" button.
function practiceTicket(t, x){
  const m = x.main, n = m.size;
  return `<div class="card ticket"><h2>The practice trade</h2><p class="practice"><b>Practice only. Not tested.</b> Do not use real money for this one.</p>
    <p>${esc(legText(m))} · ${longDay(m.exp)}</p>
    <div class="sc-facts"><div><small>Most it can lose</small><b class="bad">${whole(m.maxLoss * n)}</b></div><div><small>Size</small><b>Half of normal</b></div></div>
    <p><b>It ends</b> if ${esc(t)} closes under $${f2(x.direction.wrong)}, the price it broke over.</p>${practiceState(t)}</div>`;
}
// The money at the planned exits. The stop can never cost more than the most the trade can lose.
function exitMoney(m){
  const [good, bad] = exitNums(m), k = 100 * m.size;
  return {win:(m.credit ? m.net - good : good - m.net) * k, loss:Math.min((m.credit ? bad - m.net : m.net - bad) * k, m.maxLoss * m.size)};
}
// How many of 100 trades must win to end at zero, next to the app's own guess. Share plans protect or rent shares, so they have no such number.
function winMath(x){
  const m = x?.main;
  if (!m?.size || sharePlans.includes(m.name)) return null;
  const {win, loss} = exitMoney(m);
  return win > 0 && loss > 0 ? {win, loss, need:Math.ceil(loss / (win + loss) * 100 - 1e-9), guess:m.chance == null ? null : Math.round(m.chance * 100)} : null;
}
// The closing prices that prove a trade wrong: [price, 'over' or 'under'].
function wrongLevels(x){
  const d = x?.direction, n = x?.main?.name;
  if (!d || !n || movePlans.includes(n) || sharePlans.includes(n)) return [];
  if (x.bucket === 'Range') return [n !== 'Bear call spread' && [d.lo, 'under'], n !== 'Bull put spread' && [d.hi, 'over']].filter(q => q && q[0] > 0);
  return d.wrong > 0 ? [[d.wrong, x.bucket === 'Up' ? 'under' : 'over']] : [];
}
const wrongText = (t, x) => { const l = wrongLevels(x); return l.length ? `${esc(t)} closes ${l.map(([p, side]) => `${side} $${f2(p)}`).join(' or ')}` : ''; };
const wrongOnChart = t => { const x = setupView(t); return ['Setup ready', 'Early'].includes(x?.verdict) ? wrongLevels(x) : []; };
function wrongMarks(list, Y, right){
  return list.map(([p, side]) => { const y = Y(p), words = `Wrong ${side} $${f2(p)}`, w = words.length * 6.6 + 14;
    return `<line x1="0" x2="${right}" y1="${y}" y2="${y}" stroke="var(--dn)" stroke-width="2" stroke-dasharray="8 4"/><rect x="0" y="${y - 10}" width="${w}" height="20" rx="5" fill="var(--dn)"/><text class="wrong-mark" x="7" y="${y + 4}" style="fill:var(--onfill);font-weight:650">${words}</text>`; }).join('');
}
const factText = q => typeof q === 'string' ? q : q.t;
// The idea in two short sentences: what the app sees, and where the trade makes money.
function ideaText(t, x){
  const d = x.direction || {}, m = x.main, n = esc(t), px = DATA[t].c.at(-1);
  const sees = d.app ? `You said ${{Up:'it goes up', Down:'it goes down', Range:'it stays sideways'}[x.bucket] || 'you do not know'}. The app read it as ${esc({Range:'sideways', "Don't know":'not clear'}[d.app] || d.app.toLowerCase())}.`
    : x.early ? `${n} broke out, but its big trend is not up yet.`
    : x.bucket === 'Up' ? `${n} is going up on the daily and the weekly chart.`
    : x.bucket === 'Down' ? `${n} is going down on the daily and the weekly chart.`
    : x.bucket === 'Range' ? `${n} stayed between $${f2(d.lo)} and $${f2(d.hi)} for 40 days.`
    : /knife/i.test(d.why) ? `${n} is falling fast. We wait until it calms down.` : `The daily and the weekly chart of ${n} do not agree.`;
  if (!['Setup ready', 'Early'].includes(x.verdict) || !m) return sees;
  const be = m.be || [], pays = s => payoffAt(m.legs, m.net, m.credit, s) > 0;
  const where = sharePlans.includes(m.name) || m.legs.some(q => q.exp !== m.exp) ? '' : be.length === 1 ? `${pays(be[0] * 1.001) ? 'over' : 'under'} $${f2(be[0])}`
    : be.length === 2 ? pays((be[0] + be[1]) / 2) ? `between $${f2(be[0])} and $${f2(be[1])}` : `under $${f2(be[0])} or over $${f2(be[1])}` : '';
  return `${sees} The plan: ${betText(x)[0].toLowerCase() + betText(x).slice(1)}.${where ? ` On the last day (${longDay(m.exp)}) it makes money if ${n} is ${where}. The last close was $${f2(px)}.` : ''}`;
}
function winBox(x){
  const w = winMath(x);
  if (!w) return '';
  return `<div class="card numbers"><h2>Do the numbers work?</h2><div class="win-math"><div><small>A win makes about</small><b class="good">${wholeGain(w.win)}</b></div><div><small>A loss costs about</small><b class="bad">${wholeGain(-w.loss)}</b></div><div><small>It must win</small><b>${w.need} of 100</b></div><div><small>The app's rough guess</small><b>${w.guess == null ? 'No guess' : `${w.guess} of 100`}</b></div></div>
    <p>${w.guess == null ? 'The app has no guess for this trade, so be extra careful.' : w.guess < w.need ? `<b class="bad">The guess is lower than it needs.</b> With these numbers you lose money over many trades.` : 'The guess is high enough, but it is only a guess.'} <span class="mute">The guess is for the last day. The win and the loss are for the planned exits.</span></p></div>`;
}
const CHECK_NAMES = {'Direction':'Clear direction', 'Reason':'Enough reasons', 'Options price':'IV is known', 'Strategy':'A strategy fits', 'Contract':'Good strikes and dates', 'Easy to trade':'Easy to buy and sell', 'Earnings':'No earnings in the way', 'Market and sector':'Market agrees', 'Size and exits':'Fits your money'};
function whyPanel(t, x){
  if (!x?.checks?.length) return '';
  const ok = x.checks.filter(c => c.ok).length, live = ['Setup ready', 'Early'].includes(x.verdict), pro = (x.pro || []).map(factText), con = (x.con || []).map(factText), warn = (x.warn || []).map(w => w.txt), wrong = live ? wrongText(t, x) : '';
  const head = {'Setup ready':'Why this trade', 'Early':'Why this practice trade', 'Skip':'Why skip it?'}[x.verdict] || 'Why wait?', row = (i, c) => q => `<p><span class="${c}">${i}</span> ${esc(q)}</p>`;
  return `<div class="card why-box"><h2>${head}</h2><p class="idea">${ideaText(t, x)}</p>
    <div class="nine" role="img" aria-label="${ok} of ${x.checks.length} checks passed">${x.checks.map(c => `<i class="${c.ok ? '' : 'miss'}"></i>`).join('')}</div>
    <p><b>${ok} of ${x.checks.length} checks passed.</b>${ok < x.checks.length ? ` Not passed: ${x.checks.filter(c => !c.ok).map(c => (CHECK_NAMES[c.k] || esc(c.k)).toLowerCase().replace(/^iv/, 'IV')).join(', ')}.` : ''}</p>
    ${pro.length || con.length || warn.length ? `<div class="why-two"><div><b>Good signs</b>${pro.slice(0, 6).map(row('✓', 'good')).join('') || '<p class="mute">None found.</p>'}${pro.length > 6 ? `<details class="study-fold"><summary>${pro.length - 6} more</summary>${pro.slice(6).map(row('✓', 'good')).join('')}</details>` : ''}</div>
      <div><b>Bad signs</b>${con.map(row('✕', 'bad')).join('')}${warn.map(row('!', 'bad')).join('')}${con.length + warn.length ? '' : '<p class="mute">The app found none. The trade can still lose.</p>'}</div></div>` : ''}
    ${wrong ? `<p class="wrong-line"><b>We are wrong if</b> ${wrong}. See the red line on the chart.</p>` : ''}
    <p class="practice"><b>Not tested yet.</b> We do not know if these rules make money.${live ? ' The app does not read the news and does not see the option price right now. Look at both first.' : ''}</p>
    <details class="study-fold"><summary>All ${x.checks.length} checks</summary>${x.checks.map(c => `<div class="q"><span><span class="${c.ok ? 'good' : 'bad'}">${c.ok ? '✓' : '✕'}</span> ${CHECK_NAMES[c.k] || esc(c.k)}</span><small class="mute">${esc(c.txt)}</small></div>`).join('')}</details>
    <details class="study-fold"><summary>I see it differently</summary><p class="mute">Pick your direction. Tonight the app looks for a trade that fits it.</p><div class="tools" role="group" aria-label="My direction for ${esc(t)}">${DIR_VIEWS.map(k => `<button aria-pressed="${myView(t) === k}" class="${myView(t) === k ? 'on' : ''}" onclick="setView('${t}', ${myView(t) === k ? 'null' : `'${k.replace("'", "\\'")}'`})">${esc({Range:'Sideways'}[k] || k)}</button>`).join('')}</div></details></div>`;
}
// The stock page. Big screens: chart left, answer and trade right. Phones: answer, why, trade, chart.
function stockColumns(t, chartHtml, levels){
  const x = setupView(t), why = whyPanel(t, x), ready = ['Setup ready', 'Early'].includes(x?.verdict);
  return `<div class="two"><div class="side-col">${stockAnswer(t)}${ready ? levels : why}</div><div class="main-col">${chartHtml}${ready ? why : levels}</div></div>`;
}
function stockAnswer(t){
  const x = setupView(t), v = myView(t), pending = v && x && v !== x.bucket, verdict = !x ? 'Wait' : v === "Don't know" ? 'Skip' : pending ? 'Wait' : x.verdict, [w, c, i] = ANSWER[verdict], ready = verdict === 'Setup ready', early = verdict === 'Early';
  const mine = readJournal() ? portfolio().filter(r => r.t === t) : [], ep = earnPlanOf(t);
  return `<div class="card answer ${ready || early ? 'blue' : verdict === 'Wait' ? 'gold' : 'grey-edge'}"><h1 class="${c}">${i} ${{Ready:'Ready to trade', Early:'Early: practice only', Wait:'Wait', Skip:'Skip it today'}[w]}</h1><p>${esc(pending ? (v === "Don't know" ? 'You chose "Don\'t know", so no trade.' : `You think ${v.toLowerCase()}. The app looks for that trade tonight.`) : plainWhy(t, x))}.</p>${ready && x.pro?.length ? `<p class="mute small why-short">Why: ${x.pro.slice(0, 3).map(q => esc(factText(q))).join(' · ')}</p>` : ''}${ready ? '' : `<p class="mute small">${window.__user && !checkedAt(t) ? 'You get a Telegram message by itself when this turns to Ready.' : 'The app checks it again after every close.'}</p>`}</div>
    ${DATA[t].supBreak ? `<div class="card answer bad-edge lost"><b>${DATA[t].supBreak.stage === 'confirmed' ? 'Its support broke' : 'Careful: its support may be broken'}</b><p>${esc(lostText(DATA[t]))}. It is not back above $${f2(DATA[t].supBreak.top)} yet, so the app will not pick a sold put here by itself.</p></div>` : ''}
    ${mine.length ? `<div class="mine"><h2>Your trade</h2>${mine.map(r => tradeCard(r) + manageTrade(t, r.x, r.i)).join('')}</div>` : ''}
    ${ready || early ? winBox(x) : ''}${ready ? ticket(t, x) : early ? practiceTicket(t, x) : ''}
    ${ep ? `<button class="row-link nudge" onclick="jumpStockSection('opt-setup')"><span><b>Earnings trade: ${earnState(t, ep).ready ? 'ready, half size' : 'wait'}</b><small>Reports ${niceDay(ep.report)}</small></span><span>↓</span></button>` : ''}`;
}

// ---------- one tap: I placed this trade ----------
function tradeFromSetup(t, price, qty){
  const x = setupView(t), m = x?.main;
  if (!m || x.verdict !== 'Setup ready') return null;
  const one = m.legs.length === 1, [g, b] = exitNums(m), shift = price - m.net, d = x.direction || {}, goal = x.prefs?.use ? x.prefs : store.get('goal:' + t, {}), move = movePlans.includes(m.name), own = sharePlans.includes(m.name), next = DATA[t]?.earn?.next?.d;
  const r = {id:newId(), t, kind:setupKind(m), d:TODAY, qty, entry:price, stop:Math.max(.01, b + shift).toFixed(2), target:Math.max(.01, g + shift).toFixed(2), note:x.reason, goal:'', by:'', catalyst:next ? 'Earnings ' + next : '', reviewDay:m.exits.review || (m.exits.time.match(/\d{4}-\d\d-\d\d/) || [''])[0],
    invalid:move ? 'The move is too small by the review day.' : own ? 'My reason to hold the shares changes.' : d.wrong ? 'A close past $' + f2(d.wrong) : x.bucket === 'Range' ? `A close outside $${f2(d.lo)} to $${f2(d.hi)}` : '', exitPlan:[m.exits.profit, m.exits.loss, m.exits.time, m.exits.guide].filter(Boolean).join(' · '), exit:'', wrongLo:'', wrongHi:'', moodIn:'', boxes:true, strategy:m.name, manageGuide:m.exits.guide || '', expiry:m.legs.map(q => q.exp).sort()[0], mark:'', markDay:''};
  if (goal.date >= TODAY && goal.date <= (m.exits.review || m.exp)) Object.assign(r, {goal:String(goal.price), by:goal.date});
  if (one) r.strike = String(m.legs[0].strike); else Object.assign(r, {strike:'', net:m.credit ? 'credit' : 'debit', legs:m.legs.map(l => ({side:l.side, type:l.type, strike:l.strike, exp:l.exp}))});
  if (!move && !own){ if (x.bucket === 'Up') r.wrongLo = d.wrong ?? ''; else if (x.bucket === 'Down') r.wrongHi = d.wrong ?? ''; else if (x.bucket === 'Range'){ if (m.name !== 'Bear call spread') r.wrongLo = d.lo ?? ''; if (m.name !== 'Bull put spread') r.wrongHi = d.hi ?? ''; } }
  r.checkedSetup = {asof:barDate(t), risk:overlayLoss(m, r), limit:riskRoom(t).room, checked:TODAY};
  return r;
}
function simpleDialog(html){ let d = $('#easyDlg'); if (!d){ d = document.createElement('dialog'); d.id = 'easyDlg'; document.body.append(d); } d.innerHTML = html; d.showModal(); return d; }
function placeTrade(t){
  const x = setupView(t), m = x?.main; if (!m || x.verdict !== 'Setup ready') return render();
  simpleDialog(`<form class="close-form" onsubmit="savePlaced(event,'${t}')"><h2>${esc(t)}: check two numbers</h2>
    <label>${m.credit ? 'You collected' : 'You paid'}, per share<input class="field" name="price" type="number" step="any" min="0.01" inputmode="decimal" value="${m.net.toFixed(2)}" required oninput="placedRisk('${t}',this.form)"></label>
    <label>Contracts<input class="field" name="qty" type="number" step="1" min="1" inputmode="numeric" value="${m.size}" required oninput="placedRisk('${t}',this.form)"></label>
    <p id="placed-risk"></p><button class="primary">Save my trade</button> <button type="button" onclick="this.closest('dialog').close()">Cancel</button>
    <small>The exits, the reason and the last day are saved for you.</small></form>`);
  placedRisk(t, $('#easyDlg form'));
}
function placedRisk(t, f){ const r = tradeFromSetup(t, +f.price.value, +f.qty.value), loss = r && maxLossOf(r); $('#placed-risk').innerHTML = loss > 0 ? `By saving you say: I can lose <b>${whole(loss)}</b> and that is fine. I am not chasing a move.` : 'Check the two numbers.'; }
async function savePlaced(e, t){
  e.preventDefault(); const f = e.currentTarget, r = tradeFromSetup(t, +f.price.value, +f.qty.value), loss = r && maxLossOf(r);
  if (!r || !(r.entry > 0) || !Number.isInteger(r.qty) || loss == null) return alert('Check the price and the number of contracts.');
  if (!ownLimit(r.strategy) && loss > riskRoom(t).room + 1e-7 && !confirm(`This can lose ${whole(loss)}. Your limit is ${whole(riskRoom(t).room)}. Save it anyway?`)) return;
  if (pauseReason() && !confirm('You are on a break: ' + pauseReason() + '. Save it anyway?')) return;
  f.closest('dialog').close(); await saveTrades([r, ...trades()]); if (trades().some(q => q.id === r.id)) go('journal');
}

// ---------- My trades ----------
let tradeTab = 'real';
function openJournal(){ if (cur !== 'journal') go('journal'); tradeTab = 'real'; if (!$('#full-journal')) render(); const el = $('#full-journal'); if (el) el.open = true; }
function simpleTrades(){
  if (readJournal() === null) return journalPage();
  const all = trades(), cards = openCards(), s = optSettings(), r = riskRoom(''), a = accountTilt(), p = processScore(all), st = store.get('paper', null)?.stats || {n:0, open:0};
  const real = `<div class="two"><div class="main-col">${pauseBanner()}${cards || `<div class="card"><h2>No open trades</h2><p class="mute">When a trade is ready, tap "I placed this trade" on its page. It shows up here.</p></div>`}
    <button class="wide" onclick="openJournal();newTrade()">Add a trade the app did not suggest</button></div>
    <div class="side-col"><h2>Safety</h2><div class="list"><div class="row-link"><span><b>Money at risk now</b><small>Your limit is ${whole(s.account * s.maxOpen / 100)}</small></span><b>${r.total == null ? '—' : whole(r.total)}</b></div>
      ${a.n ? `<div class="row-link"><span><b>If the market falls 5%</b><small>A guess for all your trades together</small></span><b class="${tone(Math.round(a.down))}">${wholeGain(a.down)}</b></div>` : ''}
      ${r.need ? `<div class="row-link"><span><b>Cash held for sold puts</b><small>You set aside ${whole(s.cash)}</small></span><b>${whole(r.need)}</b></div>` : ''}
      <div class="row-link"><span><b>This week</b><small>The app stops you at −${whole(s.account * s.weeklyStop / 100)} or 3 losses in a row</small></span><b class="${tone(p.weekPL)}">${wholeGain(p.weekPL || 0)}</b></div></div>
    <h2>What you can do better</h2><div class="card"><p>${p.rated.length ? `You followed your plan on ${p.followed} of ${p.rated.length} trades this week.${p.mistakes.length ? ` Most common mistake: ${esc(p.mistakes[0][0].toLowerCase())}.` : ''}` : 'Close a trade first. Then the app shows if you followed your plan.'}</p></div></div></div>
    <details class="card fold" id="full-journal"><summary>Full journal <small>all trades, rolls, reviews</small></summary><div class="old-journal">${journalPage()}</div></details>`;
  const paper = `<div class="two"><div class="main-col"><div class="card"><h2>${Math.min(st.n, 20)} of 20 practice trades finished</h2><div class="nine">${Array.from({length:20}, (_, i) => `<i class="${i < st.n ? '' : 'off'}"></i>`).join('')}</div><p>The app opens and closes them by itself, with pretend money. After 20 you see if the rules make money.</p></div>${paperCard()}</div><div class="side-col">${stageNote()}</div></div>`;
  return `<div class="col full"><h1>My trades</h1><div class="sc-chips" role="group">${[['real', 'Real money'], ['paper', 'Practice']].map(([k, n]) => `<button class="${tradeTab === k ? 'on' : ''}" aria-pressed="${tradeTab === k}" onclick="tradeTab='${k}';render()">${n}</button>`).join('')}</div>${tradeTab === 'real' ? real : paper}</div>`;
}

// ---------- Set up: 3 questions, once ----------
let easy = null;
function setupQuestions(){
  const s = optSettings(); easy ??= {account:s.account, risk:s.risk <= 1 ? 1 : 2, puts:!!s.autoPuts};
  const q = easy, own = TICK.filter(t => goodToOwn(t) && DATA[t].c.at(-1) * 100 <= q.account * .9).sort((a, b) => DATA[a].c.at(-1) - DATA[b].c.at(-1));
  const pick = (k, list) => `<div class="pick">${list.map(([v, a, b]) => `<button aria-pressed="${q[k] === v}" class="${q[k] === v ? 'on' : ''}" onclick="easy.${k}=${v};render()"><b>${a}</b><small>${b}</small></button>`).join('')}</div>`;
  return `<div class="col setup-page"><h1>Set up once</h1><p class="lead">3 questions. The app sets everything else.</p>
    <h2>1. How much money is in your account?</h2><input class="field big-field" type="number" inputmode="numeric" min="0" step="100" aria-label="Account in dollars" value="${q.account}" onchange="easy.account=Math.max(0,Math.min(1e12,+this.value||0));render()">
    <h2>2. How careful do you want to be?</h2>${pick('risk', [[1, 'Very careful', `Lose at most ${whole(q.account * .01)} on one trade`], [2, 'Normal', `Lose at most ${whole(q.account * .02)} on one trade`]])}
    <h2>3. May the app suggest selling puts?</h2><p class="mute">You get paid now. But you may have to buy 100 shares, and they can fall a lot.</p>${pick('puts', [[false, 'No', 'Safest for a small account'], [true, 'Yes', 'Only strong companies and funds']])}
    ${q.puts ? `<p>${own.length ? `Your cash could cover: ${own.slice(0, 5).map(t => `<b>${t}</b> (about ${whole(DATA[t].c.at(-1) * 100)})`).join(', ')}. One of these can use most of your account.` : 'No strong company or fund on your list fits this account size.'}</p>` : ''}
    <div class="card"><b>The app sets these for you</b><p>All trades together: at risk ${whole(q.account * .1)} at most.<br>One group of stocks: ${whole(q.account * .05)} at most.<br>Break for the week: after losing ${whole(q.account * .05)}, or 3 losses in a row.</p></div>
    <button class="primary" onclick="saveEasy()">Save</button>
    ${window.__user ? '' : '<p class="mute small">You are not signed in, so this is saved only in this browser.</p>'}
    <button class="link" onclick="go('setups')">Change each limit yourself</button></div>`;
}
function saveEasy(){
  store.set('optSettings', {account:easy.account, risk:easy.risk, maxOpen:10, maxSymbol:2, maxSector:5, weeklyStop:5, cash:easy.puts ? Math.round(easy.account * .9) : 0, autoPuts:easy.puts, easy:1});
  easy = null; go('home');
}

// ---------- the 4 questions before buying, kept from the old Learn page ----------
function checklists(){
  return `<details class="card fold" id="before-list"><summary>Checklist before you buy shares</summary>${BEFORE.map(([g, items]) => `<h3>${esc(g)}</h3>${items.map(([, txt]) => `<div class="flag"><span class="mute">☐</span><span>${txt}</span></div>`).join('')}`).join('')}<p class="mute">Tick them on the page of each stock, under "Trade planning".</p></details>`;
}
