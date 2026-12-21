// Trade plan card: whether, what, which contract, how many, when to get out.
// Rules of thumb from an options course, in our own words. Not tested for profit.
const VIEWS = [['up', 'Up in 1–3 months'], ['long', 'Up over 1–3 years'], ['flat', 'Sideways'], ['down', 'Down']];
function setPlan(k, v){ store.set(k, v); render(); }

// How much the stock really moved over the last 30 days, as a yearly %.
function realMove(S){
  const c = S.c.slice(-31), r = c.slice(1).map((x, i) => Math.log(x / c[i])), m = r.reduce((a, x) => a + x, 0) / r.length;
  return Math.sqrt(r.reduce((a, x) => a + (x - m) ** 2, 0) / (r.length - 1) * 252) * 100;
}
// Cheap / normal / expensive options: IV rank once enough days are saved, else IV vs how much the stock moves.
function ivLevel(S, R){
  const iv = R.iv;
  if (R && R.rank != null) {
    const k = R.rank < 25 ? 'low' : R.rank > 50 ? 'high' : 'mid';
    return {k, why: R.annual ? `Estimated IV rank at the ${R.annual.asOf} close was ${R.rank}/100. IV was lower on ${R.percentile}% of prior sessions over the past year.` : `90-day IV rank is ${R.rank} of 100 over ${R.count} saved closes.`};
  }
  if (iv == null) return {k: null, why: 'No option prices yet.'};
  const hv = realMove(S), x = iv / hv, k = x < 0.9 ? 'low' : x > 1.2 ? 'high' : 'mid';
  return {k, why: `Options price a ${iv.toFixed(0)}% yearly move; the stock really moved ${hv.toFixed(0)}% lately.`};
}
const IVWORD = {low: ['Lower IV', 'mute'], mid: ['Mid-range IV', 'mid'], high: ['Higher IV', 'mute']};
// Until IV rank exists, the word only compares with the stock's recent moves, so say that.
const ivNote = R => R.rank != null ? '' : ' vs its recent moves';

function idea(view, level){
  if (!level) return {kind:'none',name:'Check the quote',why:'IV is unavailable. Compare the exact contract with its history first.'};
  const high = level === 'high';
  if (view === 'long') return {kind: 'leaps', name: 'Buy a long-dated call (LEAPS)', why: 'It follows the stock for 1 year or more and costs less than 100 shares.'};
  if (view === 'up') return high
    ? {kind: 'sellput', name: 'Sell a cash-secured put', why: 'Higher IV may raise the credit and reflect a larger downside risk. Only consider assignment if you can fund 100 shares.'}
    : {kind: 'call', name: 'Buy a call', why: 'A call needs enough upside before expiry to cover time decay and the premium.'};
  if (view === 'down') return high
    ? {kind: 'none', name: 'Bear call spread', why: 'Compare the credit with the loss on a rally. A higher IV also signals wider possible moves.'}
    : {kind: 'put', name: 'Buy a put', why: 'A put needs a large enough drop before expiry. Check what happens if IV falls.'};
  return {kind: 'none', name: high ? 'Iron condor (two spreads)' : 'Skip it', why: high ? 'An advanced trade with four options. Skip it unless you have practised it.' : 'If you expect a narrow range, compare the credit with the risk of a breakout.'};
}

// The suggested contract, in one shape for all trade types.
function contract(S, kind){
  const O = S.opt, px = S.c[lastIdx(S)];
  if (kind === 'call' || kind === 'put') {
    const s = O.swing, x = s && s[kind];
    if (!x) return null;
    const be = kind === 'call' ? x.strike + x.mid : x.strike - x.mid;
    return {...x, exp: s.exp, days: s.days, type: kind, verb: 'Buy', be, iv: O.atm.find(a=>a.exp===s.exp)?.iv};
  }
  if (kind === 'leaps') {
    const x = (O.leaps || []).slice().sort((a, b) => b.days - a.days)[0];
    return x ? {...x, type: 'call', verb: 'Buy', be: x.be} : null;
  }
  if (kind === 'sellput') {
    const x = (O.puts || []).find(p => p.days >= 28) || (O.puts || [])[0];
    return x ? {...x, type: 'put', verb: 'Sell', be: x.strike - x.mid} : null;
  }
  return null;
}

function addDays(d, n){ const x = new Date(d + 'T12:00Z'); x.setUTCDate(x.getUTCDate() + n); return x.toISOString().slice(0, 10); }

function exitRules(kind, K){
  const m = f => '$' + (K.mid * f).toFixed(2);
  if (kind === 'sellput') return [
    ['Take profit', `buy it back when it costs ${m(0.5)} (you keep half)`],
    ['Get out', 'your reason is gone, or the stock breaks your level'],
    ['Time limit', `close before ${addDays(K.exp, -7)}`]];
  return [
    ['Take profit', kind === 'leaps' ? 'at your target price for the stock' : `sell between ${m(1.5)} and ${m(2)} (+50% to +100%)`],
    ['Cut the loss', `sell at ${m(0.5)} (−50%), or sooner if your reason is gone`],
    ['Time limit', `sell or move to a later date by ${addDays(K.exp, kind === 'leaps' ? -90 : -30)}`]];
}

