// Today, Stocks and Calendar pages, price moves, earnings and news. Uses the app script's globals.
const arrow = x => x == null ? '—' : (x > 0 ? '▲ ' : x < 0 ? '▼ ' : '') + Math.abs(x).toFixed(1) + '%';
const tone = x => x == null ? '' : x > 0 ? 'good' : x < 0 ? 'bad' : 'mid';
const cell = x => `<td class="${tone(x)}">${arrow(x)}</td>`;
const SPANS = [['Today', 0, 'open to close'], ['1 day', 1, 'vs yesterday'], ['3 days', 3, 'trading days'], ['5 days', 5, '1 week'], ['1 month', 21, '21 trading days']];

function move(t, n){
  const S = DATA[t], N = S.c.length - 1, base = n ? S.c[N - n] : S.o[N];
  return base == null ? {p: null, d: null} : {p: (S.c[N] / base - 1) * 100, d: S.c[N] - base};
}
function usualDay(S){
  const N = S.c.length - 1;
  let sum = 0;
  for (let i = N - 19; i <= N; i++) sum += Math.abs(S.c[i] / S.c[i-1] - 1) * 100;
  return sum / 20;
}
// Days to the next earnings if it is within 14 days, else null.
function soon(t){
  const C = DATA[t].co, d = C && C.next ? days(TODAY, C.next) : null;
  return d != null && d >= 0 && d <= 14 ? d : null;
}
function warnBadge(t){
  const d = soon(t);
  return d == null ? '' : `<span class="warn">⚠ Earnings ${d === 0 ? 'today' : 'in ' + d + (d === 1 ? ' day' : ' days')}</span>`;
}

function moveTiles(t){
  const S = DATA[t];
  const tiles = SPANS.map(([name, n, sub]) => {
    const m = move(t, n), vs = t === 'SPY' || m.p == null ? null : m.p - move('SPY', n).p;
    return `<div class="tile"><span class="mute">${name}</span> <span class="s">${sub}</span><b class="${tone(m.p)}">${arrow(m.p)}</b>
      <div class="s">${m.d == null ? '' : (m.d >= 0 ? '+$' : '−$') + Math.abs(m.d).toFixed(2)}</div>
      <div class="s">${vs == null ? '' : (vs >= 0 ? 'stronger' : 'weaker') + ' than SPY by ' + Math.abs(vs).toFixed(1) + '%'}</div></div>`;
  }).join('');
  return `<div class="tiles">${tiles}</div><div class="note" style="margin:0 0 14px">A normal day for ${t} moves about <b>${usualDay(S).toFixed(1)}%</b> (average of the last 20 days).${S.ext ? ` After hours: <b class="${tone(S.ext.pct)}">$${f2(S.ext.p)} ${arrow(S.ext.pct)}</b>.` : ''}</div>`;
}

const when = after => after ? 'after close' : 'before open';
function earnCard(t){
  const S = DATA[t], E = S.earn;
  if (!E) return `<div class="card"><h2>Earnings</h2><div class="mute">${S.etf ? 'A fund has no earnings report.' : 'Loads with the next nightly update.'}</div></div>`;
  const avg = k => { const v = E.rows.map(r => r[k]).filter(x => x != null); return v.length ? (v.reduce((a, x) => a + Math.abs(x), 0) / v.length).toFixed(1) + '%' : '—'; };
  return `<div class="card"><h2>Earnings ${warnBadge(t)}</h2>
    <div class="q"><span class="mute">Next report</span><span class="v">${E.next ? `${E.next.d}, ${when(E.next.after)}` : '—'}</span></div>
    <div class="q"><span class="mute">Expected profit per share</span><span class="v">${E.next && E.next.est != null ? E.next.est.toFixed(2) : '—'}</span></div>
    <div class="q"><span class="mute">Usual move after a report: at the open / that day</span><span class="v">${avg('gap')} / ${avg('day')}</span></div>
    <div class="scroll"><table><tr><th>Reported</th><th>Expected</th><th>Came</th><th></th><th>Next open</th><th>That day</th><th>5 days</th><th>1 month</th></tr>
    ${E.rows.map(r => `<tr><td>${r.d}</td><td>${num(r.est, 2)}</td><td>${num(r.act, 2)}</td><td class="${tone(r.sp)}">${r.sp == null ? '' : r.sp >= 0 ? 'beat' : 'miss'}</td>${cell(r.gap)}${cell(r.day)}${cell(r.w)}${cell(r.m)}</tr>`).join('')}</table></div>
    <div class="note">Moves are measured from the last close before the report. "Next open" is the first jump; "That day" is the close of that day. A beat can still fall.</div></div>`;
}
function newsCard(t){
  const n = DATA[t].news || [];
  return `<div class="card news"><h2>News</h2>${n.map(x => `<a href="${x.url.startsWith('https://') ? esc(x.url) : '#'}" target="_blank" rel="noopener noreferrer">${esc(x.t)}<div class="mute" style="font-size:12px">${esc(x.src)} · ${esc(x.at)}</div></a>`).join('') || '<div class="mute">No headlines yet.</div>'}
    <div class="note">Yahoo Finance headlines, updated once each evening.</div></div>`;
}

