// Home page: SPY / QQQ chart (1W / 1M / 3M), the reason behind the trend word,
// market news and analyst calls saved every 15 minutes by job/pulse.py.
const PULSE = () => window.__PULSE || {};
const RANGES = {'1W': 6, '1M': 22, '3M': 63};
let MR = (() => { try { return localStorage.getItem('sd4:mrange') || '1M'; } catch (e) { return '1M'; } })();
if (!RANGES[MR]) MR = '1M';
const meanAt = (c, n, i = c.length - 1) => i + 1 < n ? null : c.slice(i - n + 1, i + 1).reduce((a, b) => a + b, 0) / n;

// Same rule as job/daily.py: Up = above both averages, Down = under both, Mixed = between.
function trendWhy(t){
  const S = DATA[t];
  if (!S || S.c.length < 200) return {word: 'unavailable', text: 'Needs 200 days of prices.'};
  const px = S.c.at(-1), a50 = meanAt(S.c, 50), a200 = meanAt(S.c, 200);
  const word = px > a50 && px > a200 ? 'Up' : px < a50 && px < a200 ? 'Down' : 'Mixed';
  const side = v => px > v ? 'above' : 'below';
  return {word, a50, a200,
    text: `Close $${f2(px)} is ${side(a50)} its 50-day average ($${f2(a50)}) and ${side(a200)} its 200-day average ($${f2(a200)}).`};
}

function hourlyOk(t){
  const h = (PULSE().hourly || {})[t];
  return h?.length > 7 && h.at(-1)[0].slice(0, 10) >= DATA[t].d.at(-1) ? h : null;
}
function chartPoints(t){
  const S = DATA[t], c = S.c, d = S.d, h = MR === '1W' && hourlyOk(t);
  if (h) {
    const a50 = meanAt(c, 50), a200 = meanAt(c, 200);
    return h.map(([at, v]) => ({label: dayName(at.slice(0, 10)) + ' ' + at.slice(11, 16), short: dayName(at.slice(0, 10)), v, a50, a200}));
  }
  const i0 = Math.max(0, c.length - RANGES[MR]);
  return c.slice(i0).map((v, k) => ({label: dayName(d[i0 + k]), short: dayName(d[i0 + k]), v,
    a50: meanAt(c, 50, i0 + k), a200: meanAt(c, 200, i0 + k)}));
}