function planCard(t){
  const S = DATA[t];
  if (!S.opt || !S.c) return '';
  const view = store.get('view:' + t, null), why = store.get('why:' + t, ''), wrong = store.get('wrong:' + t, '');
  const {account:acc,risk}=optSettings(), vol = stockIV(t), L = ivLevel(S,vol);
  const buttons = `<div class="tools" style="margin:0 0 8px">${VIEWS.map(([k, n]) => `<button class="${view === k ? 'on' : ''}" onclick="setPlan('view:${t}','${k}')">${n}</button>`).join('')}</div>`;
  const head = `<div class="card" style="margin-top:14px"><h2>Trade plan</h2><button class="link" onclick="practiceTicker='${t}';go('guide')">Learn options strategies →</button><p class="mute">Check the cost and risk before deciding. For example, a $100 call bought for $3 per share breaks even at $103 at expiry before fees. You can lose the entire premium.</p><div class="mute" style="margin-bottom:6px">1. What do you think ${t} will do?</div>${buttons}`;
  if (!view) return head + `<div class="note">Pick one and the card fills in. "I don't know" means no trade.</div></div>`;

  const I = idea(view, L.k), K = contract(S, I.kind), level = L.k ? IVWORD[L.k] : ['Unknown', 'mid'];
  const what = `<div class="q"><span class="mute">Cost of options</span><span class="v ${level[1]}">${level[0]}${L.k ? ivNote(vol) : ''}</span></div><div class="note" style="margin:0 0 8px">${L.why}</div>
    <div class="q"><span class="mute">2. Trade type</span><span class="v">${I.name}</span></div><div class="note" style="margin:0 0 8px">Why: ${I.why}</div>`;
  if (I.kind === 'none') return head + what + '</div>';
  if (!K) return head + what + `<div class="mute">3. No contract with a usable price yet. It loads with the next nightly update.</div></div>`;

  // contract
  const em = expectedMove(S.c[lastIdx(S)],K.iv,K.days), px = S.c[lastIdx(S)];
  const need = (K.be / px - 1) * 100, inside = Math.abs(K.be - px) <= em;
  const liquid = K.spread_pct != null && K.spread_pct >= 0 && K.spread_pct <= 10 && K.oi >= 100;
  const cost = K.mid * 100, maxLoss = K.verb === 'Sell' ? (K.strike - K.mid) * 100 : cost;
  const pick = `<div class="q"><span class="mute">3. Contract</span><span class="v">${K.verb} ${t} ${K.exp} $${K.strike} ${K.type}</span></div>
    <div class="q"><span class="mute">${K.verb === 'Sell' ? 'You are paid' : 'It costs'}</span><span class="v">about $${cost.toFixed(0)} per contract</span></div>
    <div class="q"><span class="mute">Breakeven at expiry</span><span class="v">$${f2(K.be)} (${pct(need)})</span></div>
    <div class="q"><span class="mute">Move the options expect by then</span><span class="v">${em==null?'—':'±$'+f2(em)}</span></div>
    <div class="note" style="margin:0 0 8px">Why this one: ${I.kind === 'leaps' ? 'the longest date with delta near 0.75, so it moves much like the stock' : I.kind === 'sellput' ? 'about 1–2 months, strike well under the price' : 'about 2–3 months gives the idea time, and delta near 0.6 is the middle choice'}.</div>`;

  // how many
  const budget = I.kind === 'sellput' ? scanInventory(t).cash : riskRoom(t).room, each = I.kind === 'sellput' ? K.strike * 100 : maxLoss;
  const n = each>0 ? Math.floor((budget+1e-8)/each) : 0;
  const size = `<div class="q"><span class="mute">4. Your account $</span><span><input class="field" style="width:120px" type="number" min="0" value="${esc(acc)}" onchange="saveOptSetting('account',this.value)"></span></div>
    <div class="q"><span class="mute">Most you accept losing</span><span><select class="field" style="width:120px" onchange="saveOptSetting('risk',this.value)">${[...new Set([0.5,1,2,3,5,risk])].map(x => `<option value="${x}" ${x === risk ? 'selected' : ''}>${x}%</option>`).join('')}</select></span></div>
    <div class="q"><span class="mute">How many contracts</span><span class="v ${n === 0 ? 'bad' : ''}">${n == null ? 'type your account size' : n === 0 ? I.kind === 'sellput' ? `0: one needs $${each.toLocaleString()} set aside, you have $${budget.toFixed(0)} (Options setups)` : `0: one can lose $${maxLoss.toFixed(0)}, your limit is $${budget.toFixed(0)}` : `${n} (can lose $${(n * maxLoss).toFixed(0)})`}</span></div>
    ${I.kind === 'sellput' ? `<div class="note" style="margin:0 0 8px">Keep $${(K.strike * 100).toLocaleString()} cash per contract in case you must buy the shares.</div>` : ''}`;

  // exits
  const exits = `<div class="mute" style="margin:8px 0 4px">5. When to get out (decide now)</div>${exitRules(I.kind, K).map(([a, b]) => `<div class="q"><span class="mute">${a}</span><span>${b}</span></div>`).join('')}`;

  // checklist
  const dE = S.co?.next ? days(TODAY, S.co.next) : null;
  const held = dE != null && dE >= 0 && S.co.next <= K.exp;
  const unknownReport = !S.etf && (dE == null || dE < 0);
  const mkt = S.market || [], dn = mkt.filter(m => m.t === 'Down').length, up = mkt.filter(m => m.t === 'Up').length;
  const against = view === 'down' ? up * 2 > mkt.length : view !== 'long' && dn * 2 > mkt.length;
  const checks = [
    [!!why.trim(), 'You wrote your reason', 'write your reason'],
    [!!wrong.trim(), 'You wrote what proves you wrong', 'write what proves you wrong'],
    [!unknownReport && soon(t) == null, unknownReport ? 'Check the next earnings date' :
      held ? `Earnings ${dE === 0 ? 'today' : 'in ' + dE + (dE === 1 ? ' day' : ' days')} before or at expiry` :
      soon(t) != null ? 'Earnings within 14 days' : 'No earnings in the next 14 days',
      unknownReport ? 'earnings date unknown' : 'earnings within 14 days'],
    [!against, against ? 'The market is going the other way' : 'The market is not fighting your idea', 'market is against it'],
    ...(view === 'down' || view === 'flat' ? [] : [[S.group !== 'knife', S.group === 'knife' ? 'The stock is falling hard right now' : 'The stock is not in a hard fall', 'stock is falling hard']]),
    [liquid, liquid ? 'Spread and open interest pass' : K.oi==null || K.spread_pct==null ? 'Verify missing spread or open interest' : 'Check the spread and open interest', 'check liquidity'],
    [n > 0, n > 0 ? 'Size fits your limit' : 'Size does not fit yet', n == null ? 'type your account size' : 'too big for your account']];
  if (em!=null && (I.kind === 'call' || I.kind === 'put')) checks.push([inside, inside ? 'Breakeven is inside the expected move' : 'Breakeven is past the expected move', 'needs too big a move']);
  const bad = checks.filter(c => !c[0]);
  const inputs = `<div class="mute" style="margin:8px 0 4px">6. Before you buy</div>
    <input class="field" style="width:100%;margin-bottom:6px" placeholder="I think ${t} will … because …" value="${esc(why)}" onchange="setPlan('why:${t}', this.value)">
    <input class="field" style="width:100%;margin-bottom:6px" placeholder="I am wrong if …" value="${esc(wrong)}" onchange="setPlan('wrong:${t}', this.value)">
    ${checks.map(([ok, txt]) => `<div class="q"><span><span class="mk ${ok ? 'good' : 'bad'}">${ok ? '✓' : '✗'}</span> ${txt}</span></div>`).join('')}`;
  const verdict = bad.length
    ? `<div class="q"><span class="v bad">Not yet: ${bad.map(c => c[2]).join(', ')}.</span></div>`
    : `<div class="q"><span class="v good">Practice plan only. Review the automatic checks and broker quotes.</span></div>`;
  return head + what + pick + size + exits + inputs + verdict +
    `<div class="note">Rules of thumb from an options course. We have not tested that they make money. Prices are from the last data run.</div></div>`;
}