function keyHtml(){
  const k = [['up','▲ up, good, support (floor), Ready'], ['dn','▼ down, bad, resistance (ceiling)'], ['blue','watch, setting up, helper lines'], ['grey','skip, nothing to do'], ['gold','200-day average, earnings warning']];
  return `<div class="key">${k.map(([c, txt]) => `<span><i style="background:var(--${c})"></i>${txt}</span>`).join('')}</div>`;
}

const upcomingEarnings = max => TICK.filter(t => DATA[t].co && DATA[t].co.next).map(t => ({t, d: DATA[t].co.next, in: days(TODAY, DATA[t].co.next)}))
  .filter(e => e.in >= 0 && e.in <= max).sort((a, b) => a.d.localeCompare(b.d));
const econ = () => (DATA.SPY.econ || []).slice().sort((a, b) => (a.d + a.time).localeCompare(b.d + b.time));
const dayName = d => new Date(d + 'T12:00').toLocaleDateString('en-US', {weekday:'short', month:'short', day:'numeric'});

function today(){
  const col = {Ready:'var(--up)', Watch:'var(--blue)', Skip:'var(--grey)'}, D = Object.fromEntries(TICK.map(t => [t, decision(t)]));
  const groups = [['Ready', 'All checks pass. Take your own final look.'], ['Watch', 'Wait. The reason is on the card.'], ['Skip', 'Weak company or dear price.']].map(([w, why]) => {
    const ts = TICK.filter(t => D[t].word === w);
    return `<div class="gcol"><h2><span class="dot" style="background:${col[w]}"></span>${w} <span class="n">${ts.length}</span></h2><div class="mute" style="font-size:12px;margin:-6px 0 10px">${why}</div>
      ${ts.map(t => { const S = DATA[t], N = lastIdx(S), m = move(t, 1).p;
        return `<div class="tcard" onclick="go('${t}')" style="border-left:3px solid ${col[w]}"><div class="top"><span>${t} ${warnBadge(t)}</span><span>${f2(S.c[N])} <span class="${tone(m)}">${arrow(m)}</span></span></div>${spark(S)}<div class="s"><b>${D[t].why}</b> · ${sentence(t)}</div></div>`; }).join('') || '<div class="mute">none today</div>'}</div>`;
  }).join('');
  const nyNow = new Date().toLocaleDateString('en-CA', {timeZone:'America/New_York'});
  const ev = econ().filter(e => e.impact === 'High' && e.d >= nyNow).slice(0, 6), earn = upcomingEarnings(14);
  const ch = [];
  TICK.forEach(t => { const C = DATA[t].co; if (!C) return; C.updown.forEach(u => { if (days(u.date, TODAY) <= 45 && (u.Action !== 'main' || u.priceTargetAction)) ch.push({t, ...u}); }); });
  ch.sort((a, b) => b.date.localeCompare(a.date));
  return `<h1>Today</h1><div class="mute" style="margin:4px 0 12px">Prices from ${TODAY}. A map, not a buy signal.</div>${keyHtml()}
    <div class="grid2" style="margin-bottom:16px">
      <div class="card"><h2>Big economy events ahead</h2>${ev.map(e => `<div class="q"><span>${dayName(e.d)} <span class="mute">${e.time} NY</span></span><span class="v">${esc(e.t)}</span></div>`).join('') || '<div class="mute">No more big US events in the loaded week.</div>'}</div>
      <div class="card"><h2>Your stocks reporting in 14 days</h2>${earn.map(e => `<div class="q" onclick="go('${e.t}')" style="cursor:pointer"><span><b>${e.t}</b></span><span class="v">${dayName(e.d)} <span class="mute">(${e.in} day${e.in === 1 ? '' : 's'})</span></span></div>`).join('') || '<div class="mute">None.</div>'}</div></div>
    <div class="grid3">${groups}</div>
    <div class="card" style="margin-top:16px"><h2>Analyst changes, last 45 days</h2>${ch.slice(0, 8).map(u => `<div class="q" onclick="go('${u.t}')" style="cursor:pointer"><span><b>${u.t}</b> <span class="mute">${u.date.slice(5)} ${esc(u.Firm)}</span></span><span class="v">${udTxt(u)}</span></div>`).join('') || '<div class="mute">none</div>'}</div>`;
}