const MC = {};
function marketChart(t){
  const S = DATA[t];
  if (!S) return `<div class="mchart"><strong>${t}</strong><p class="mute">No saved price</p></div>`;
  const P = chartPoints(t), W = 520, H = 190, L = 4, R = 54, T = 10, Bm = 22;
  const vals = P.flatMap(p => [p.v, p.a50, p.a200]).filter(Number.isFinite);
  let lo = Math.min(...vals), hi = Math.max(...vals);
  const padY = (hi - lo) * 0.06 || 1; lo -= padY; hi += padY;
  const X = i => L + i * (W - L - R) / Math.max(1, P.length - 1);
  const Y = v => T + (hi - v) / (hi - lo) * (H - T - Bm);
  const path = k => P.map((p, i) => Number.isFinite(p[k]) ? `${X(i).toFixed(1)},${Y(p[k]).toFixed(1)}` : null).filter(Boolean).join(' ');
  const first = P[0].v, last = P.at(-1).v, chg = (last / first - 1) * 100;
  const col = chg >= 0 ? 'var(--up)' : 'var(--dn)';
  const ticks = [0, 0.5, 1].map(f => lo + padY + f * (hi - lo - 2 * padY));
  const tr = trendWhy(t), day = move(t, 1).p;
  MC[t] = {P, X, Y, W, H, T, Bm};
  return `<div class="mchart">
    <div class="mhead"><span><strong>${t}</strong> $${f2(S.c.at(-1))} <b class="${tone(day)}">${pct(day)}</b> <small class="mute">${dayName(barDate(t))} close</small></span>
      <small>${MR}: <b class="${tone(chg)}">${pct(chg)}</b></small></div>
    <div class="mwrap" onmousemove="mcHover(event,'${t}')" onmouseleave="mcHover(null,'${t}')" ontouchmove="mcHover(event.touches[0],'${t}')">
      <div class="mtip" id="tip${t}" hidden></div>
      <svg viewBox="0 0 ${W} ${H}" role="img" aria-label="${t} price, ${MR}, with 50-day and 200-day averages">
        <defs><linearGradient id="mfill${t}" x2="0" y2="1"><stop stop-color="${col}" stop-opacity=".18"/><stop offset="1" stop-color="${col}" stop-opacity="0"/></linearGradient></defs>
        ${ticks.map(v => `<line x1="${L}" x2="${W - R}" y1="${Y(v)}" y2="${Y(v)}" stroke="var(--grid)"/><text x="${W - R + 6}" y="${Y(v) + 4}" class="axis">${f2(v)}</text>`).join('')}
        <polygon points="${X(0)},${H - Bm} ${path('v')} ${X(P.length - 1)},${H - Bm}" fill="url(#mfill${t})"/>
        <polyline points="${path('a200')}" fill="none" stroke="var(--gold)" stroke-width="1.5" stroke-dasharray="6 4"/>
        <polyline points="${path('a50')}" fill="none" stroke="var(--blue)" stroke-width="1.5" stroke-dasharray="3 3"/>
        <polyline points="${path('v')}" fill="none" stroke="${col}" stroke-width="2" stroke-linejoin="round"/>
        <circle cx="${X(P.length - 1)}" cy="${Y(last)}" r="3.5" fill="${col}"/>
        <text x="${L}" y="${H - 6}" class="axis">${esc(P[0].short)}</text>
        <text x="${W - R}" y="${H - 6}" class="axis" text-anchor="end">${esc(P.at(-1).short)}</text>
        <line id="cross${t}" y1="${T}" y2="${H - Bm}" stroke="var(--mute)" stroke-width="1" visibility="hidden"/>
      </svg>
    </div>
    <p class="mtrend"><b class="${tr.word === 'Up' ? 'good' : tr.word === 'Down' ? 'bad' : 'mid'}">Trend ${tr.word.toLowerCase()}</b> · ${esc(tr.text)}</p>
  </div>`;
}
function mcHover(e, t){
  const m = MC[t], tip = document.getElementById('tip' + t), cross = document.getElementById('cross' + t);
  if (!m || !tip || !cross) return;
  if (!e) { tip.hidden = true; cross.setAttribute('visibility', 'hidden'); return; }
  const box = cross.ownerSVGElement.getBoundingClientRect();
  const x = (e.clientX - box.left) / box.width * m.W;
  let i = 0;
  m.P.forEach((p, k) => { if (Math.abs(m.X(k) - x) < Math.abs(m.X(i) - x)) i = k; });
  const p = m.P[i];
  cross.setAttribute('x1', m.X(i)); cross.setAttribute('x2', m.X(i)); cross.setAttribute('visibility', 'visible');
  tip.hidden = false;
  tip.innerHTML = `<b>${esc(p.label)}</b> $${f2(p.v)}<br><span style="color:var(--blue)">50-day</span> ${p.a50 ? '$' + f2(p.a50) : '—'} · <span style="color:var(--gold)">200-day</span> ${p.a200 ? '$' + f2(p.a200) : '—'}`;
  tip.style.left = Math.min(Math.max(0, m.X(i) / m.W * box.width - 70), box.width - 150) + 'px';
}
function marketCard(){
  const hourly = MR === '1W' && hourlyOk('SPY');
  return `<section class="card market" id="mkt">
    <div class="section-head"><h2>Market overview</h2>
      <span class="seg" role="group" aria-label="Chart range">${Object.keys(RANGES).map(r => `<button class="${r === MR ? 'on' : ''}" aria-pressed="${r === MR}" onclick="setMR('${r}')">${r}</button>`).join('')}</span></div>
    <div class="mcharts">${marketChart('SPY')}${marketChart('QQQ')}</div>
    <small class="mlegend"><i class="sw" style="border-color:var(--blue)"></i>50-day average <i class="sw" style="border-color:var(--gold)"></i>200-day average ·
      ${hourly ? 'Hourly prices, last 5 sessions (Yahoo, about 15 min late)' : 'Daily closes'} · Trend: Up = above both averages, Down = below both, Mixed = between</small>
    ${marketContext()}
  </section>`;
}
function setMR(r){
  MR = r;
  try { localStorage.setItem('sd4:mrange', r); } catch (e) {}
  const el = document.getElementById('mkt');
  if (el) el.outerHTML = marketCard();
}