// European approximation for what-if comparisons. Never used as a market quote.
function modelPremium(spot,strike,iv,daysLeft,put,rate=.04){
  if(daysLeft<=0)return Math.max(0,put?strike-spot:spot-strike);
  if(spot===0)return put?strike*Math.exp(-rate*daysLeft/365):0;
  const norm=x=>{
    const z=Math.abs(x), t=1/(1+.2316419*z);
    const tail=.3989422804*Math.exp(-z*z/2)*t*(.319381530+t*(-.356563782+t*(1.781477937+t*(-1.821255978+t*1.330274429))));
    return x<0?tail:1-tail;
  };
  const years=daysLeft/365, v=iv*.01*Math.sqrt(years), discounted=strike*Math.exp(-rate*years);
  const d=Math.log(spot/discounted)/v+v/2;
  const call=spot*norm(d)-discounted*norm(d-v);
  return Math.max(0,put?call+discounted-spot:call);
}
function optionChecker(t,vol){
  const a=DATA[t].opt.atm.find(row=>row.exp===vol.exp);
  const q=window.__PULSE?.quotes?.[t]?.checker;
  const snapshots=q && q.at.slice(0,10)>=DATA[t].d.at(-1) && days(TODAY,q.exp)>0
    ? ['call','put'].filter(side=>q[side]?.ask>0).map(side=>
      `<button type="button" onclick="loadCheckerAsk('${side}')">Load $${f2(q[side].strike)} ${side} · $${f2(q[side].ask)}</button>`).join('') : '';
  const field=(id,title,value='',type='number')=>`<label>${title}
    <input class="field" id="oc_${id}" type="${type}" ${type==='number'?'min="0" step="any" inputmode="decimal"':''} value="${esc(String(value))}"></label>`;
  return `<details class="card fold" id="checker"><summary>Option checker <small>Buy a call or put</small></summary>
    <p class="mute">Yahoo snapshot · stock $${f2(vol.price)} · ${vol.iv==null?'Enter IV below':'ATM IV '+num(vol.iv)+'% · '+esc(vol.at)}. Quotes may be delayed. Check the exact strike and IV at your broker.</p>
    ${snapshots?`<div class="tools">${snapshots}</div><p class="mute">Yahoo asks · expiry ${esc(q.exp)} · fetched ${esc(newsTime(q.at))}. Confirm before trading.</p>`:''}
    <div class="checker-fields" oninput="editChecker(this,event.target)">
      <label>Buy<select class="field" id="oc_side"><option value="call">Call</option><option value="put">Put</option></select></label>
      ${field('expiry','Expiry',vol.exp||'','date')}${field('spot','Stock $',vol.price)}${field('strike','Strike $',a?.strike??'')}
      ${field('iv','IV %',vol.iv??'')}${field('premium','Ask $ per share')}${field('limit','Risk limit $')}${field('target','Stock $ at expiry')}
    </div>
    <div id="oc_result" aria-live="polite"></div>
    <details id="oc_what" class="study-fold"><summary>Before expiry · IV crush &amp; Greeks</summary>
      <p class="mute">Change one thing at a time. Leave the future price or IV blank to hold it steady.</p>
      <div class="checker-fields" oninput="editChecker(this,event.target)">
        ${field('date','Review date','','date')}${field('future','Stock $ then')}${field('newiv','IV % then')}
      </div>
      <div id="oc_before" aria-live="polite"></div>
    </details>
    <p class="mute">Black–Scholes estimate with 4% interest and no dividends or early exercise. One contract covers 100 shares. Fees excluded. The premium can be lost in full.</p>
    <button class="link" onclick="this.closest('details').querySelectorAll('.checker-fields').forEach(f=>f.removeAttribute('data-edited'));render()">Reset to snapshot</button>
  </details>`;
}
function loadCheckerAsk(side){
  const q=window.__PULSE?.quotes?.[cur]?.checker, item=q?.[side];
  if(!item)return;
  const values={side,spot:q.spot,expiry:q.exp,strike:item.strike,iv:item.iv,premium:item.ask};
  for(const [k,value] of Object.entries(values)) document.getElementById('oc_'+k).value=value;
  document.querySelector('.checker-fields').dataset.edited='1';
  checkOption();
}
function editChecker(fields,input){
  fields.dataset.edited='1';
  if(['oc_side','oc_strike','oc_expiry'].includes(input.id))document.getElementById('oc_premium').value='';
  checkOption();
}
function checkOption(){
  const out=document.getElementById('oc_result');
  if(!out)return;
  const before=document.getElementById('oc_before');
  before.innerHTML='';
  const val=k=>document.getElementById('oc_'+k).value;
  const s=+val('spot'), k=+val('strike'), iv=+val('iv'), d=days(TODAY,val('expiry')), put=val('side')==='put';
  if(!(s>0 && k>0 && iv>0 && d>0)){
    out.textContent='Enter a positive stock price, strike and IV, and choose a future expiry.';
    return;
  }
  const row=(label,v)=>`<div class="q"><span>${label}</span><b>${v}</b></div>`;
  const model=modelPremium(s,k,iv,d,put), intrinsic=Math.max(0,put?k-s:s-k);
  const ask=+val('premium'), limit=+val('limit'), target=+val('target');
  const money=s===k?'At the money':intrinsic>0?'In the money':'Out of the money';
  let html=row('At this price',money)+row('Model per share','$'+f2(model))+row('Intrinsic value','$'+f2(intrinsic))+
    row('Expected move · '+d+' days','±$'+f2(expectedMove(s,iv,d)));
  if(ask>0){
    if(ask>=intrinsic)html+=row('Time value per share',dollars(ask-intrinsic));
    if(intrinsic>0 && ask>intrinsic)html+='<p class="mute">In the money today. At this stock price at expiry, the time value would be lost.</p>';
    html+=row('Cost / max loss','$'+f2(100*ask))+row('Breakeven at expiry','$'+f2(put?k-ask:k+ask));
    if(ask<intrinsic)html+='<p class="bad">Ask is below intrinsic value. Recheck the quote.</p>';
    if(val('limit')!=='' && limit>=0)html+=row('Contracts within limit',Math.floor((limit+1e-9)/(ask*100)));
    if(val('target')!=='' && target>=0)html+=row('Expiry P/L · 1 contract','$'+f2(100*(Math.max(0,put?k-target:target-k)-ask)));
  }else html+='<p class="mute">Enter the broker ask to see cost and breakeven. Add a risk limit or expiry price to test a scenario.</p>';
  out.innerHTML=html;
  const review=val('date'), elapsed=review?days(TODAY,review):Math.min(7,d-1);
  const future=val('future')===''?s:+val('future'), newIV=val('newiv')===''?iv:+val('newiv');
  const event=DATA[cur]?.co?.next;
  const risk=event && event>=TODAY && event<=val('expiry')
    ? `<p class="pending">Earnings · ${esc(event)}. Try a lower IV after the report. Confirm the date and time.</p>`:'';
  const price=(spot=s,vol=iv,left=d,r=.04)=>modelPremium(spot,k,vol,left,put,r);
  if(!(elapsed>=0 && elapsed<d && future>0 && newIV>0)){
    before.textContent='Choose today or a later day before expiry and use positive values.';
    return;
  }
  const next=price(future,newIV,d-elapsed), unchanged=price(s,iv,d-elapsed);
  const h=s*.001, up=price(s+h), down=price(s-h);
  const delta=(up-down)/(2*h), gamma=(up+down-2*model)/(h*h);
  const volStep=Math.min(.01,iv/2);
  const vega=(price(s,iv+volStep)-price(s,iv-volStep))/(2*volStep);
  const rho=(price(s,iv,d,.0401)-price(s,iv,d,.0399))*50;
  const theta=price(s,iv,d-1)-model;
  const range=elapsed?expectedMove(s,iv,elapsed):0;
  before.innerHTML=risk+row('After '+elapsed+' days · model per share',dollars(next))+
    row('Time alone · 1 contract',gain(100*(unchanged-model)))+
    row('IV change alone at future price',gain(100*(next-price(future,iv,d-elapsed))))+
    (ask>0?row('Estimated P/L vs ask · 1 contract',gain(100*(next-ask))):'')+
    (elapsed?row('Move to review date','±'+dollars(range))+
      (Math.abs(future-s)>range?'<p class="pending">Your scenario is outside the estimated move. Larger moves can still happen.</p>':''):'')+
    '<h3>Greeks · per share today</h3><p class="mute">Approximate changes with other inputs held steady.</p>'+
    row('Delta · price change per $1 rise',delta.toFixed(3))+
    row('Gamma · delta change per $1 rise',gamma.toFixed(4))+
    row('Theta · one day later',theta.toFixed(3))+
    row('Vega · IV up 1 point',vega.toFixed(3))+
    row('Rho · rate up 1 point',rho.toFixed(3));
}

