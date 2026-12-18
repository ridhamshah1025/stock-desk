// Daily price pivots become observable only at the fifth subsequent close.
function rsiSignals(s){
  return s.divs.filter(q => s.d[q.b+5] && (q.b+5 < lastIdx(s) ||
    s.closeWindow?.asOf?.slice(0,10) === s.d.at(-1)))
    .map(q => ({...q, date:s.d[q.b+5], bull:q.kind === 'Bull'}))
    .sort((a,b)=>b.b-a.b);
}
function rsiList(){
  const signals = TICK.flatMap(t=>rsiSignals(DATA[t]).map(q=>({...q,t})))
    .sort((a,b)=>b.date.localeCompare(a.date));
  if (!signals.length) return '';
  return `<section class="card rsi-list"><h2>Daily RSI divergence <small>Confirmed on</small></h2>
    <div class="tools">${signals.map(q=>`<button onclick="openRSI('${q.t}')"><b>${esc(q.t)}</b>
      <span class="${q.bull?'good':'bad'}">${q.bull?'Bullish':'Bearish'}</span> ${esc(q.date)}</button>`).join('')}</div></section>`;
}
function openRSI(t){
  tf='D';
  chartOffset=0;
  layers.rsi=true;
  range=Math.max(range,125);
  go(t);
  $('#technical').open=true;
  $('#rsi').open=true;
  $('.chart-card').scrollIntoView({block:'start'});
}
function rsiPanel(t){
  const s=DATA[t], signals=rsiSignals(s);
  return `<details class="card fold" id="rsi"><summary><span>Daily RSI divergence
    ${signals.length ? signals.map(q=>`<small><b class="${q.bull?'good':'bad'}">${q.bull?'Bullish':'Bearish'}</b> · Confirmed ${esc(q.date)}</small>`).join('') :
    '<small>No confirmed pair in 90 sessions</small>'}</span></summary>
    <p>Is the move losing strength? If the stock falls from a $100 low to $95 but RSI rises from 25 to 33, selling may be slowing. The reverse can happen at highs.</p>
    ${signals.map(q=>{
      const series=q.bull?s.l:s.h;
      return `<div class="rsi-pair"><b>${q.bull?'Lower price low · Higher RSI low':'Higher price high · Lower RSI high'}</b>
        ${[q.a,q.b].map(i=>`<div class="q"><span>${esc(s.d[i])}</span><b>${dollars(series[i])}</b><span>RSI ${num(s.rsi[i])}</span></div>`).join('')}
        <p>Confirmed at the ${esc(q.date)} close · ${lastIdx(s)-q.b-5} sessions ago</p></div>`;
    }).join('')}
    <div class="mute">We compare the last two daily swing lows or highs in 90 sessions. RSI (14) must move more than two points in the opposite direction. Each swing needs five trading sessions on either side. A reversal can still fail.</div>
    ${signals.length ? `<button hidden id="show-pair" class="link" onclick="openRSI('${t}')">Show on daily chart ↑</button>` : ''}
  </details>`;
}

