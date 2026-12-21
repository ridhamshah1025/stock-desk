// Calculations use journal entries only in this browser. All amounts are USD.
const nearStopPct = 3;
const tradeNumber = v => (typeof v === 'number' || (typeof v === 'string' && v.trim())) && Number.isFinite(+v) ? +v : null;
const validDay = v => /^\d{4}-\d\d-\d\d$/.test(v) && Number.isFinite(Date.parse(v)) && new Date(v).toISOString().slice(0,10) === v;
const dollars = v => v == null ? '—' : (v < 0 ? '−$' : '$') + f2(Math.abs(v));
const gain = v => (v > 0 ? '+' : '') + dollars(v);
const openTrade = x => x.exit === '' || x.exit == null;
const creditTrade = x => x.kind === 'put' || x.kind === 'cc' || (x.kind === 'multi' && x.net === 'credit');
function units(x){
  const n = tradeNumber(x.qty);
  if (!(n > 0)) return null;
  if (x.kind === 'shares') return n;
  return ['call','longput','put','cc','multi'].includes(x.kind) && Number.isInteger(n) ? 100 * n : null;
}
function pnl(x, price=tradeNumber(x.exit)){
  const entry = tradeNumber(x.entry), size = units(x);
  if (!size || !(entry > 0) || price == null || price < 0) return null;
  if(x.reverseExit&&!openTrade(x))price=-price;
  return (creditTrade(x) ? entry - price : price - entry) * size;
}
function position(x,i){
  const t = x.t, s = Object.hasOwn(DATA,t) ? DATA[t] : null;
  const share = x.kind === 'shares', sold = creditTrade(x), size = units(x);
  const w = s?.closeWindow, now = TODAY + 'T' + etTime, date = s?.d?.at(-1);
  const entry = tradeNumber(x.entry), stop = tradeNumber(x.stop), target = tradeNumber(x.target);
  const flags = [];
  let priority = 10, mark = null, distance = null, loss = null;
  function flag(rank, label){
    flags.push(label);
    priority = Math.min(priority,rank);
  }
  if (!size || !(entry > 0) || !validDay(x.d) || x.d > TODAY) flag(3,'Check trade details');
  else if (share){
    if (!s || !w || !(s.c?.at(-1) > 0) || !Number.isFinite(s.c.at(-1)) ||
        w.asOf?.slice(0,10) !== date || date !== barDate('SPY') ||
        !(w.asOf <= now && now < w.until)) flag(3,'Close unavailable');
    else if (w.currency !== 'USD') flag(3,'USD price unavailable');
    else if (date < x.d) flag(3,'Awaiting first close');
    else mark = s.c.at(-1);
  } else {
    const auto = autoMark(x), own = tradeNumber(x.mark), useAuto = auto && (own == null || auto.on >= x.markDay);
    const m = useAuto ? auto.mark : own, markDay = useAuto ? auto.on : x.markDay;
    const earliest = DATA.SPY?.closeWindow?.until > now ? barDate('SPY') : TODAY;
    if (x.expiry && x.expiry < TODAY) flag(1,'Past expiry · verify trade');
    else if (m == null || m < 0 || !validDay(markDay) || markDay < x.d || markDay > TODAY ||
        markDay < earliest) flag(4,'Update premium');
    else mark = m;
    if (['put','cc'].includes(x.kind) && !(tradeNumber(x.strike) > 0)) flag(4,'Strike missing');
    const left = validDay(x.expiry) ? days(TODAY, x.expiry) : null;
    if (left != null && left >= 0 && left <= 7) flag(1,'Expiry week · close or roll');
    else if (left != null && left >= 0 && left <= (['call','longput'].includes(x.kind) ? 30 : 21)) flag(2,left+' days left · time stop');
  }
  if(x.reviewDay && x.reviewDay<=TODAY)flag(2,'Plan review due');
  if (!(stop > 0)) flag(4,'No stop');
  else if (mark != null){
    const gap = sold ? stop - mark : mark - stop;
    if (gap <= 0) flag(0,sold ? 'At or above stop' : 'At or below stop');
    else {
      loss = gap * size;
      if (mark > 0) distance = gap / mark * 100;
      if (distance != null && distance <= nearStopPct + 1e-9) flag(2,'Near stop');
    }
  }
  if (mark != null && target > 0 && (sold ? mark <= target : mark >= target))
    flag(2,sold ? 'At or below target' : 'At or above target');
  let report = null;
  if (!s?.etf){
    if (s && dateConflict(t)) flag(2,'Verify earnings date');
    else if (!validDay(s?.co?.next) || s.co.next < TODAY) flag(5,'Earnings date unknown');
    else if (soon(t) != null){
      report = s.co.next;
      priority = Math.min(priority, soon(t) <= 1 ? 1 : 3);
    }
  }
  return {x,i,t,share,sold,report,priority,flags,mark,stop,loss,distance,
    sector:s?.etf ? 'Funds' : s?.sector || 'Unknown sector',
    value:share && mark != null ? size * mark : null, profit:pnl(x,mark),
    premium:!share && size && entry > 0 ? size * entry : null,
    assignment:x.kind === 'put' && size && tradeNumber(x.strike) > 0 ? size * +x.strike : null};
}
function portfolio(){
  return trades().map((x,i)=>openTrade(x) ? position(x,i) : null).filter(Boolean)
    .sort((a,b)=>a.priority-b.priority || (a.report || 'z').localeCompare(b.report || 'z'));
}
function subtotal(rows,key){
  const priced = rows.filter(r=>Number.isFinite(r[key]));
  return {amount:priced.length ? priced.reduce((sum,r)=>sum+r[key],0) : null,
    coverage:priced.length === rows.length ? '' : priced.length + ' of ' + rows.length};
}
function riskMetric(rows,key,label){
  const {amount,coverage} = subtotal(rows,key);
  const isPL = key === 'profit';
  return `<div><span>${label}</span><strong class="${isPL ? tone(amount) : ''}">${isPL ? gain(amount) : dollars(amount)}</strong>
    ${coverage ? `<small>${coverage} included</small>` : ''}</div>`;
}
function riskFlags(r){
  return [r.flags.length ? `<span class="${r.priority === 0 ? 'bad' : 'risk-attention'}">${esc(r.flags.join(' · '))}</span>` : '',
    r.report ? warnBadge(r.t) : ''].filter(Boolean).join(' ');
}
function journalPanel(){
  if (readJournal() === null) return '<p class="bad">Journal unavailable. Position checks paused.</p>';
  const rows = portfolio();
  if (!rows.length) return '';
  const dates = rows.map(r=>r.report).filter(Boolean);
  const shared = dates.find((d,i)=>dates.indexOf(d) !== i);
  return `<section class="card holdings"><div class="section-head"><h2>Open positions · ${rows.length}</h2>
    <button class="link" onclick="go('journal')">Portfolio →</button></div>
    ${rows.slice(0,3).map(r=>`<div class="position-alert"><b>${esc(r.t)} <span class="mute">· ${esc(KIND[r.x.kind])}</span></b>
      <div>${riskFlags(r) || (r.distance != null ? r.distance.toFixed(1)+'% to stop' : gain(r.profit))}</div></div>`).join('')}
    ${shared ? `<div class="risk-attention">Shared earnings · ${dayName(shared)} · ${dates.filter(d=>d===shared).length} positions</div>` : ''}
    <small>${rows.length > 3 ? 'Showing 3 of '+rows.length+' · ' : ''}Saved close ${esc(barDate('SPY'))} · Manual option premiums</small></section>`;
}
function overlaps(rows){
  const sectors = new Map(), dates = new Map(), names = new Map();
  const total = subtotal(rows,'value').amount;
  for (const r of rows){
    const group = sectors.get(r.sector) || {names:new Set(), amount:0, options:0, missing:0};
    group.names.add(r.t);
    if (!r.share) group.options++;
    else if (r.value == null) group.missing++;
    else group.amount += r.value;
    sectors.set(r.sector,group);
    names.set(r.t,(names.get(r.t) || 0)+1);
    if (r.report) dates.set(r.report,[...(dates.get(r.report) || []),r.t]);
  }
  const repeated = [...names].filter(([,n])=>n>1).map(([t,n])=>esc(t)+' × '+n);
  const sameDay = [...dates].sort().filter(([,symbols])=>symbols.length>1);
  return `<details class="risk-mix" id="mix" ${sameDay.length ? 'open' : ''}>
    <summary>Exposure by sector · ${sectors.size} ${sameDay.length ? ' · Shared earnings' : ''}</summary>
    ${repeated.length ? '<p>Multiple positions · '+repeated.join(', ')+'</p>' : ''}
    ${sameDay.map(([day,ts])=>`<p class="risk-attention">Earnings · ${dayName(day)} · ${ts.length} positions (${esc([...new Set(ts)].join(', '))})</p>`).join('')}
    ${[...sectors].sort((a,b)=>b[1].amount-a[1].amount).map(([k,g])=>{
      const pct = total && g.amount ? 100*g.amount/total : null;
      const text = [pct ? pct.toFixed(1)+'%' : '', g.options ? g.options+' option '+(g.options===1?'trade':'trades') : '',
        g.missing ? g.missing+' unpriced' : ''].filter(Boolean);
      return `<div class="mix-row"><span>${esc(k)} <small>${esc([...g.names].join(', '))}</small></span>
        <b>${text.join(' · ')}</b>${pct ? `<meter min="0" max="100" value="${pct}" aria-label="${esc(k)} share weight"></meter>` : ''}</div>`;
    }).join('')}
    <small>Percentages use priced shares only. Funds are grouped separately. Shared earnings cover the next 14 days.</small></details>`;
}
function positionRow(r){
  const {x,share,profit,stop,mark,loss,distance} = r;
  const price = share ? 'Close' : 'Premium'+(mark != null ? ' '+dayName(x.markDay) : '');
  return `<div class="position">
    <div class="position-info"><b>${esc(r.t)}</b> · ${esc(x.qty)} ${share ? 'share' : x.kind==='multi' ? esc((x.strategy||'spread').toLowerCase()) : esc((KIND[x.kind]||'trade').toLowerCase())}${+x.qty===1?'':'s'}${!share && x.strike ? ' · '+dollars(tradeNumber(x.strike)) : ''}${!share && x.expiry ? ' · '+esc(x.expiry) : ''}
      <small>${price} ${dollars(mark)} · Entry ${dollars(tradeNumber(x.entry))}</small></div>
    <div class="position-pl ${tone(profit)}">${gain(profit)}<small>${share ? 'Value '+dollars(r.value) : 'Open P/L'}</small></div>
    <div class="position-stop">${stop > 0 ? 'Stop '+dollars(stop) : ''}
      ${distance != null ? ' · '+distance.toFixed(1)+'% away' : ''}${loss != null ? '<small>'+dollars(loss)+' to stop</small>' : ''}</div>
    <div class="position-flags">${riskFlags(r)}</div>
    <button type="button" onclick="editTrade(${r.i})" aria-label="Edit ${esc(r.t)} trade">Edit</button>
  </div>`;
}
function portfolioPanel(){
  const rows = portfolio();
  if (!rows.length) return '';
  const shares = rows.filter(r=>r.share), options = rows.filter(r=>!r.share);
  const calls = options.filter(r=>r.x.kind==='call'), longs=options.filter(r=>r.x.kind==='longput'), puts = options.filter(r=>r.x.kind==='put');
  return `<section class="card portfolio">
    <div class="section-head"><h2>Open positions · ${rows.length}</h2><button class="link" onclick="newTrade()">+ Add trade</button></div>
    ${shares.length ? `<h3>Shares · USD · Saved close ${esc(barDate('SPY'))}</h3>
      <div class="risk-totals">${riskMetric(shares,'value','Share value')}${riskMetric(shares,'profit','Open P/L')}${riskMetric(shares,'loss','Loss to stops')}</div>
      ${shares.map(positionRow).join('')}` : ''}
    ${options.length ? `<h3>Options · USD · Manual premiums</h3>
      <div class="risk-totals">${calls.length ? riskMetric(calls,'premium','Calls paid') : ''}
      ${longs.length ? riskMetric(longs,'premium','Long puts paid') : ''}
      ${puts.length ? riskMetric(puts,'premium','Puts received')+riskMetric(puts,'assignment','If assigned') : ''}
      ${riskMetric(options,'profit','Open P/L')}</div>
      ${options.map(positionRow).join('')}
      <small>100 shares per contract. Assignment cost uses the full put strike. Update premiums in Edit.</small>` : ''}
    ${overlaps(rows)}
    <small>Loss to stops estimates the drop from the saved close to each lower share stop, before fees. Missing or crossed stops are excluded. Near means within ${nearStopPct}%. Gaps can increase losses. No orders are placed.</small>
  </section>`;
}