// Each entry pairs a signed contract count with a put or call. Strikes ascend.
const payoffTypes={
  'Cash-secured put':['-1P'], 'Covered call':['-1C'], 'Protective put':['1P'], 'Collar':['1P','-1C'],
  'Bull call spread':['1C','-1C'], 'Bear put spread':['-1P','1P'],
  'Bull put spread':['1P','-1P'], 'Bear call spread':['-1C','1C'],
  'Long straddle':['1P','1C'], 'Long strangle':['1P','1C'],
  'Iron condor':['1P','-1P','-1C','1C'], 'Call butterfly':['1C','-2C','1C'],
  'Calendar spread':['-1C','1C'], 'Diagonal spread':['1C','-1C']
};
function payoffs(legs,basis,iv){
  const debit=legs.reduce((v,l)=>v+l.n*l.premium,0);
  const near=Math.min(...legs.map(l=>l.days));
  const mixed=legs.some(l=>l.days!==near);
  const value=s=>100*((basis==null?0:s-basis)-debit+legs.reduce((v,l)=>
    v+l.n*modelPremium(s,l.strike,iv,l.days-near,l.put),0));
  if(mixed)return {debit,value,mixed};
  const strikes=[...new Set([0,...legs.map(l=>l.strike)])].sort((a,b)=>a-b);
  const amounts=strikes.map(value);
  const slope=legs.reduce((v,l)=>l.put?v:v+l.n,basis==null?0:1);
  const roots=new Set();
  strikes.forEach((s,i)=>{
    const p=amounts[i], m=i===strikes.length-1?slope*100:(amounts[i+1]-p)/(strikes[i+1]-s);
    if(Math.abs(p)<1e-7)roots.add(s.toFixed(2));
    if(m && s-p/m>s && (i===strikes.length-1 || s-p/m<strikes[i+1]))roots.add((s-p/m).toFixed(2));
  });
  return {debit,value,mixed,loss:slope<0?Infinity:Math.max(0,-Math.min(...amounts)),
    profit:slope>0?Infinity:Math.max(0,...amounts),roots:[...roots]};
}
function payoffForm(){
  return `<details class="card fold" id="payoff"><summary>Strategy payoff <small>Compare risk at expiry</small></summary>
    <p class="mute">Enter your own quotes per share. One set of standard contracts, before fees. Use the same expiry unless two dates are shown.</p>
    <label>Strategy<select class="field" id="pf_type" onchange="payoffFields()">${Object.keys(payoffTypes).map(x=>`<option>${x}</option>`).join('')}</select></label>
    <div id="pf_inputs" oninput="payoffRefresh()"></div><div id="pf_result" aria-live="polite"></div>
    <p class="mute">At expiry only. A short option can be assigned early. Confirm share coverage, cash, fills and exercise instructions with your broker.</p></details>`;
}
function payoffFields(){
  const type=$('#pf_type').value;
  const field=(id,title)=>`<label>${title}<input type="number" min="0" step="any" class="field" inputmode="decimal" id="pf_${id}"></label>`;
  const shares=['Covered call','Protective put','Collar'].includes(type), mixed=['Calendar spread','Diagonal spread'].includes(type);
  const same=['Calendar spread','Long straddle'].includes(type);
  $('#pf_inputs').innerHTML=`<div class="checker-fields">${shares?field('basis','100 shares · cost each $'):''}
    ${field('target',mixed?'Stock $ at first expiry':'Stock $ at expiry')}${mixed?field('extra','Days left on long call')+field('iv','Long IV % then'):field('budget','Risk limit $ · optional')}</div>
    ${payoffTypes[type].map((code,i)=>{
      const name=(code.startsWith('-')?'Sell ':'Buy ')+Math.abs(parseInt(code))+(code.endsWith('P')?' put':' call');
      return `<div class="checker-fields">${same&&i===1?'':field('k'+i,name+' · strike $')}${field('p'+i,(same&&i===1?name+' · same strike · ':'')+'Premium $')}</div>`;
    }).join('')}`;
  payoffRefresh();
}
function payoffRefresh(){
  const el=$('#pf_result'), type=$('#pf_type').value;
  const read=id=>tradeNumber($('#pf_'+id)?.value);
  const basis=read('basis'), target=read('target'), risk=read('budget'), extra=read('extra'), iv=read('iv');
  const legs=payoffTypes[type].map((code,i)=>({n:parseInt(code),put:code.endsWith('P'),
    strike:read('k'+($('#pf_k'+i)?i:0)),premium:read('p'+i),days:code.startsWith('-')?0:extra||0}));
  if(legs.some(l=>!(l.strike>0 && l.premium>0)) || ($('#pf_basis') && !(basis>0)) ||
      ($('#pf_extra') && !(extra>0 && Number.isInteger(extra) && iv>0))){
    el.textContent='Complete the strikes, premiums and any share or time inputs.';return;
  }
  if(legs.some((l,i)=>i && l.strike<=legs[i-1].strike && $('#pf_k'+i))){
    el.textContent='Enter strikes from lowest to highest.';return;
  }
  if(type==='Call butterfly' && Math.abs(legs[0].strike+legs[2].strike-2*legs[1].strike)>.001){
    el.textContent='For this butterfly, use equally spaced strikes.';return;
  }
  const p=payoffs(legs,basis,iv);
  const line=(a,b)=>`<div class="q"><span>${a}</span><b>${b}</b></div>`;
  let html=line(p.debit>=0?'Option cost':'Option credit',dollars(Math.abs(p.debit)*100));
  if(type==='Cash-secured put')html+=line('Cash to buy 100 shares',dollars(legs[0].strike*100));
  if(p.mixed)html+='<p class="mute">The later call still has time value. First-expiry P/L depends on your IV estimate. Model assumes 4% interest and no dividends or early exercise.</p>';
  else {
    html+=line('Max loss',dollars(p.loss))+line('Max gain',isFinite(p.profit)?dollars(p.profit):'Uncapped')+
      line('Breakeven',p.roots.map(n=>dollars(+n)).join(' / ')||'None');
    if(p.loss<.01 || p.profit<.01)html+='<p class="pending">Recheck premiums, share basis and strikes before sizing.</p>';
    else if(risk!=null && risk>=0)html+=line('Sets within loss limit',Math.floor((risk+1e-9)/p.loss));
  }
  if(target!=null && target>=0)html+=line(p.mixed?'Est. first-expiry P/L':'P/L at expiry',gain(p.value(target)));
  el.innerHTML=html;
}

