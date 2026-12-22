// Today, Stocks and Calendar pages, price moves, earnings and news. Uses the app script's globals.
const arrow = x => x == null ? '—' : (x > 0 ? '▲ ' : x < 0 ? '▼ ' : '') + Math.abs(x).toFixed(1) + '%';
const tone = x => x == null ? '' : x > 0 ? 'good' : x < 0 ? 'bad' : 'mid';
const cell = x => `<td class="${tone(x)}">${arrow(x)}</td>`;
const SPANS = [['Session', 0, 'open to close'], ['1 day', 1, 'vs yesterday'], ['3 days', 3, 'trading days'], ['5 days', 5, '1 week'], ['1 month', 21, '21 trading days']];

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
function dateConflict(t){
  const s = DATA[t];
  return !!(s.co?.next && s.earn?.next?.d && s.co.next !== s.earn.next.d);
}
function reportInfo(t){
  const s = DATA[t], n = s.earn?.next, date = s.co?.next;
  if (dateConflict(t)) return {label:'Verify earnings date', call:''};
  if (!date || date < TODAY || n?.d !== date) return {label:'Time unknown', call:''};
  // Legacy snapshots used a noon cutoff. Wait for an exchange-aware refresh.
  const session = n.session;
  const timing = session === 'before' ? 'Before open' : session === 'after' ? 'After close' :
    session === 'during' ? 'During trading' : 'Time unknown';
  const call = n.callET ? 'Call ' + n.callET + ' ET' : '';
  const label = timing + (n.estimated ? ' (estimated)' : '');
  return {label, call, session};
}
function reportText(t){
  const {label,call} = reportInfo(t);
  return '<span class="release-time">' + esc(label) + '</span>' +
    (call ? ' · <span class="call-time">' + esc(call) + '</span>' : '');
}
function warnBadge(t, withCall=false){
  if (dateConflict(t)) return '<span class="warn">Verify earnings date</span>';
  const d = soon(t);
  if (d == null) return '';
  const date = d === 0 ? 'today' : d === 1 ? 'tomorrow' : 'in ' + d + ' days';
  return `<span class="warn earnings-flag">⚠ Earnings ${date}${withCall ? '<span class="release-detail">' + reportText(t) + '</span>' : ' · ' + esc(reportInfo(t).label)}</span>`;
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

// The move the options priced in, saved each night before the report (daily.earn_moves). Yahoo can shift a report by a day or two.
function savedMove(t, d){
  const M = DATA[t].earnMoves || {}, key = Object.keys(M).filter(k => Math.abs(days(k, d)) <= 3).sort((a, b) => Math.abs(days(a, d)) - Math.abs(days(b, d)))[0];
  return key ? M[key] : null;
}
const movedCell = (t, r) => { const v = savedMove(t, r.d); return v == null ? '<td class="mute">not saved</td>' : `<td>±${v}%${r.day == null ? '' : `<small class="mute"> ${Math.abs(r.day) > v ? 'moved more' : 'moved less'}</small>`}</td>`; };
function earnCard(t){
  const S = DATA[t], E = S.earn;
  if (!E) return `<div class="card"><h2>Earnings</h2><div class="mute">${S.etf ? 'A fund has no earnings report.' : 'Loads with the next nightly update.'}</div></div>`;
  const avg = k => { const v = E.rows.map(r => r[k]).filter(x => x != null); return v.length ? (v.reduce((a, x) => a + Math.abs(x), 0) / v.length).toFixed(1) + '%' : '—'; };
  const next = !dateConflict(t) && S.co?.next >= TODAY ? S.co.next : null;
  return `<div class="card"><h2>Earnings</h2>
    <div class="q"><span class="mute">Next report</span><span class="v">${next ? esc(next) + ' · ' + reportText(t) : dateConflict(t) ? 'Verify earnings date' : 'Date unknown'}</span></div>
    <div class="q"><span class="mute">Expected profit per share</span><span class="v">${next && E.next?.d === next && E.next.est != null ? E.next.est.toFixed(2) : '—'}</span></div>
    <div class="q"><span class="mute">Move the options expect now</span><span class="v">${next && savedMove(t, next) != null ? '±' + savedMove(t, next) + '%' : 'Shows in the 10 days before'}</span></div>
    <div class="q"><span class="mute">Usual move after a report: at the open / that day</span><span class="v">${avg('gap')} / ${avg('day')}</span></div>
    <div class="scroll"><table><tr><th>Reported</th><th>Expected</th><th>Came</th><th></th><th>Options expected</th><th>Next open</th><th>That day</th><th>5 days</th><th>1 month</th></tr>
    ${E.rows.map(r => `<tr><td>${r.d}</td><td>${num(r.est, 2)}</td><td>${num(r.act, 2)}</td><td class="${tone(r.sp)}">${r.sp == null ? '' : r.sp >= 0 ? 'beat' : 'miss'}</td>${movedCell(t, r)}${cell(r.gap)}${cell(r.day)}${cell(r.w)}${cell(r.m)}</tr>`).join('')}</table></div>
    <div class="note">"Options expected" is the move the option prices showed on the evening before the report day. The app saves it since December 2026. Moves are measured from the last close before the report. "Next open" is the first jump; "That day" is the close of that day. A beat can still fall.</div></div>`;
}
function newsTime(at){
  if (!at || !at.includes('T') || !Number.isFinite(Date.parse(at))) return at || 'Time unknown';
  const parts = Object.fromEntries(easternClock.formatToParts(new Date(at)).map(x => [x.type,x.value]));
  return dayName(parts.year + '-' + parts.month + '-' + parts.day) + ' · ' + parts.hour + ':' + parts.minute + ' ET';
}
function article(x, showSymbols=false){
  if (!x?.url?.startsWith('https://')) return '';
  const tags = showSymbols ? (x.symbols || []).filter(t=>TICK.includes(t)).join(' · ') : '';
  return `<a class="story" href="${esc(x.url)}" target="_blank" rel="noopener noreferrer">
    <small>${tags ? '<b>'+esc(tags)+'</b> &nbsp; ' : ''}${esc(x.src || 'Yahoo Finance')} · ${esc(newsTime(x.at))}</small>
    ${esc(x.t)} <span aria-hidden="true">↗</span></a>`;
}
function newsCard(t){
  const fresh = [...((window.__PULSE || {}).items || []), ...(DATA.SPY.brief?.items || [])].filter(x => x.symbols?.includes(t));
  const seen = new Set(fresh.map(x=>x.t));
  const n = [...fresh, ...(DATA[t].news || []).filter(x=>!seen.has(x.t))];
  return `<div class="card news"><h2>News and filings</h2>${n.map(x=>article(x)).join('') || '<div class="mute">No headlines saved.</div>'}
    <div class="note">Saved feed matches may cover other companies. Check the original source.</div></div>`;
}

function recentQuotes(clock){
  const b = DATA.SPY.brief;
  if (!b || b.at.slice(0,10) !== clock.date || clock.time >= '09:30') return [];
  const mins = time => 60 * +time.slice(0,2) + +time.slice(3,5);
  return Object.entries(b.quotes || {}).filter(([t,q])=>{
    if (!q?.at || !Number.isFinite(q.pct) || !TICK.includes(t) || barDate(t) !== b.since.slice(0,10)) return false;
    const age = mins(clock.time) - mins(q.at);
    return age >= 0 && age <= 20;
  }).sort((a,b)=>Math.abs(b[1].pct)-Math.abs(a[1].pct));
}
function marketBrief(){
  const b = DATA.SPY.brief;
  if (!b) return '<p class="mute brief-empty">No news update saved. Individual headlines are under each stock.</p>';
  const items = b.items.filter(x=>x.symbols.some(t=>TICK.includes(t)));
  const date = b.at.slice(0,10), time = b.at.slice(11,16);
  const sameDay = date === TODAY && time <= etTime && b.since.slice(0,10) === barDate('SPY');
  const morning = b.mode === 'premarket';
  const latest = sameDay && (!morning || etTime < '09:30') && !priceDateWarning('SPY');
  const quotes = recentQuotes({date:TODAY,time:etTime});
  const heading = latest ? 'Since the close' : 'Saved news';
  const status = sameDay ? time + ' ET' : newsTime(b.at);
  const gap = b.issues.length ? ' · Partial' : '';
  const preview = latest ? items.slice(0,2) : [];
  const more = items.slice(preview.length);
  return `<section class="card brief news"><div class="section-head"><h2>${heading}</h2><small>${esc(status)}${gap}</small></div>
    ${latest && morning ? `<div class="pre"><small>Premarket vs close · Largest moves available, ET</small>
      ${quotes.length ? quotes.slice(0,3).map(([t,q])=>`<span><b>${esc(t)}</b> <span class="${tone(q.pct)}">${pct(q.pct)}</span> (${esc(q.at)})</span>`).join('') : 'No recent quotes available.'}</div>` : ''}
    ${preview.map(x=>article(x,true)).join('')}
    ${items.length ? '' : '<p class="mute">No timestamped stories saved for this window.</p>'}
    <details id="market-news"><summary>${more.length ? more.length + ' more · ' : ''}Sources and coverage</summary>
      <small>From ${esc(newsTime(b.since))} to ${esc(newsTime(b.at))}. Symbols identify the feeds that listed each story. SEC entries link to filings. Some publishers may require a subscription.</small>
      ${b.issues.length ? '<small>'+b.issues.map(esc).join(' · ')+'</small>' : ''}
      ${more.map(x=>article(x,true)).join('')}
    </details></section>`;
}

// Use the exchange clock for events and the date of the daily bar for prices.
const easternClock = new Intl.DateTimeFormat('en-CA', {
  timeZone: 'America/New_York', year:'numeric', month:'2-digit', day:'2-digit',
  hour:'2-digit', minute:'2-digit', hourCycle:'h23'
});
function marketClock(){
  const p = Object.fromEntries(easternClock.formatToParts(new Date()).map(x => [x.type, x.value]));
  return {date: `${p.year}-${p.month}-${p.day}`, time: `${p.hour}:${p.minute}`};
}
const barDate = t => DATA[t]?.d.at(-1);
// Coarse guard for old snapshots. Allow a weekend plus a market holiday.
function priceDateWarning(t){
  const age = days(barDate(t),TODAY);
  return barDate(t) !== barDate('SPY') || !(age >= 0 && age <= 4);
}
const upcomingEarnings = max => TICK.filter(t => DATA[t].co?.next)
  .map(t => ({t, d: DATA[t].co.next, in: days(TODAY, DATA[t].co.next)}))
  .filter(e => e.in >= 0 && e.in <= max).sort((a, b) => a.d.localeCompare(b.d));
function calendarSnapshot(){
  const p=window.__PULSE || {}, spy=DATA.SPY;
  const primary=p.econ && (p.econAt||'')>=(spy.econAt||'') ? p : spy;
  const rows=(primary.econ||[]).map(e=>({...e}));
  // A newer SPY refresh may have only weekly forecasts. Keep supplemental dates.
  if(primary===spy){
    for(const r of p.econ||[]){
      const same=rows.find(e=>e.d===r.d && e.time===r.time && e.t===r.t);
      if(same) Object.assign(same,{why:r.why,act:r.act,actSource:r.actSource,actFor:r.actFor});
      else if(r.source) rows.push(r);
    }
  }
  return {rows:rows.sort((a,b)=>(a.d+a.time).localeCompare(b.d+b.time)),
    at:primary.econAt, cached:primary.econCached || p.econCached, gaps:p.calendarGaps||[]};
}
const econ=()=>calendarSnapshot().rows;
function scheduleStatus(){
  const {at,cached,gaps}=calendarSnapshot();
  const old=!at || Date.now()-Date.parse(at)>86400000;
  return `<small class="calendar-status ${old||cached?'warn':'mute'}">Weekly forecast ${at?esc(newsTime(at)):'unavailable'}${cached||old?' · Check for changes':''}${gaps.length?' · Partial coverage for '+esc(gaps.join(', ')):''}</small>`;
}
function marketContext(){
  const c=window.__PULSE?.context;
  if(!c || c.day!==barDate('SPY')) return '';
  const v=c.values?.['^VIX'], y=c.values?.['^TNX'], [best,worst]=c.sectors||[];
  const cell=(title,value)=>`<div><small>${title}</small><b>${value}</b></div>`;
  return `<div class="market-strip">${cell('VIX',v?f2(v.v):'—')}${cell('US 10-year',y?y.v.toFixed(2)+'%':'—')}
    ${best?cell('Strongest ETF',esc(best[1])+' '+pct(best[0]))+cell('Weakest ETF',esc(worst[1])+' '+pct(worst[0])):''}</div>
    <details id="context-help" class="context-help"><summary>${dayName(c.day)} close · What do these mean?</summary>
    <p>VIX reflects the size of moves priced into S&amp;P 500 options over 30 days. It can rise on worries in either direction. The 10-year Treasury yield is a borrowing benchmark. Higher yields can pressure growth stocks.</p>
    <p>Strongest and weakest compare one-day price changes across 11 US sector ETFs. These are saved Yahoo closes. A missing reading stays blank.</p></details>`;
}
function eventTime(e){return e.t==='NYSE closed'?'All day':e.time+' ET'}
function calendarRows(rows){
  return rows.map(e=>`<div class="release-row">
    <div><b>${esc(relativeDay(e.d))}</b><small>${esc(eventTime(e))}</small></div>
    <div><b>${e.impact==='High'?'<span class="priority">Key</span> ':''}${esc(e.t)}</b>
    <small>${econLine(e)}</small>${e.why?'<p>'+esc(e.why)+'</p>':''}
    <small>${esc(e.source||'Forex Factory')}${e.cached?' · Saved copy':''}</small></div></div>`).join('');
}
let calendarFilter='key';
function setCalendarFilter(filter){
  calendarFilter=filter;
  const panel=$('.releases');
  panel.outerHTML=releasePanel(econ());
  $('.calendar-tabs .on').focus({preventScroll:true});
}
function releasePanel(ev){
  const upcoming=ev.filter(e=>e.d>=TODAY), earlier=ev.filter(e=>e.d<TODAY).reverse();
  const key=upcoming.filter(e=>e.impact==='High'||e.d===TODAY);
  const filter=key.length?calendarFilter:'all';
  return `<section class="card releases"><h2>US economic events</h2>
    <div class="calendar-tabs">
      ${key.length?['key','all'].map(f=>`<button aria-pressed="${filter===f}" class="${filter===f?'on':''}" onclick="setCalendarFilter('${f}')">${f==='key'?'Today &amp; key':'All events'}</button>`).join(''):''}
      <button class="link" onclick="document.querySelector('.earnings-list').scrollIntoView()">Earnings ↓</button>
    </div>
    ${scheduleStatus()}
    <details class="study-fold" id="calendar-sources"><summary>Verify releases</summary><div class="sources">
      <a href="https://www.newyorkfed.org/research/calendars/nationalecon_cal" target="_blank" rel="noopener noreferrer">NY Fed</a>
      <a href="https://www.bls.gov/schedule/" target="_blank" rel="noopener noreferrer">Jobs &amp; prices</a>
      <a href="https://www.bea.gov/news/schedule" target="_blank" rel="noopener noreferrer">GDP &amp; PCE</a>
      <a href="https://www.dol.gov/newsroom/economicdata/eta" target="_blank" rel="noopener noreferrer">Claims</a>
      <a href="https://www.federalreserve.gov/newsevents/calendar.htm" target="_blank" rel="noopener noreferrer">Fed</a>
      <a href="https://www.nyse.com/markets/hours-calendars" target="_blank" rel="noopener noreferrer">NYSE</a>
    </div></details>
    ${calendarRows(filter==='key'?key:upcoming)||'<p>No upcoming dates saved. Check the source calendars.</p>'}
    ${earlier.length?'<details class="study-fold" id="recent-events"><summary>Earlier releases</summary>'+calendarRows(earlier)+'</details>':''}
    <small>Key events include major US reports, Fed decisions and market closures. Times may change. BLS results use published series and may be revised. Some results are unavailable.</small></section>`;
}
const numOf = s => { const m = String(s ?? '').replace(/,/g, '').match(/-?\d+(\.\d+)?/); return m ? +m[0] : null; };
function econLine(e){
  if(e.source==='NYSE') return eventPast(e)&&e.t!=='NYSE closed'?'Time passed':'Market hours';
  if(e.source) return eventPast(e)?'Time passed · verify at source':'Scheduled';
  const fc=numOf(e.fc),act=eventPast(e)?numOf(e.act):null;
  const vs=act!=null && fc!=null && String(e.fc).slice(-1).match(/[%KMB]/)?.[0]===String(e.act).slice(-1).match(/[%KMB]/)?.[0] ?
    (act>fc?' · above forecast':act<fc?' · below forecast':' · as forecast'):'';
  const result=act!=null?`<b>${esc(e.act)}</b>${vs} · ${esc(e.actSource||'FRED')} ${esc((e.actFor||'').slice(0,7))}`:
    eventPast(e)?'Time passed · unverified':'Upcoming';
  return [e.fc?'Expected '+esc(e.fc):'',e.prev?'Previous '+esc(e.prev):'',act!=null?'Reported '+result:result].filter(Boolean).join(' · ');
}
const dayName = d => new Date(d + 'T12:00').toLocaleDateString('en-US', {weekday:'short', month:'short', day:'numeric'});
const eventPast = e => e.d < TODAY || (e.d === TODAY && e.time <= etTime);
const relativeDay = d => d === TODAY ? 'Today' : days(TODAY,d) === 1 ? 'Tomorrow' : dayName(d);

function eventPanel(){
  const todays = econ().filter(e => e.d === TODAY).sort((a,b)=>Number(eventPast(a))-Number(eventPast(b)));
  const top=todays.find(e=>!eventPast(e) && e.impact==='High') || todays.find(e=>!eventPast(e)) ||
    econ().find(e=>e.d>TODAY && e.impact==='High');
  const conflicts = TICK.filter(dateConflict);
  const reports = upcomingEarnings(14).filter(e=>!dateConflict(e.t)).map(e => {
    const {session, label, call} = reportInfo(e.t);
    const time = session === 'after' ? '16:00' : session === 'during' ? '09:30' : '00:00';
    const est = DATA[e.t].earn?.next?.d === e.d ? DATA[e.t].earn.next.est : null;
    return {...e, time, label, call: (est != null ? 'Expected EPS ' + est.toFixed(2) : '') + (call ? (est != null ? ' · ' : '') + call : ''), title:e.t + ' earnings'};
  });
  const recent = TICK.map(t => ({t, r: DATA[t].earn?.rows?.[0]}))
    .filter(x => x.r?.d && days(x.r.d, TODAY) >= 0 && days(x.r.d, TODAY) <= 7).sort((a, b) => b.r.d.localeCompare(a.r.d));
  const later = econ().filter(e => e.d > TODAY).map(e => ({d:e.d, time:e.time, label:eventTime(e), title:e.t, impact:e.impact}));
  const grouped = [];
  for (const e of later) {
    const prev = grouped.at(-1);
    if (prev && prev.d === e.d && prev.time === e.time) prev.title += ' · ' + e.title;
    else grouped.push(e);
  }
  const next = [...reports.filter(e => e.d > TODAY || !todays.length), ...grouped].sort((a,b) => (a.d + a.time).localeCompare(b.d + b.time)).slice(0, 4);
  const ahead = reports.filter(e => e.d > TODAY || !todays.length);
  if (ahead.length && !next.some(r => r.t)) next[Math.max(0, next.length - 1)] = ahead[0];
  const todayReports = reports.filter(e => e.d === TODAY && todays.length);
  return `<section class="card agenda">
    <div class="section-head"><h2>What’s coming up</h2><button class="link" onclick="go('calendar')">Calendar →</button></div>
    ${top?`<div class="next-release"><small>Watch · ${relativeDay(top.d)} · ${esc(eventTime(top))}</small><b>${esc(top.t)}</b>${top.why?'<small>'+esc(top.why)+'</small>':''}</div>`:''}
    ${todays.length || todayReports.length ? `<h3 class="sub">Today</h3>
      ${todayReports.map(e => `<button class="agenda-item" onclick="go('${e.t}')"><span>${esc(e.label)}</span><span><i class="event-dot"></i>${esc(e.title)}${e.call ? '<small>' + esc(e.call) + '</small>' : ''}</span></button>`).join('')}
      ${todays.slice(0,4).map(e => `<div class="agenda-item"><span>${esc(eventTime(e))}</span><span>${e.impact === 'High' ? '<i class="event-dot hi"></i>' : ''}${esc(e.t)}<small>${econLine(e)}</small></span></div>`).join('')}` : ''}
    ${todays.length>4?`<button class="link" onclick="go('calendar')">See all ${todays.length} events today →</button>`:''}
    ${recent.length ? `<h3 class="sub">Just reported</h3>
      ${recent.map(({t, r}) => `<button class="agenda-item" onclick="go('${t}')"><span>${t}<small>${dayName(r.d)}</small></span>
        <span>Expected ${num(r.est, 2)} · Got <b>${num(r.act, 2)}</b> ${r.sp == null ? '' : `<b class="${tone(r.sp)}">${r.sp >= 0 ? 'beat' : 'miss'}</b>`}
        <small>${r.live ? (r.live.kind ? (r.live.kind === 'after hours' ? 'After hours ' : 'Pre-market ') + arrow(r.live.pct) + ' · $' + num(r.live.p, 2) : 'Price move after the next open') : 'Next open ' + arrow(r.gap) + ' · That day ' + arrow(r.day)}</small></span></button>`).join('')}` : ''}
    <h3 class="sub">Next</h3>
    ${next.map(e => `<button class="agenda-item" onclick="go('${e.t || 'calendar'}')"><span>${relativeDay(e.d)}<small>${esc(e.label)}</small></span>
      <span>${e.t ? '<i class="event-dot"></i>' : ''}${esc(e.title)}${e.call ? '<small>' + esc(e.call) + '</small>' : ''}</span></button>`).join('') ||
       '<p class="mute">No upcoming events in the saved calendar.</p>'}
    ${conflicts.length ? '<p class="warn">Check earnings dates · ' + conflicts.map(esc).join(', ') + '</p>' : ''}
    ${scheduleStatus()}<small>Selected US events and watchlist earnings within 14 days. Check for unscheduled news.</small>
  </section>`;
}

function setupPanel(D, shortlist, aligned, old){
  // One list, one line per stock. Details live on the stock page and in the Stock finder.
  const SHOW = 5, when = d => d === TODAY ? 'today' : dayName(d);
  const line = t => {
    const S = DATA[t], b = liveBreak(S), bo = b && S.d[b.i], high = b && S.h[b.i];
    const level = S.fall && !S.fall.stale ? lineAt(S.fall, lastIdx(S)) : null;
    const since = bo && bo !== S.d.at(-1) ? ' · ' + pct((S.c.at(-1) / S.c[b.i] - 1) * 100) + ' since' : '';
    return b?.stage === 'confirmed' ? `Confirmed. Broke over ${overWhat(b)} ${when(bo)}${since}`
      : b ? `Broke over ${overWhat(b)} ${when(bo)}. Confirmed if a day closes above $${f2(high)}`
      : S.status === 'setting_up' ? `${num(Math.abs(S.dist))}% under the line. Breaks out on a close above $${f2(level)}`
      : sentence(t);
  };
  const row = t => `<button class="q" onclick="go('${t}')"><span><b>${t}</b> <span class="pill ${stageOf(DATA[t])}">${STATUS[stageOf(DATA[t])]}</span> ${newBadge(t)}${liveBreak(DATA[t])?.volOk ? ' <span class="pill volume">Strong volume</span>' : ''}
      <small>${esc(line(t))}</small></span><span class="v">$${f2(DATA[t].c.at(-1))}</span></button>`;
  const near = aligned.filter(t => DATA[t].dist != null && stageOf(DATA[t]) === 'below')
    .sort((a, b) => Math.abs(DATA[a].dist) - Math.abs(DATA[b].dist)).slice(0, 3);
  const n = st => shortlist.filter(t => stageOf(DATA[t]) === st).length;
  const counts = [['confirmed','Confirmed'], ['breakout','Breakout'], ['setting_up','Setting up']].filter(([k]) => n(k)).map(([k, w]) => `${n(k)} ${w}`).join(' · ');
  return `<section class="card focus">
    <div class="section-head"><h2>Breakouts</h2><button class="link" onclick="go('find')">Stock finder →</button></div>
    <p class="rule">Stocks that closed over a falling line or over a flat resistance (a price that stopped them 2 times or more). Daily closes only.</p>
    ${old ? '<p class="mute">Waiting for updated prices.</p>' : shortlist.length ? `<p><b>${counts}</b></p>${shortlist.slice(0, SHOW).map(row).join('')}
      ${shortlist.length > SHOW ? `<button class="link" onclick="go('find')">+${shortlist.length - SHOW} more in Stock finder →</button>` : ''}` :
      `<p class="mute">None today.</p>${near.length ? '<h3 class="sub">Closest</h3>' + near.map(row).join('') : ''}`}
    <button class="link" onclick="go('find');document.getElementById('failed-list').scrollIntoView()">Breakouts that failed →</button>
    <details id="breakout-help" class="fold-note"><summary>What the words mean</summary>
      <p><b>Setting up</b>: closed within 3% under the line. <b>Breakout</b>: closed above the line or the resistance. <b>Confirmed</b>: a day in the next 15 trading days closed above the breakout day's high. <b>Failed</b>: closed back under it. <b>Strong volume</b>: 1.5 times normal or more on the breakout day.
      A map, not a buy signal: our test found no edge in the trendline breakout alone. The flat resistance breakout is not tested.</p></details>
  </section>`;
}

function analystPanel(){
  const changes = TICK.flatMap(t => (DATA[t].co?.updown || []).filter(u => days(u.date,TODAY) >= 0 &&
    days(u.date,TODAY) <= 45 && (u.Action !== 'main' || u.priceTargetAction)).map(u => ({...u,t})));
  changes.sort((a,b) => b.date.localeCompare(a.date));
  return `<details class="card fold" id="analyst-changes"><summary>Rating changes table <small>Yahoo · last 45 days · can lag weeks</small></summary>
    ${changes.slice(0,8).map(u => `<button class="q" onclick="go('${u.t}')"><span><b>${u.t}</b> · ${esc(u.Firm)}<small>${dayName(u.date)}</small></span>
      <span class="v">${udTxt(u)}</span></button>`).join('') || '<p class="mute">No recent updates saved.</p>'}</details>`;
}

function morningReview(){
  const b = DATA.SPY.brief;
  if (b?.mode !== 'premarket' || !b.review?.length || b.at.slice(0,10) !== TODAY ||
      b.since.slice(0,10) !== barDate('SPY') || b.at.slice(11,16) > etTime || etTime >= '16:00') return '';
  return `<details id="morning-review" class="card fold">
    <summary>Morning review <small>${esc(b.at.slice(11,16))} ET</small></summary>
    ${b.review.map(line=>`<p>${esc(line)}</p>`).join('')}
    <small>Prior close and earnings checks. Personal checklists are separate.</small></details>`;
}
// The verdict word plus one short reason, with the price to watch when the chart is the blocker.
function verdictText(t){
  const S = DATA[t], D = decision(t), N = lastIdx(S);
  let why = D.why;
  if (why === 'chart says wait') {
    const level = S.fall && !S.fall.stale ? lineAt(S.fall, N) : null;
    why = stageOf(S) === 'breakout' && liveBreak(S) ? 'breakout, wait for a close above $' + f2(S.h[liveBreak(S).i])
      : S.status === 'setting_up' && level ? 'near its line, needs a close above $' + f2(level)
      : S.status === 'failed' ? 'breakout failed'
      : (D.rows.find(r => r[0] === 'Chart now?')?.[2] || 'chart says wait').toLowerCase();
  }
  return `${D.word}<small>${esc(why)}</small>`;
}

// A feed's percent change can use a different reference close. When displaying
// the saved close, always use the same two bars as the chart and Today.
function stockQuote(t){
  const s = DATA[t], q = window.__PULSE?.quotes?.[t];
  const close = s.c.at(-1), cutoff = s.closeWindow?.asOf || barDate(t);
  const checked = q?.at || q?.iv90At;
  const usable = q?.p > 0 && checked?.slice(0,16) >= cutoff;
  const sameClose = q?.p === close && q.state !== 'REGULAR';
  if (!usable || sameClose) {
    return {price:close, change:move(t,1).p, ext:usable ? q.ext : null, at:barDate(t)};
  }
  return {price:q.p, change:q.pct, ext:q.ext, at:newsTime(checked)};
}
function stockRow(t, badge=''){
  return `<tr onclick="if(!event.target.closest('a'))go('${t}')"><td><a data-route href="#${t}"><b>${esc(t)}</b></a> ${badge}</td>`;
}
const STAGE_ORDER = ['none','old_break','below','failed','setting_up','breakout','confirmed'];
function compareTable(){
  const ivCell = (v, exp) => `<td class="${v == null ? '' : v < 50 ? 'good' : 'bad'}" title="${exp ? 'Expiry ' + exp : ''}">${num(v)}</td>`;
  const rows = TICK.map(t => { const S = DATA[t], q = stockQuote(t), x = q.ext, vol=stockIV(t);
    return stockRow(t,newBadge(t)+warnBadge(t)) + `<td title="${esc(q.at)}">${f2(q.price)}</td>${cell(q.change)}` + ivCell(vol.iv, vol.exp)
      + (x ? `<td class="${tone(x.pct)}">${arrow(x.pct)} <small class="mute">${x.kind === 'pre-market' ? 'pre' : 'after'} · $${num(x.p, 2)}</small></td>` : '<td class="mute">—</td>')
      + `<td>${vol.rank??'—'}</td><td>${vol.percentile==null?'—':vol.percentile+'%'}</td><td>${vol.move==null?'—':'±$'+f2(vol.move)}</td>` + ivCell(...leapsIV(t))
      + `<td>${usualDay(S).toFixed(1)}%</td><td data-v="${STAGE_ORDER.indexOf(stageOf(S))}">${STATUS[stageOf(S)]}</td><td class="verdict">${verdictText(t)}</td></tr>`; }).join('');
  const at = window.__PULSE?.at;
  return `<p class="mute">${at ? 'Quotes checked ' + esc(newsTime(at)) + ' · Prices may be delayed.' : 'Saved close · '+esc(barDate('SPY'))}</p>
    <div class="card comparisons"><div class="table-hint">Tap a column name to sort it. New: its stage changed since the close before <span>Swipe for more →</span></div>
      <table aria-label="Compare stocks" data-sort="compare"><tr><th>Stock</th><th>Price</th><th>1 day</th><th>90d IV %</th><th>Pre / after hours</th><th>IV rank</th><th>IV percentile</th><th>90d move</th><th>LEAPS IV %</th><th>Normal day</th><th>Stage</th><th>Verdict</th></tr>${rows}</table></div>
    <div class="note">Daily changes use the previous session’s close. Pre-market and after-hours changes use the last close. Charts and verdicts use saved daily prices. IV uses the expiry closest to 90 days within 60–120 days. The 90-day move and one-year IV scores are estimates. Open Options IV for the history used.</div>`;
}

// Earnings by trading day, from the exchange calendar the job saves with SPY. Your stars and fresh breakouts come first.
function earningsGroups(){
  const s = DATA.SPY.sessions || [], next = s.filter(d => d >= TODAY), before = s.filter(d => d < TODAY);
  return next.length < 10 || before.length < 5 ? null : {first: next[4], second: next[9], from: before.at(-5)};
}
const watched = t => starred(t) || !!liveBreak(DATA[t]);
const watchedMark = t => (starred(t) ? ' <i class="starred">★</i>' : '') + (liveBreak(DATA[t]) ? ` <span class="pill ${stageOf(DATA[t])}">${STATUS[stageOf(DATA[t])]}</span>` : '');
function calendarPage(){
  const up = upcomingEarnings(120);
  const past = TICK.filter(t => DATA[t].earn && DATA[t].earn.rows.length).map(t => ({t, ...DATA[t].earn.rows[0]})).sort((a, b) => b.d.localeCompare(a.d));
  const ev = econ();
  const conflicts = TICK.filter(dateConflict);
  const missing = TICK.filter(t=>!DATA[t].etf && (!DATA[t].co?.next || DATA[t].co.next < TODAY));
  const G = earningsGroups(), byWatch = (a, b) => watched(b.t) - watched(a.t);
  const reportRow = e => {
        const n = DATA[e.t].earn?.next, {label, call} = reportInfo(e.t);
        return `<button class="report-row" onclick="go('${e.t}')">
          <span><b>${e.t}</b>${watchedMark(e.t)}<small>${e.in < 2 ? relativeDay(e.d) + ' · ' + dayName(e.d).split(', ').at(-1) : dayName(e.d)}</small></span>
          <span>${esc(label)}${call ? '<small>' + esc(call) + '</small>' : ''}</span>
          <span class="mute">EPS est. ${n?.d === e.d && n.est != null ? n.est.toFixed(2) : '—'}</span></button>`;
      };
  const ahead = up.filter(e => !dateConflict(e.t)), late = G ? ahead.filter(e => e.d > G.second) : [];
  const group = (name, rows, none) => `<h3 class="sub">${name}</h3>${rows.join('') || `<p class="mute">${none}</p>`}`;
  const doneRow = r => `<button class="report-row" onclick="go('${r.t}')"><span><b>${r.t}</b>${watchedMark(r.t)}<small>${dayName(r.d)}</small></span>
    <span>Expected ${num(r.est, 2)} · Got <b>${num(r.act, 2)}</b> <b class="${tone(r.sp)}">${r.sp == null ? '' : r.sp >= 0 ? 'beat' : 'miss'}</b></span><span class="mute">That day ${arrow(r.day)}</span></button>`;
  return `<h1>Calendar</h1><div class="mute" style="margin:4px 0 16px">Eastern time · The saved schedule may be incomplete.</div>
    ${releasePanel(ev)}
    ${conflicts.map(t=>`<p class="warn">Verify ${esc(t)} earnings · Conflicting dates ${esc(DATA[t].co.next)} and ${esc(DATA[t].earn.next.d)}</p>`).join('')}
    ${missing.length ? '<p class="mute">Next earnings unknown · ' + missing.map(esc).join(', ') + '</p>' : ''}
    <div class="card earnings-list"><h2>Next earnings</h2>
      ${!G ? ahead.map(reportRow).join('') || '<p class="mute">No matching dates in the next 120 days.</p>' : `<p class="mute small">Your stars and fresh breakouts come first.</p>
      ${group('Next 5 trading days · to ' + dayName(G.first), ahead.filter(e => e.d <= G.first).sort(byWatch).map(reportRow), 'No report from your stocks.')}
      ${group('The 5 days after · to ' + dayName(G.second), ahead.filter(e => e.d > G.first && e.d <= G.second).sort(byWatch).map(reportRow), 'No report from your stocks.')}
      ${group('Last 5 trading days', past.filter(r => r.d >= G.from && r.d <= TODAY).sort(byWatch).map(doneRow), 'No report from your stocks.')}
      ${late.length ? `<details id="later-earnings"><summary>Later: ${late.length} more</summary>${late.map(reportRow).join('')}</details>` : ''}`}
      <div class="note">Saved Yahoo schedule · Call times are separate from earnings releases. Check the company for updates.</div></div>
    <div class="card scroll" style="margin-top:14px"><h2>Last results · Expected vs actual</h2><table><tr><th>Stock</th><th>Reported</th><th>Expected</th><th>Came</th><th></th><th>Options expected</th><th>Next open</th><th>That day</th><th>5 days</th><th>1 month</th></tr>
      ${past.map(r => stockRow(r.t) + `<td>${r.d}</td><td>${num(r.est, 2)}</td><td>${num(r.act, 2)}</td><td class="${tone(r.sp)}">${r.sp == null ? '' : r.sp >= 0 ? 'beat' : 'miss'}</td>${movedCell(r.t, r)}${cell(r.gap)}${cell(r.day)}${cell(r.w)}${cell(r.m)}</tr>`).join('')}</table></div>
`;
}

// Each stock card opens a short preview, with a link to the full section.
function stockCard(id, label, face, details, link){
  return `<div class="quick-cell" data-card="${id}"
    onpointerleave="if(!this.hasAttribute('data-pinned')) closePreview(this)"
    onfocusout="if(!this.contains(event.relatedTarget)) closePreview(this)">
    <button class="quick-face" onpointermove="if(event.pointerType==='mouse' && this.getAttribute('aria-expanded')==='false') openPreview(this.parentElement)"
      aria-expanded="false" aria-controls="preview-${id}" onclick="openPreview(this.parentElement,true)">
      <span class="quick-title">${label}</span>${face}</button>
    <div class="quick-pop" id="preview-${id}" hidden>
      <div class="quick-body">
        <div class="quick-head"><b>${label}</b><button aria-label="Close details" onclick="closePreview(this.closest('.quick-cell'),true)">×</button></div>
        <div class="quick-list" tabindex="0">${details}</div>
        <button class="link" onclick="jumpStockSection('${id}')">${link} ↓</button>
      </div>
    </div></div>`;
}
function activePreview(){
  return document.querySelector('.quick-face[aria-expanded=true]')?.parentElement;
}
function closePreview(cell, focus=false){
  if (!cell) return;
  cell.removeAttribute('data-pinned');
  cell.lastElementChild.hidden = true;
  cell.firstElementChild.setAttribute('aria-expanded','false');
  if (focus) cell.firstElementChild.focus({preventScroll:true});
}
function openPreview(cell,pin=false){
  if (pin && cell.hasAttribute('data-pinned')) return closePreview(cell);
  const active = activePreview();
  if (active && active!==cell) {
    if (!pin && active.hasAttribute('data-pinned')) return;
    closePreview(active);
  }
  if (pin) cell.setAttribute('data-pinned','');
  const pop = cell.lastElementChild;
  cell.firstElementChild.setAttribute('aria-expanded','true');
  pop.hidden = false;
  const grid = cell.parentElement;
  const center = cell.offsetLeft + (cell.offsetWidth - pop.offsetWidth)/2;
  pop.style.left = Math.max(0, Math.min(grid.clientWidth-pop.offsetWidth,center))+'px';
  pop.style.top = pin ? '100%' : (cell.offsetTop+cell.offsetHeight)+'px';
  if (pin && pop.getBoundingClientRect().bottom > innerHeight)
    grid.scrollIntoView({block:'start'});
}
document.addEventListener('pointerdown',e=>{
  if (!e.target.closest('.quick-cell')) closePreview(activePreview());
});
document.addEventListener('keydown',e=>{
  if (e.key==='Escape') closePreview(activePreview(),true);
});
window.addEventListener('resize',()=>closePreview(activePreview()));
function jumpStockSection(id){
  closePreview($('[data-card="'+id+'"]'));
  const panel = {breakout:'setup',clues:'review',company:'fundamentals'}[id];
  const section = document.getElementById(panel || id);
  if (!section) return;
  section.closest('.stock-group').open = true;
  section.open = true;
  section.querySelector('summary').focus({preventScroll:true});
  section.scrollIntoView({block:'start'});
}

function checkRows(items){
  return [...items].sort((a,b)=>Number(!!a[1])-Number(!!b[1])).map(([text,ok,value])=>
    `<div class="quick-check"><b class="${ok?'good':ok==null?'mute':'bad'}">${ok?'✓':ok==null?'—':'✕'}</b>
       <span>${esc(text)}${value?` <b>${esc(value)}</b>`:''}</span></div>`).join('');
}
function leoCard(t){
  const flags = DATA[t].flags || [], n = flags.length, passed = flags.filter(f=>f.ok).length;
  const saved = store.get('leo:'+t,{});
  const manual = MANUAL.map(([key,label])=>[label.split(':')[0], !!saved[key]]);
  const pending = manual.filter(([,done])=>!done).length;
  const automatic = ok=>checkRows(flags.filter(f=>f.ok===ok).map(f=>[f.txt,ok]));
  const manualList = done=>manual.filter(([,ok])=>ok===done).map(([label])=>
    `<div class="quick-check"><b class="${done?'good':'pending'}">${done?'✓':'□'}</b>${esc(label)}</div>`).join('');
  return stockCard('leo','Leo’s checks',
    `<strong class="${!n?'mute':passed===n?'good':'pending'}">${n?passed+'/'+n+' passed':'No auto data'}</strong>
     <small>${pending?pending+' to check by hand':'Manual checks done'}</small>`,
    `<b>All automatic checks passed? ${n?passed===n?'Yes':'No':'No data'}</b>
     ${automatic(false)}
     ${pending?'<h3>Still to check by hand</h3>'+manualList(false):''}
     ${passed?'<h3>Passed automatically</h3>'+automatic(true):''}
     ${pending<manual.length?'<h3>Checked by hand</h3>'+manualList(true):''}`,
    'View Leo’s checklist');
}
function ivComparison(v){
  return v==null?'No data':v===50?'At 50':v<50?'Under 50':'Over 50';
}
function ivTone(v){
  return v==null?'mute':v===50?'pending':v<50?'good':'bad';
}
function expectedMove(price,iv,horizon){
  return price>0 && iv>0 && horizon>0 ? price*iv/100*Math.sqrt(horizon/365) : null;
}
function stockIV(t){
  const S=DATA[t], q=window.__PULSE?.quotes?.[t] || {};
  const saved=S.opt.atm.filter(a=>a.iv>0 && a.days>=60 && a.days<=120)
    .sort((a,b)=>Math.abs(a.days-90)-Math.abs(b.days-90))[0];
  const valid=exp=>days(TODAY,exp)>=60 && days(TODAY,exp)<=120;
  const latest=q.iv90At && q.iv90>0 && valid(q.iv90Exp) && (!saved || !valid(saved.exp) ||
    (q.iv90At||'').slice(0,16) >= (S.ivSavedAt||S.fetched||'').replace(' ','T').slice(0,16));
  const iv=latest?q.iv90:valid(saved?.exp)?saved.iv:null;
  const exp=latest?q.iv90Exp:iv!=null?saved.exp:null;
  const at=latest?newsTime(q.iv90At):newsTime(S.ivSavedAt||S.fetched);
  const price=stockQuote(t).price, move=expectedMove(price,iv,90);
  const annual=S.annualIV;
  if(annual?.asOf===S.d.at(-1) && annual.count>=225 && annual.count<=annual.total &&
      annual.count>=annual.total*.9 && [annual.rank,annual.percentile].every(n=>Number.isFinite(n)&&n>=0&&n<=100)){
    return {iv,exp,at,price,move,annual,count:annual.count,rank:annual.rank,percentile:annual.percentile};
  }
  const history={...S.iv90History};
  if(saved) history[S.d.at(-1)]=saved.iv;
  const asOf=latest?q.iv90At.slice(0,10):S.d.at(-1);
  const values=Object.entries(history).filter(([date,v])=>date<asOf && Number.isFinite(v) && v>0)
    .sort(([a],[b])=>a.localeCompare(b)).slice(-252).map(([,v])=>v);
  const count=values.length, lo=Math.min(iv,...values), hi=Math.max(iv,...values);
  const rank=iv!=null && count>=40 && hi>lo?Math.round(100*(iv-lo)/(hi-lo)):null;
  const percentile=iv!=null && count>=40?Math.round(100*values.filter(v=>v<iv).length/count):null;
  return {iv,exp,at,price,move,count,rank,percentile};
}
function ivDetails(x){
  const {iv,price,move,rank,count}=x;
  const info=x.annual?rank+'/100':rank!=null?`${rank}/100 · ${count} closes`:count<40?`${count} of 40 closes`:'Unavailable';
  return `<div class="q"><span>${x.annual?'1-year IV rank · est.':'90-day IV rank'}</span><b>${info}</b></div>
    <div class="q"><span>IV percentile</span><b>${x.percentile==null?'—':x.percentile+'%'}</b></div>
    ${x.annual?`<p class="mute">Close · ${esc(x.annual.asOf)} · ${count}/${x.annual.total} prior sessions since ${esc(x.annual.start)}. IV closed lower on ${x.percentile}% of those days.</p>`:''}
    ${move==null?'<p>No IV available within 60–120 days.</p>':`
      <div class="q"><span>Expected move<br><small>90 days</small></span><b>±$${f2(move)} (${num(move/price*100)}%)</b></div>
      <div class="q"><span>Estimated range</span><b>$${f2(price-move)} – $${f2(price+move)}</b></div>
      <p class="mute">$${f2(price)} × ${num(iv)}% × √(90 ÷ 365). This estimates one standard deviation. The price can move outside the range.</p>
      <p class="mute">Yahoo Finance · expiry nearest 90 days · ${esc(x.exp)} · updated ${esc(x.at)}</p>`}
    <p class="mute">Rank shows where IV sits between its low and high. Percentile shows how often IV closed below this reading. ${x.annual?'Both scores use Alpaca closing trades for calls and puts near the stock price and 90 days out (60–120 days). The model assumes 4% interest and no dividends. Yahoo IV can differ.':'Both use 40–252 prior Yahoo closes. Rank needs a nonzero range.'}</p>`;
}
function leapsIV(t){
  const O=DATA[t].opt, q=window.__PULSE?.quotes?.[t] || {};
  return q.ivL!=null && q.ivLExp>=TODAY?[q.ivL,q.ivLExp]:O.iv1yExp>=TODAY?[O.iv1y,O.iv1yExp]:[null,null];
}
function stockIVCard(t){
  const x=stockIV(t), far=leapsIV(t);
  const line=(label,value,tone='')=>`<span class="quick-iv">${label}<b class="${tone}">${value}</b></span>`;
  const detail=(label,[v,exp])=>`<div class="q"><span>${label}<br><small>${esc(exp)}</small></span>
    <b class="${ivTone(v)}">${v==null?'':num(v)+'% · '}${ivComparison(v)}</b></div>`;
  return stockCard('options','Options IV',
    line('90 days',x.iv==null?'—':num(x.iv)+'%',ivTone(x.iv))+
    line('LEAPS',far[0]==null?'—':num(far[0])+'%',ivTone(far[0]))+
    line(x.annual?'1y rank':'Rank',x.rank==null?(x.count<40?'Saving '+x.count+'/40':'—'):x.rank+'/100')+
    (x.percentile==null?'':line('Percentile',x.percentile+'%'))+
    line('90d move',x.move==null?'—':'±$'+f2(x.move)),
    detail('90-day',[x.iv,x.exp])+ivDetails(x)+detail('LEAPS',far),'View options');
}
function stockCards(t,D){
  const S=DATA[t], C=S.co, clues=S.clues||[], count=clueCount(S), V=verdicts(t);
  const lb=liveBreak(S), state=S.group==='knife'?'Wait for higher low':lb?.stage==='breakout'?'Wait for close':lb?STATUS[lb.stage]:
    S.status==='setting_up'?'Near breakout':STATUS[S.status];
  const breakout=stockCard('breakout','Breakout',
    `<strong class="status-${D.word}">${D.word}</strong><small>${state}</small>`,
    `<b>${D.word} · ${esc(D.why)}</b><p>${esc(sentence(t))}.</p>
     ${lb?.stage==='breakout'?`Wait for a daily close above $${f2(S.h[lb.i])}.`:
       S.fall && !S.fall.stale && S.fall.brk==null?`Falling line at the last close · $${f2(lineAt(S.fall,lastIdx(S)))}`:''}`,
    'View setup details');
  const clueCard=stockCard('clues','Chart clues',
    `<strong class="${!clues.length?'mute':count>=3?'good':'pending'}">${clues.length?count+'/'+clues.length+' agree':'No data'}</strong>
     <small>${clues.length?count===clues.length?'All agree':(clues.length-count)+' missing':'No clues available'}</small>`,
    clues.length?checkRows(clues.map(c=>[c.k,c.ok]))+'<p class="mute">At least 3 clues must agree for Ready.</p>':'No clues available.',
    'Review all checks');
  const cards=[breakout,clueCard];
  if (!S.etf){
    const a=analystSummary(C || {});
    cards.push(!C ? stockCard('company','Company','<strong>No data</strong><small>Valuation unavailable</small>',
      'Company results are unavailable for this stock.','View fundamentals') : stockCard('company','Company',
      `<strong class="${V.co[1]}">${V.co[0]}</strong><small>${V.price[0]}</small>`,
      checkRows(V.tests)+`<p>${V.price[0]}${V.price[2]}</p>`,'View fundamentals'),
      leoCard(t),
      stockCard('analysts','Analyst rating',
        `<strong>${a.average}</strong><small>Avg. target ${a.target}</small>`,
        `<b>${a.total} ratings · ${a.average}</b>${a.ranked.map(r=>
          `<div class="quick-rating">${r.name}<span><i style="width:${100*r.count/(a.total||1)}%"></i></span><b>${r.count}</b></div>`).join('')}
         <p class="mute">1 is strong buy. 5 is strong sell.</p>`,'View analyst ratings'));
  }
  cards.push(stockIVCard(t));
  return `<div class="stock-cards${cards.length===3?' compact':''}">${cards.join('')}</div>
    ${S.etf?'<p class="fund-note">ETF · This fund holds many companies. Company, Leo’s checks and analyst ratings apply to individual stocks here.</p>':''}`;
}