function stocksPage(){
  const rows = TICK.map(t => { const S = DATA[t], N = lastIdx(S), O = S.opt;
    return `<tr onclick="go('${t}')" style="cursor:pointer"><td><b>${t}</b> ${warnBadge(t)}</td><td>${f2(S.c[N])}</td>${SPANS.map(([, n]) => cell(move(t, n).p)).join('')}${t === 'SPY' ? '<td class="mute">—</td>' : cell(move(t, 21).p - move('SPY', 21).p)}<td>${usualDay(S).toFixed(1)}%</td><td class="${O.iv1y == null ? '' : O.iv1y < 50 ? 'good' : 'bad'}">${num(O.iv1y)}</td><td>${decision(t).word}</td></tr>`; }).join('');
  return `<h1>Stocks</h1><div class="mute" style="margin:4px 0 12px">How much each price moved. Click a row to open it.</div>
    <div class="tools" style="margin:0 0 12px"><button onclick="go('add')">+ Add stock</button><button onclick="go('find')">Stock finder</button><button onclick="go('journal')">Trade journal</button></div>
    <div class="card scroll"><table><tr><th>Stock</th><th>Price</th>${SPANS.map(([n]) => `<th>${n}</th>`).join('')}<th>vs SPY, 1 month</th><th>Normal day</th><th>Option IV, 1 year</th><th>Verdict</th></tr>${rows}</table></div>
    <div class="note">"Today" = from the open to the close. "1 day" = from yesterday's close. IV under 50 (green) = cheaper long options.</div>`;
}

function calendarPage(){
  const up = upcomingEarnings(120);
  const past = TICK.filter(t => DATA[t].earn && DATA[t].earn.rows.length).map(t => ({t, ...DATA[t].earn.rows[0]})).sort((a, b) => b.d.localeCompare(a.d));
  const ev = econ();
  return `<h1>Calendar</h1><div class="mute" style="margin:4px 0 16px">Know these dates before you buy an option.</div>
    <div class="card"><h2>Next earnings</h2><table><tr><th>Stock</th><th>Date</th><th>In</th><th>When</th><th>Expected profit per share</th></tr>
      ${up.map(e => { const n = DATA[e.t].earn && DATA[e.t].earn.next; return `<tr onclick="go('${e.t}')" style="cursor:pointer"><td><b>${e.t}</b> ${warnBadge(e.t)}</td><td>${dayName(e.d)}</td><td>${e.in} day${e.in === 1 ? '' : 's'}</td><td>${n ? when(n.after) : '—'}</td><td>${n && n.est != null ? n.est.toFixed(2) : '—'}</td></tr>`; }).join('')}</table></div>
    <div class="card scroll" style="margin-top:14px"><h2>Last results: expected vs came</h2><table><tr><th>Stock</th><th>Reported</th><th>Expected</th><th>Came</th><th></th><th>Next open</th><th>That day</th><th>5 days</th><th>1 month</th></tr>
      ${past.map(r => `<tr onclick="go('${r.t}')" style="cursor:pointer"><td><b>${r.t}</b></td><td>${r.d}</td><td>${num(r.est, 2)}</td><td>${num(r.act, 2)}</td><td class="${tone(r.sp)}">${r.sp == null ? '' : r.sp >= 0 ? 'beat' : 'miss'}</td>${cell(r.gap)}${cell(r.day)}${cell(r.w)}${cell(r.m)}</tr>`).join('')}</table></div>
    <div class="card scroll" style="margin-top:14px"><h2>US economy events (Forex Factory)</h2><table><tr><th>Day</th><th style="text-align:left">Time (NY)</th><th style="text-align:left">Event</th><th>Importance</th><th>Expected</th><th>Before</th></tr>
      ${ev.map(e => `<tr style="${e.d < TODAY ? 'opacity:.5' : ''}"><td>${dayName(e.d)}</td><td style="text-align:left">${e.time}</td><td style="text-align:left">${esc(e.t)}</td><td class="${e.impact === 'High' ? 'bad' : 'mid'}">${esc(e.impact)}</td><td>${esc(e.fc) || '—'}</td><td>${esc(e.prev) || '—'}</td></tr>`).join('') || '<tr><td colspan="6" class="mute">Loads with the next nightly update.</td></tr>'}</table>
      <div class="note">The free feed gives one week and shows no actual result. Check forexfactory.com for the result.</div></div>`;
}