function skewNote(t){
  const q=window.__PULSE?.quotes?.[t]?.checker;
  if(!q?.skew || q.at.slice(0,10)<DATA[t].d.at(-1) || days(TODAY,q.exp)<=0)
    return '<p class="mute">Skew unavailable. Need two comparable quotes at the same expiry.</p>';
  const {call,put}=q.skew, diff=put.iv-call.iv;
  return `<details class="study-fold"><summary>IV skew · ${diff===0?'Even':(diff>0?'Puts':'Calls')+' higher by '+f2(Math.abs(diff))+' pts'}</summary>
    <p>At ${esc(q.exp)}, the $${f2(put.strike)} put has ${num(put.iv)}% IV and the $${f2(call.strike)} call has ${num(call.iv)}% IV.</p>
    <p class="mute">Roughly 5% below and above the stock price. This measures the difference in IV across strikes. It does not predict direction. Yahoo · ${esc(newsTime(q.at))}.</p></details>`;
}
function studyGuide(){
  const course='https://app.theartofoptionstrading.com/#';
  const links=(u,label)=>`<a href="${course}${u}" target="_blank" rel="noopener noreferrer">${label} ↗</a>`;
  const topics=[
    ['Option prices','A $100 call bought for $4 needs $104 to break even at expiry. At $102 it has value but loses $200 per contract. Check time value and Greeks.'],
    ['Buying','Compare your review date with expiry. In Option checker, test a flat stock and a lower IV as well as your target.'],
    ['Selling and collars','A sold put can require buying 100 shares per contract. A covered call can take your shares away. A collar adds a put to limit downside and a sold call to cap upside.'],
    ['Spreads','Use Strategy payoff to enter both sides. For calendars and diagonals, test the value left on the longer call at the first expiry.'],
    ['Risk','Set a dollar loss limit first. Check existing premium and assignment cash in Journal. Spreads and poor fills can cost more than expected.'],
    ['Finding an idea','Name a catalyst and its date. Check earnings timing, the calendar and the chart before writing your reason.'],
    ['Choosing a trade','Compare how far the stock must move with the estimated move by your date. Compare cost, maximum loss and upside for two strategies.'],
    ['Setting up','Record a reason, review date, exit plan and what would change your mind in Journal. Check the current bid and ask before entering.'],
    ['Managing','Review positions due today. When rolling, record the close and new trade separately to keep the first result visible.'],
    ['Psychology','Use Trade review after closing. A profitable trade can still break a rule. Record your mood and one change for next time.']
  ];
  return `<details class="card fold" id="options-study"><summary>Options study guide <small>10 chapters · 78 examples</small></summary>
    <p class="mute">Quick notes for Stock Desk. The lesson, example, practice and sheet links open your course and may require sign-in.</p>
    <div class="study-links">${links('/examples','All examples')}${links('/cheatsheets','All sheets')}${links('/glossary','Glossary')}${links('/lab','Lab')}</div>
    ${topics.map(([title,text],i)=>`<details class="study-fold"><summary>${i+1}. ${title}</summary><p>${text}</p>
      <div class="study-links">${['Lesson','Practice','Sheet'].map((k,j)=>links('/chapter/'+(i+1)+['','/practice','/sheet'][j],k)).join('')}
      ${i>=1&&i<=4?links('/examples/ch'+(i+1),'Examples'):''}</div></details>`).join('')}
    <div class="study-links">${links('/charts','Charts')}${links('/bonus/2','Ideas')}${links('/bonus/3','Checklist')}${links('/toolkit','Workbook')}${links('/exam','Exam intro')}</div>
  </details>`;
}