// ---------- market news and analyst calls ----------
const TOPIC_ORDER = ['All', 'Fed & economy', 'Tech & AI', 'Earnings', 'Retail & consumer', 'Energy', 'Markets'];
let NT = 'All';
function pulseAge(){
  const at = PULSE().at;
  if (!at) return '';
  const mins = Math.round((Date.now() - Date.parse(at)) / 6e4);
  return mins < 90 ? `Updated ${mins} min ago` : 'Updated ' + newsTime(at);
}
function newsPulse(){
  const P = PULSE(), items = P.items || [];
  if (!P.at) return '';
  const topics = TOPIC_ORDER.filter(t => t === 'All' || items.some(x => x.topic === t));
  const list = items.filter(x => NT === 'All' || x.topic === NT);
  return `<section class="card news" id="pulse-news">
    <div class="section-head"><h2>Market news</h2><small>${esc(pulseAge())}</small></div>
    <div class="seg topics" role="group" aria-label="News topic">${topics.map(t => `<button class="${t === NT ? 'on' : ''}" aria-pressed="${t === NT}" onclick="setNT(${TOPIC_ORDER.indexOf(t)})">${esc(t)}</button>`).join('')}</div>
    ${list.slice(0, 6).map(x => article(x, true)).join('') || '<p class="mute">No stories in this group.</p>'}
    ${list.length > 6 ? `<details id="more-news"><summary>${list.length - 6} more</summary>${list.slice(6).map(x => article(x, true)).join('')}</details>` : ''}
    <small>CNBC, MarketWatch and Yahoo Finance headlines, last 48 hours. The topic is read from the headline only.${P.issues?.length ? ' Missing: ' + esc(P.issues.join(', ')) + '.' : ''}</small>
  </section>`;
}
function setNT(i){
  NT = TOPIC_ORDER[i] || 'All';
  const el = document.getElementById('pulse-news');
  if (el) el.outerHTML = newsPulse();
}
function callsFor(t){ return (PULSE().calls || []).filter(x => !t || x.symbols.includes(t)); }
function callsCard(t){
  const calls = callsFor(t);
  if (!PULSE().at) return '';
  return `<section class="card news" id="analyst-calls">
    <div class="section-head"><h2>Analyst calls${t ? '' : ' · news'}</h2><small>Last 7 days · ${esc(pulseAge())}</small></div>
    ${calls.slice(0, 6).map(x => article(x, true)).join('') || `<p class="mute">No upgrades, downgrades or price-target changes in the news${t ? ' for ' + esc(t) : ''} this week.</p>`}
    ${calls.length > 6 ? `<details id="more-calls"><summary>${calls.length - 6} more</summary>${calls.slice(6).map(x => article(x, true)).join('')}</details>` : ''}
    <small>Upgrades, downgrades, price targets and strategist calls from finance news (Google News, known publishers only). Prices often move on the call itself; check the article.</small>
  </section>`;
}

// Earnings released after the nightly run: the 15-minute job (pulse.earn) has the result first.
// Adds it as the newest report row and clears the old "next" date until the nightly job catches up.
function applyLiveEarn(data, pulse){
  for (const [t, e] of Object.entries(pulse?.earn || {})) {
    const S = data[t];
    if (!S?.earn || e.act == null) continue;
    if (!S.earn.rows.some(r => r.d === e.d))
      S.earn.rows.unshift({d: e.d, after: e.session === 'after', est: e.est, act: e.act, sp: e.sp, gap: null, day: null, w: null, m: null, live: e.px || {}});
    if (S.earn.next?.d === e.d) S.earn.next = null;
    if (S.co?.next === e.d) S.co.next = null;
  }
}
