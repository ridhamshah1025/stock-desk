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
const IVWORD = {low: ['Cheap', 'good'], mid: ['Normal', 'mid'], high: ['Expensive', 'bad']};
// Until IV rank exists, the word only compares with the stock's recent moves, so say that.
const ivNote = R => R.rank != null ? '' : ' vs its recent moves';

function idea(view, level){
  const high = level === 'high';
  if (view === 'long') return {kind: 'leaps', name: 'Buy a long-dated call (LEAPS)', why: 'It follows the stock for 1 year or more and costs less than 100 shares.'};
  if (view === 'up') return high
    ? {kind: 'sellput', name: 'Sell a cash-secured put', why: 'Options are expensive, so it is better to be the one paid. Only if you want to own the stock.'}
    : {kind: 'call', name: 'Buy a call', why: 'You think it goes up and options are not expensive.'};
  if (view === 'down') return high
    ? {kind: 'none', name: 'Bear call spread', why: 'Options are expensive, so buying a put costs too much. Pick the strikes at your broker.'}
    : {kind: 'put', name: 'Buy a put', why: 'You think it goes down and options are not expensive.'};
  return {kind: 'none', name: high ? 'Iron condor (two spreads)' : 'Skip it', why: high ? 'An advanced trade with four options. Skip it unless you have practised it.' : 'Sideways with cheap options leaves little to earn.'};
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

function addDays(d, n){ const x = new Date(d + 'T12:00'); x.setDate(x.getDate() + n); return x.toISOString().slice(0, 10); }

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
  const acc = store.get('acc', ''), risk = store.get('risk', 2), vol = stockIV(t), L = ivLevel(S,vol);
  const buttons = `<div class="tools" style="margin:0 0 8px">${VIEWS.map(([k, n]) => `<button class="${view === k ? 'on' : ''}" onclick="setPlan('view:${t}','${k}')">${n}</button>`).join('')}</div>`;
  const head = `<div class="card" style="margin-top:14px"><h2>Trade plan</h2><p class="mute">Check the cost and risk before deciding. For example, a $100 call bought for $3 per share breaks even at $103 at expiry before fees. You can lose the entire premium.</p><div class="mute" style="margin-bottom:6px">1. What do you think ${t} will do?</div>${buttons}`;
  if (!view) return head + `<div class="note">Pick one and the card fills in. "I don't know" means no trade.</div></div>`;

  const I = idea(view, L.k), K = contract(S, I.kind), level = L.k ? IVWORD[L.k] : ['Unknown', 'mid'];
  const what = `<div class="q"><span class="mute">Cost of options</span><span class="v ${level[1]}">${level[0]}${L.k ? ivNote(vol) : ''}</span></div><div class="note" style="margin:0 0 8px">${L.why}</div>
    <div class="q"><span class="mute">2. Trade type</span><span class="v">${I.name}</span></div><div class="note" style="margin:0 0 8px">Why: ${I.why}</div>`;
  if (I.kind === 'none') return head + what + '</div>';
  if (!K) return head + what + `<div class="mute">3. No contract with a usable price yet. It loads with the next nightly update.</div></div>`;

  // contract
  const em = expectedMove(S.c[lastIdx(S)],K.iv,K.days), px = S.c[lastIdx(S)];
  const need = (K.be / px - 1) * 100, inside = Math.abs(K.be - px) <= em;
  const liquid = K.spread_pct != null && K.spread_pct <= 10 && (K.oi == null || K.oi >= 100);
  const cost = K.mid * 100, maxLoss = K.verb === 'Sell' ? (K.strike - K.mid) * 100 : cost;
  const pick = `<div class="q"><span class="mute">3. Contract</span><span class="v">${K.verb} ${t} ${K.exp} $${K.strike} ${K.type}</span></div>
    <div class="q"><span class="mute">${K.verb === 'Sell' ? 'You are paid' : 'It costs'}</span><span class="v">about $${cost.toFixed(0)} per contract</span></div>
    <div class="q"><span class="mute">Breakeven at expiry</span><span class="v">$${f2(K.be)} (${pct(need)})</span></div>
    <div class="q"><span class="mute">Move the options expect by then</span><span class="v">${em==null?'—':'±$'+f2(em)}</span></div>
    <div class="note" style="margin:0 0 8px">Why this one: ${I.kind === 'leaps' ? 'the longest date with delta near 0.75, so it moves much like the stock' : I.kind === 'sellput' ? 'about 1–2 months, strike well under the price' : 'about 2–3 months gives the idea time, and delta near 0.6 is the middle choice'}.</div>`;

  // how many
  const budget = acc > 0 ? acc * risk / 100 : null, n = budget == null ? null : Math.floor(budget / maxLoss);
  const size = `<div class="q"><span class="mute">4. Your account $</span><span><input class="field" style="width:120px" type="number" min="0" value="${esc(acc)}" onchange="setPlan('acc', +this.value)"></span></div>
    <div class="q"><span class="mute">Most you accept losing</span><span><select class="field" style="width:120px" onchange="setPlan('risk', +this.value)">${[0.5, 1, 2, 3, 5].map(x => `<option value="${x}" ${x === risk ? 'selected' : ''}>${x}%</option>`).join('')}</select></span></div>
    <div class="q"><span class="mute">How many contracts</span><span class="v ${n === 0 ? 'bad' : ''}">${n == null ? 'type your account size' : n === 0 ? `0: one can lose $${maxLoss.toFixed(0)}, your limit is $${budget.toFixed(0)}` : `${n} (can lose $${(n * maxLoss).toFixed(0)})`}</span></div>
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
    [liquid, liquid ? 'Enough people trade this contract' : 'Hard to trade: wide gap between buy and sell price, or few open contracts', 'contract is hard to trade'],
    [n > 0, n > 0 ? 'Size fits your limit' : 'Size does not fit yet', n == null ? 'type your account size' : 'too big for your account']];
  if (em!=null && (I.kind === 'call' || I.kind === 'put')) checks.push([inside, inside ? 'Breakeven is inside the expected move' : 'Breakeven is past the expected move', 'needs too big a move']);
  const bad = checks.filter(c => !c[0]);
  const inputs = `<div class="mute" style="margin:8px 0 4px">6. Before you buy</div>
    <input class="field" style="width:100%;margin-bottom:6px" placeholder="I think ${t} will … because …" value="${esc(why)}" onchange="setPlan('why:${t}', this.value)">
    <input class="field" style="width:100%;margin-bottom:6px" placeholder="I am wrong if …" value="${esc(wrong)}" onchange="setPlan('wrong:${t}', this.value)">
    ${checks.map(([ok, txt]) => `<div class="q"><span><span class="mk ${ok ? 'good' : 'bad'}">${ok ? '✓' : '✗'}</span> ${txt}</span></div>`).join('')}`;
  const verdict = bad.length
    ? `<div class="q"><span class="v bad">Not yet: ${bad.map(c => c[2]).join(', ')}.</span></div>`
    : `<div class="q"><span class="v good">All boxes pass. Check the live price at your broker, then decide.</span></div>`;
  return head + what + pick + size + exits + inputs + verdict +
    `<div class="note">Rules of thumb from an options course. We have not tested that they make money. Prices are from the last data run.</div></div>`;
}

// European approximation for what-if comparisons. Never used as a market quote.
function modelPremium(spot,strike,iv,daysLeft,put){
  const norm=x=>{
    const z=Math.abs(x), t=1/(1+.2316419*z);
    const tail=.3989422804*Math.exp(-z*z/2)*t*(.319381530+t*(-.356563782+t*(1.781477937+t*(-1.821255978+t*1.330274429))));
    return x<0?tail:1-tail;
  };
  const years=daysLeft/365, v=iv*.01*Math.sqrt(years), discounted=strike*Math.exp(-.04*years);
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
    <p class="mute">Black–Scholes estimate with 4% interest and no dividends or early exercise. One contract covers 100 shares. Fees excluded. The premium can be lost in full.</p>
    <button class="link" onclick="this.closest('details').querySelector('.checker-fields').removeAttribute('data-edited');render()">Reset to snapshot</button>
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
  const val=k=>document.getElementById('oc_'+k).value;
  const s=+val('spot'), k=+val('strike'), iv=+val('iv'), d=days(TODAY,val('expiry')), put=val('side')==='put';
  if(!(s>0 && k>0 && iv>0 && d>0)){
    out.textContent='Enter a positive stock price, strike and IV, and choose a future expiry.';
    return;
  }
  const row=(label,v)=>`<div class="q"><span>${label}</span><b>${v}</b></div>`;
  const model=modelPremium(s,k,iv,d,put), intrinsic=Math.max(0,put?k-s:s-k);
  const ask=+val('premium'), limit=+val('limit'), target=+val('target');
  let html=row('Model per share','$'+f2(model))+row('Intrinsic value','$'+f2(intrinsic))+
    row('Expected move · '+d+' days','±$'+f2(expectedMove(s,iv,d)));
  if(ask>0){
    html+=row('Cost / max loss','$'+f2(100*ask))+row('Breakeven at expiry','$'+f2(put?k-ask:k+ask));
    if(ask<intrinsic)html+='<p class="bad">Ask is below intrinsic value. Recheck the quote.</p>';
    if(val('limit')!=='' && limit>=0)html+=row('Contracts within limit',Math.floor((limit+1e-9)/(ask*100)));
    if(val('target')!=='' && target>=0)html+=row('Expiry P/L · 1 contract','$'+f2(100*(Math.max(0,put?k-target:target-k)-ask)));
  }else html+='<p class="mute">Enter the broker ask to see cost and breakeven. Add a risk limit or expiry price to test a scenario.</p>';
  out.innerHTML=html;
}