// Original practice cases on one imaginary $100 stock. Reuse the stock payoff engine.
// Each leg is [signed size + type, strike, premium, days]. Same-date cases use 30 days.
const OPTION_LESSONS = [
  ['Long call','up','You expect a rise before a specific date. A call gives you the right to buy at the strike.',
   'Time works against you. Even a small rise can lose money if it fails to cover the premium.',[['1C',100,4]]],
  ['Long put','down','You expect a drop. A put gives you the right to sell at the strike.',
   'The fall must be big enough, soon enough. A bounce or a fall in IV can hurt before expiry.',[['1P',100,4]]],
  ['LEAPS call','up','Your idea could take over a year. A lower strike gives the call more value from the shares themselves.',
   'More time costs more. A long delay or falling IV can hurt. You get no dividends and can lose the premium.',[['1C',85,22,540]]],
  ['Bull call spread','up','You see a rise toward $110. Sell the higher call to lower the entry cost.',
   'You give up gains above $110. The sold call can be assigned early.',[['1C',100,5],['-1C',110,2]]],
  ['Bear put spread','down protect','You see a fall toward $90. Sell the lower put to reduce the cost.',
   'Gains stop below $90. If used as a hedge, your shares can keep falling. The example shows the options alone.',[['-1P',90,2],['1P',100,5]]],
  ['Bull put spread','up flat','You think the stock will hold above $95. Sell a put and buy a lower put to limit the downside.',
   'A gap below $90 can cost more than the credit. Keep both legs together and plan for early assignment.',[['1P',90,1],['-1P',95,2.5]]],
  ['Bear call spread','down flat','You think $105 will hold as a ceiling. Sell a call and buy the higher call for protection.',
   'A rally above $110 can cause the maximum expiry loss. The sold call may be assigned early.',[['-1C',105,2.5],['1C',110,1]]],
  ['Cash-secured put','up flat','You would happily own 100 shares at $95. Set aside $9,500 before selling this put.',
   'You may have to buy at $95 even after a crash. The credit only cushions a small part of that drop.',[['-1P',95,2]]],
  ['Covered call','flat up','You own 100 shares and would sell them at $105. Collect a premium for making that commitment.',
   'A rally may take your shares away. You still bear nearly the whole downside of the shares.',[['-1C',105,2]],100],
  ['Protective put','protect down','You own shares and want a temporary floor under them, for example through earnings.',
   'Insurance costs money and expires. A high IV can make that protection expensive.',[['1P',95,2]],100],
  ['Collar','protect flat','Protect shares with a put. Help pay for it by promising to sell the shares at a higher price.',
   'The floor and ceiling only apply while both legs are in place. Early assignment can remove your shares.',[['1P',95,3],['-1C',110,2]],100],
  ['Long straddle','big','You expect a large move either way. Buy a call and a put at the same strike.',
   'You pay twice. A small move or falling IV after news can hurt both sides together.',[['1P',100,4],['1C',100,4]]],
  ['Long strangle','big','You expect a very large move. Two different strikes lower the cost in this example.',
   'You need a bigger move than with the straddle example. Both options can expire worthless.',[['1P',95,2],['1C',105,2]]],
  ['Iron condor','flat','You expect a range. Sell the inner put and call, then buy protection farther out.',
   'A large move either way hurts. Four bid–ask spreads and early assignment can change the outcome.',[['1P',90,1],['-1P',95,2],['-1C',105,2],['1C',110,1]]],
  ['Iron butterfly','flat','You expect a finish close to $100 and options are expensive. Sell the middle put and call, then buy protection on both sides.',
   'The credit is large but the best outcome needs a precise finish. Either short option can be assigned.',[['1P',90,1],['-1P',100,4],['-1C',100,4],['1C',110,1]]],
  ['Call butterfly','flat','You expect a finish close to $100. Sell two middle calls and buy one call on each side.',
   'The best outcome requires a very precise finish. Either short call can be assigned.',[['1C',90,12],['-2C',100,5],['1C',110,1]]],
  ['Calendar spread','flat','You expect little movement at first. Sell the near call and keep a later call at the same strike.',
   'A large early move or a drop in the later IV can hurt. The short call may be assigned first.',[['-1C',100,3,30],['1C',100,6,90]]],
  ['Diagonal spread','up flat','You expect a slow rise. Buy a later, lower-strike call and sell a nearer, higher-strike call.',
   'The two calls change value differently. A fast rally can trigger assignment while the later call is still open.',[['1C',90,13,120],['-1C',105,2,30]]],
  ['Naked call','risk','Risk example only. A seller promises shares at $105 without owning them or a protective call.',
   'Loss has no upper limit. At $150 the $200 credit leaves a $4,300 loss. Compare a bear call spread instead.',[['-1C',105,2]]]
];
const outlooks={up:'Up',down:'Down',flat:'Sideways',big:'Big move either way',protect:'Protect shares',risk:'Uncovered risk',all:'All strategies'};
let learnView='up', lessonIndex=0, practiceTicker='', practicePrice=102, practiceIV=30;
function optionSchool(){
  const choices=TICK.filter(t=>DATA[t]?.opt?.atm);
  return `<section class="card options-school" id="strategies">
    <h1>Learn options</h1>
    <p>Start with your idea. How far might the stock move, and by when?</p>
    <details class="study-fold"><summary>Start here · Calls, puts and IV</summary>
      <p>A <b>call</b> lets the buyer buy shares at a set price, the strike. A <b>put</b> lets the buyer sell there. The buyer pays a premium. The seller collects it and can be required to deliver shares or buy them, even before expiry.</p>
      <p><b>High IV</b> means options price in larger swings. Earnings, a court ruling or market stress can raise uncertainty. Higher IV usually raises the price of both calls and puts if other inputs stay fixed. A drop after news can hurt a buyer even when the stock moves the right way.</p>
      <p><b>Low IV</b> means smaller swings are priced in. Buying may cost less, but the stock can sit still as time runs out. A high premium can reflect real danger for a seller.</p>
      <p>Compare similar expiries for the same stock. If IV ranged from 20% to 60%, today’s 30% gives a rank of 25 out of 100. Percentile counts how often IV was lower. A raw IV of 50% can be high for one stock and low for another.</p>
      <p>IV measures the size of possible moves in either direction. At $100 and 30% IV, a rough 30-day move is ±$8.60. Compare that with what your idea needs. Price can move beyond that range.</p>
      <p>Before entry, check the catalyst, the exact expiry, the bid and ask, your exit and the dollar loss you can handle. If the idea is unclear, waiting is an option.</p>
    </details>
    <details class="study-fold" id="iv-lab"><summary>What if IV falls after earnings?</summary>
      <p>Imagine paying $5.88 for a $100 call with 30 days left. The stock rises from $100 to $102 overnight. Drag IV down to see how you could still lose money.</p>
      <label>IV after the report <output id="iv-demo-value">25%</output><input type="range" min="10" max="90" id="iv-demo" value="25" oninput="showIVDemo(+this.value)"></label>
      <div id="iv-demo-result" aria-live="polite">${ivDemo(25)}</div>
      <p class="mute">One contract · 29 days left · Black–Scholes estimate at 4% with no dividends, fees or early exercise. The premium can fall to zero.</p>
    </details>
    <div class="school-inputs">
      <label>My outlook<select class="field" id="learn-view" onchange="changeOutlook(this.value)">${Object.entries(outlooks).map(([k,v])=>`<option value="${k}" ${k===learnView?'selected':''}>${v}</option>`).join('')}</select></label>
      <label>Strategy<select class="field" id="learn-strategy" onchange="lessonIndex=+this.value;showLesson()">${lessonOptions()}</select></label>
    </div>
    <div id="lesson">${lessonBody()}</div>
    <details class="study-fold" id="apply-lesson"><summary>Check a stock’s IV and earnings</summary>
      <label>Stock<select id="learn-ticker" class="field" onchange="practiceTicker=this.value;showStockLesson()">
        <option value="">Choose a stock</option>${choices.map(t=>`<option ${t===practiceTicker?'selected':''}>${esc(t)}</option>`).join('')}</select></label>
      <div id="lesson-stock">${stockLesson()}</div>
    </details>
    <details class="study-fold"><summary>How the wheel works</summary>
      <p>Start with cash for 100 shares. Sell a cash-secured put only at a price you would accept. If assigned, you own the shares. A covered call can then commit you to sell them. A falling stock can lose far more than both credits. A call below your cost can lock in a loss.</p>
    </details>
    <small>Practice only. Review the <a href="https://www.optionseducation.org/strategies/all-strategies-en?page=1" target="_blank" rel="noopener noreferrer">OIC strategy library ↗</a> and the course below.</small>
  </section>`;
}
function ivDemo(iv){
  const value=modelPremium(102,100,iv,29,false);
  return `<p>Estimated call price <b>${dollars(value)}</b> · change per contract <b class="${tone(value-5.88)}">${gain((value-5.88)*100)}</b></p>`;
}
function showIVDemo(iv){
  $('#iv-demo-value').textContent=iv+'%';
  $('#iv-demo-result').innerHTML=ivDemo(iv);
}
function lessonOptions(){
  return OPTION_LESSONS.map(([name,tags],i)=>learnView==='all'||tags.split(' ').includes(learnView)?
    `<option value="${i}" ${i===lessonIndex?'selected':''}>${name}</option>`:'').join('');
}
function changeOutlook(view){
  learnView=view;
  const select=$('#learn-strategy');
  select.innerHTML=lessonOptions();
  lessonIndex=+select.value;
  showLesson();
}
function showLesson(){
  $('#lesson').innerHTML=lessonBody();
  showStockLesson();
}
function lessonBody(){
  const [name,,why,risk,trades,basis]=OPTION_LESSONS[lessonIndex];
  const legs=trades.map(([c,strike,premium,d=30])=>({n:parseInt(c),put:c.endsWith('P'),strike,premium,days:d}));
  const p=payoffs(legs,basis,practiceIV);
  const target=p.value(practicePrice);
  const line=(label,value)=>`<div class="q"><span>${label}</span><b>${value}</b></div>`;
  return `<h2>${name}</h2><p>${why}</p>
    <div class="lesson-example">
      <small>Example · Stock starts at $100${basis?' · Own 100 shares at $100':''}</small>
      ${legs.map(l=>line((l.n>0?'Buy':'Sell')+' '+Math.abs(l.n)+' × $'+l.strike+(l.put?' put':' call'),l.days+' days · $'+f2(l.premium))).join('')}
      ${line(p.debit>=0?'Total premium paid':'Total premium received',dollars(Math.abs(p.debit)*100))}
      ${p.mixed?`<label>Later call IV at first expiry · ${practiceIV}%<input aria-label="Later call IV" type="range" min="10" max="100" value="${practiceIV}" oninput="practiceIV=+this.value;updateExample()"></label>`:
      line('Breakeven at expiry',p.roots.map(x=>dollars(+x)).join(' / ')||'—')+line('Maximum loss',isFinite(p.loss)?dollars(p.loss):'Unlimited')}
      <label>Stock at ${p.mixed?'first ':''}expiry · $${practicePrice}<input aria-label="Stock at expiry" type="range" min="50" max="150" value="${practicePrice}" oninput="practicePrice=+this.value;updateExample()"></label>
      <div aria-live="polite" class="lesson-profit">${p.mixed?'Estimated result':'Profit or loss'} <b class="${tone(target)}">${gain(target)}</b></div>
      <small>Premiums per share · 100 shares per contract · before fees. ${p.mixed?'Later call modeled at 4% interest with no dividends. Its value can change.':'Assumes all legs held to expiry.'}</small>
    </div>
    <p><b>What can go wrong?</b> ${risk}</p>${courseHelp(name,true)}`;
}
function updateExample(){
  // Preserve the actual range controls while the user drags or uses arrow keys.
  const next=document.createElement('div');
  next.innerHTML=lessonBody();
  const labels=next.querySelectorAll('label');
  $('#lesson').querySelectorAll('label').forEach((el,i)=>el.firstChild.data=labels[i].firstChild.data);
  $('#lesson .lesson-profit').innerHTML=next.querySelector('.lesson-profit').innerHTML;
}
function stockLesson(){
  const t=practiceTicker,s=DATA[t];
  if(!s?.opt) return '';
  const v=stockIV(t), [name]=OPTION_LESSONS[lessonIndex];
  const kind=payoffTypes[name]?'payoff':name==='Naked call'?null:'checker';
  const read=v.rank==null?'No usable IV rank.':`${ivLevel(s,v).why} ${v.rank<25?'Low in this range. Check if the move can cover the premium.':v.rank>50?'Upper half of this range. Check for an event and a possible IV drop.':'Compare the premium with the size of your expected move.'}`;
  return `<p><b>${esc(t)} · 90-day IV ${v.iv==null?'unavailable':num(v.iv)+'%'}</b>${v.iv!=null?' · '+esc(v.at):''}</p>
    <p>${read}</p>${v.move!=null?`<p>Estimated 90-day move ±${dollars(v.move)}. Your example above still uses a fictional $100 stock.</p>`:''}
    ${s.etf?'':`<p>Earnings · ${!dateConflict(t)&&s.co?.next>=TODAY?dayName(s.co.next)+' · '+reportText(t):'Verify date and time'}</p>`}
    ${kind?`<button class="primary" onclick="practiceContract()">Open ${esc(t)} ${kind==='checker'?'option checker':'payoff tool'}</button>`:''}
    <p class="mute">Use your broker’s quotes for the exact strikes and dates. The calculator cannot place orders.</p>`;
}
function showStockLesson(){ $('#lesson-stock').innerHTML=stockLesson(); }
function practiceContract(){
  const [name]=OPTION_LESSONS[lessonIndex];
  go(practiceTicker);
  jumpStockSection('options');
  const panel=$(payoffTypes[name]?'#payoff':'#checker');
  panel.open=true;
  if(payoffTypes[name]){
    $('#pf_type').value=name;
    payoffFields();
  }else{
    $('#oc_side').value=name==='Long put'?'put':'call';
    editChecker($('#oc_side').closest('.checker-fields'),$('#oc_side'));
    if(name==='LEAPS call'){
      $('#oc_expiry').value=DATA[cur].opt.iv1yExp>TODAY?DATA[cur].opt.iv1yExp:'';
      $('#oc_iv').value='';
      checkOption();
    }
  }
  panel.scrollIntoView({block:'start'});
}