let putFilter='all';
function putStatus(t){
  const s=DATA[t], f=s.putFinder, w=s.closeWindow, now=TODAY+'T'+etTime;
  if (!f) return 'Waiting for the first nightly screen';
  if (!w || w.currency!=='USD' || !(w.asOf<=now && now<w.until) ||
      w.asOf.slice(0,10)!==barDate(t) || barDate(t)!==barDate('SPY')) return 'Waiting for a fresh close';
  if (f.skip) return f.skip;
  if (!f.quote || f.day!==barDate(t) || f.quote.collected.slice(0,10)!==f.day ||
      f.quote.collected.slice(0,16)>now) return 'Quote unavailable';
  if (!s.etf && (!f.report || f.report!==s.co?.next || f.report!==s.earn?.next?.d ||
      f.report<=f.quote.exp)) return 'Check earnings date';
  return '';
}
function putReport(t){
  const f=DATA[t].putFinder;
  return DATA[t].etf ? 'ETF · No company earnings' : `Earnings ${esc(f.report)} · ${reportText(t)}`;
}
function putMatch(t){
  const s=DATA[t], f=s.putFinder, q=f.quote;
  const tags=[f.bottom, f.breakout?'Breakout':'',f.belowWeekly?'Below weekly support':''].filter(Boolean);
  const metric=(k,v)=>`<div><small>${k}</small><strong>${v}</strong></div>`;
  const rows=[
    ['Bid / ask',dollars(q.bid)+' / '+dollars(q.ask)],
    ['Spread / midpoint',num(q.spread*100)+'%'],
    ['Volume / open interest',q.volume+' / '+q.oi],
    ['Credit / cash',num(100*q.mid/q.strike,2)+'%'],
    ['Daily support',dollars(f.daily)],
    ['Weekly support',dollars(f.weekly)],
    ['Weekly momentum',esc(f.trend)],
    ['Last trade',esc(q.last.slice(11,16))+' ET'],
    ['Collected',esc(q.collected.slice(11,16))+' ET']
  ];
  if (f.breakout) rows.push(['Strike limit',dollars(f.cap)]);
  return `<article class="card put-match">
    <div class="put-head"><button class="link" onclick="go('${t}')">${esc(t)} ↗</button>
      <b>${dollars(q.strike)} put</b><span class="mute">Close ${dollars(s.c.at(-1))}</span></div>
    <div>Expires ${esc(q.exp)} · ${days(f.day,q.exp)} days at close</div>
    <div class="put-stats">${metric('Cash required',dollars(q.strike*100))}${metric('Est. credit',dollars(q.mid*100))}
      ${metric('Break-even',dollars(q.strike-q.mid))}${metric('Est. delta',num(q.delta,3))}</div>
    ${tags.length?`<div class="put-tags">${tags.map(tag=>`<span>${esc(tag)}</span>`).join('')}</div>`:''}
    <div class="put-event">${putReport(t)}</div>
    <details id="quote-${t}"><summary>Quote and support</summary>
      ${rows.map(([k,v])=>`<div class="q"><span class="mute">${k}</span><b>${v}</b></div>`).join('')}
    </details></article>`;
}
function putHistory(){
  const matches=TICK.flatMap(t=>(DATA[t].putFinder?.history||[]).filter(r=>r.exp).map(r=>({...r,t})))
    .sort((a,b)=>b.day.localeCompare(a.day));
  if (!matches.length) return '';
  return `<details class="card fold" id="put-history"><summary>Paper observations · ${matches.length}</summary>
    <p class="mute">Up to 65 saved sessions per symbol. Compare the stock’s expiration close with the hypothetical midpoint break-even. Fills, fees, early assignment and contract adjustments are excluded.</p>
    ${matches.map(r=>`<div class="put-row"><b>${esc(r.t)}</b><span>${esc(r.day)} · ${dollars(r.strike)} put · Expires ${esc(r.exp)}
      <small>Break-even ${dollars(r.strike-r.mid)} · ${r.close==null?'No expiration close yet':'Expiration close '+dollars(r.close)}</small></span></div>`).join('')}
    </details>`;
}
function putFinder(){
  const skipped=[], matches=[];
  for (const t of TICK){
    const reason=putStatus(t);
    if (reason) skipped.push({t,reason});
    else matches.push(t);
  }
  const screen=t=>DATA[t].putFinder;
  matches.sort((a,b)=>screen(a).quote.spread-screen(b).quote.spread || a.localeCompare(b));
  const filters=[['all','All'],['five','Top 5'],['mag','Mag 7'],['bottom','Reversal clues'],['far','More cushion']];
  const visible=matches.filter((t,i)=>{
    const f=screen(t);
    if (putFilter==='five') return i<5;
    if (putFilter==='mag') return ['AAPL','MSFT','GOOG','GOOGL','AMZN','META','NVDA','TSLA'].includes(t);
    if (putFilter==='bottom') return f.bottom;
    if (putFilter==='far') return f.quote.strike<=.9*DATA[t].c.at(-1) || Math.abs(f.quote.delta)<=.1;
    return true;
  });
  return `<section class="put-finder">
    <div class="date-line">Watchlist · ${esc(barDate('SPY'))} close</div>
    <h1>Cash-secured put finder</h1>
    <p class="mute">Saved estimates for one 100-share contract in USD. Assignment can require buying all 100 shares even before expiry. Losses can approach the full cash amount.</p>
    <details id="put-rules"><summary>How the screen works</summary>
      <p>30–45 calendar days at the saved close. Estimated delta −0.15 to −0.07. Midpoint credit at least 0.3% of strike. Spread up to 10% of midpoint, volume ≥ 10 and open interest ≥ 100.</p>
      <p>Strike below daily support and capped at the breakout level when applicable. Weekly support is context. We exclude earnings through expiry, unclear dates, breakdowns, sharp falls, recent bearish RSI divergence and reversal warnings near highs.</p>
      <p>One match per symbol, smallest spread first. Reversal clues include bullish RSI, a bottoming tail or a tweezer bottom. More cushion means at least 10% below the close or absolute delta ≤ 0.10.</p>
      <p>Yahoo provides a trade time but no bid or ask timestamp. We require a trade that session and a matching stock close. Prices can be delayed. Check the contract, current quotes and earnings with your broker. Fees excluded.</p>
    </details>
    ${matches.length?`<div class="tools">${filters.map(([id,label])=>`<button aria-pressed="${putFilter===id}" class="${putFilter===id?'on':''}" onclick="putFilter='${id}';render()">${label}</button>`).join('')}</div>`:''}
    <h2>${visible.length} ${visible.length===1?'match':'matches'} · ${TICK.length} symbols checked</h2>
    ${visible.length?`<div class="put-grid">${visible.map(putMatch).join('')}</div>`:
    `<p>${matches.length?'No matches for this filter. Try All.':TICK.every(t=>!screen(t))?'Waiting for the first nightly screen.':'No eligible contracts in this snapshot.'}</p>`}
    ${skipped.length?`<details class="card fold" id="put-skips"><summary>Skipped · ${skipped.length}</summary>
      ${skipped.map(({t,reason})=>`<div class="put-row"><button class="link" onclick="go('${t}')">${esc(t)}</button><span>${esc(reason)}${reason==='Earnings by expiry'?`<small>${putReport(t)}</small>`:''}</span></div>`).join('')}
    </details>`:''}
    ${putHistory()}
  </section>`;
}
