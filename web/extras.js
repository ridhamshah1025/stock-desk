// Extra checks around a trade: warnings, order tip, earnings plan, price alerts, practice stage,
// ideas outside the list and the direction of the whole account. Rules in our own words, not a tested edge.
const niceDay=d=>new Date(d+'T12:00Z').toLocaleDateString('en-US',{weekday:'short',month:'short',day:'numeric',timeZone:'UTC'});

function warnList(x){
  const rows=x?.warn||[];
  return rows.length?`<div class="watch-out"><b>Watch out</b><ul>${rows.map(w=>`<li>${esc(w.txt)}</li>`).join('')}</ul></div>`:'';
}

// Work the order: start at the middle price, give up at most half of the gap to the instant price.
function orderTip(m){
  if(!m?.legs?.every(q=>q.bid>=0&&q.ask>0))return '';
  const instant=Math.abs(m.legs.reduce((v,q)=>v+(q.side>0?q.ask:-q.bid),0));
  const limit=m.net+(instant-m.net)/2;
  return `<p class="mute"><b>Order tip:</b> use a limit order near ${dollars(m.net)} for the whole trade. ${m.credit?'Do not accept less than':'Do not pay more than'} ${dollars(limit)}. Skip the first and last 15 minutes of the day.</p>`;
}

// ---------- practice first, then half size, then full size ----------
function stageNote(){
  if(!window.__user)return '';
  const st=store.get('paper',null)?.stats||{n:0}, goal=20;
  const rated=trades().filter(x=>!openTrade(x)&&['yes','no'].includes(x.rule)), kept=rated.filter(x=>x.rule==='yes').length;
  const score=rated.length?Math.round(100*kept/rated.length):null;
  const [word,cls,text]=st.n<goal?['Practice','mid',`${st.n} of ${goal} pretend trades closed. Keep real money small or at zero until ${goal} are closed.`]:
    !(st.perTrade>0)?['Practice','bad',`${st.n} pretend trades closed and they lose ${dollars(Math.abs(st.perTrade||0))} each on average. Do not trade this with real money.`]:
    score!=null&&score<80?['Practice','mid',`Pretend trades make money, but you followed your plan on only ${score}% of your own trades. Get to 80% first.`]:
    rated.length<goal?['Half size','good',`Pretend trades make ${dollars(st.perTrade)} each on average. Trade at half size until you have rated ${goal} of your own trades (${rated.length} now).`]:
    ['Full size','good',`Pretend trades make money and you followed your plan on ${score}% of your trades.`];
  return `<div class="card stage"><b>Your stage</b> <span class="pill ${cls}">${word}</span>
    <meter min="0" max="${goal}" value="${Math.min(st.n,goal)}" aria-label="Pretend trades closed"></meter><p>${esc(text)}</p></div>`;
}

// ---------- earnings trade ----------
function earnPlanOf(t){
  const p=setupView(t)?.earnPlan, today=marketClock().date;
  return p&&p.exitOn>=today&&p.asof===DATA[t].d.at(-1)?p:null;
}
function earnSize(t,p){ return p.main?Math.floor((riskRoom(t).room/2+1e-8)/p.main.maxLoss):0; }
function earnState(t,p){
  const today=marketClock().date, late=p.enterBy<today;
  const checks=p.checks.map(c=>c.k==='Half size'?{...c,ok:earnSize(t,p)>0,txt:`${earnSize(t,p)} contract(s) · half your normal risk is ${dollars(riskRoom(t).room/2)} · one can lose ${dollars(p.main.maxLoss)}`}:c);
  if(dateConflict(t))checks.unshift({k:'Date',ok:false,txt:'Two sources disagree about the report date. Check it first.'});
  const bad=checks.find(c=>!c.ok);
  return {checks,ready:!bad&&!late&&!!p.main,why:late?'Too late to enter. Wait until after the report.':bad?.k==='Move'?p.why:bad?.txt||p.why};
}
// The last four moves after a report against the move the options price in now.
function movesSvg(p){
  if(!p.past?.length||!p.priced)return '';
  const top=Math.max(...p.past,p.priced)*1.15, W=300, L=66, X=v=>L+v/top*(W-L-34), H=p.past.length*20+22;
  return `<figure class="payoff"><svg viewBox="0 0 ${W} ${H}" role="img" aria-label="Last moves after a report: ${p.past.join('%, ')}%. Options price in ${p.priced}%.">
    ${p.past.map((v,i)=>`<text x="0" y="${i*20+27}" class="pay-txt">${i?i+1+' ago':'Last one'}</text>
      <rect x="${L}" y="${i*20+17}" width="${X(v)-L}" height="12" rx="2" class="${v>p.priced?'move-big':'move-small'}"/><text x="${X(v)+4}" y="${i*20+27}" class="pay-txt">${v}%</text>`).join('')}
    <line x1="${X(p.priced)}" x2="${X(p.priced)}" y1="12" y2="${H-4}" class="pay-spot"/><text x="${X(p.priced)}" y="9" text-anchor="middle" class="pay-txt">priced in ±${p.priced}%</text>
  </svg></figure>`;
}
function earnTradeCard(t){
  const p=earnPlanOf(t);
  if(!p)return '';
  const s=earnState(t,p), m=p.main, when={before:'before the open',after:'after the close'}[p.session]||'time unknown';
  return `<div class="earn-plan"><h3>Earnings trade <span class="pill ${s.ready?'good':'mid'}">${s.ready?'Ready · half size':'Wait'}</span></h3>
    <p>Reports ${niceDay(p.report)} ${when}. ${esc(s.why)}</p>${movesSvg(p)}
    ${m?`<div><b>${esc(m.name.replace('Earnings · ',''))}</b> · ${esc(legText(m))} · ${esc(m.exp)} · ${m.credit?'collect':'pay'} ${dollars(m.net*100)} · most it can lose ${dollars(m.maxLoss)}</div>
      ${payoffSvg(m.legs,m.net,m.credit,DATA[t].c.at(-1),'e')}
      <p><b>Enter by</b> the close on ${niceDay(p.enterBy)}. <b>Get out</b> on the morning of ${niceDay(p.exitOn)}, win or lose.</p>${orderTip(m)}
      ${s.ready?`<button class="primary" onclick="prefillEarn('${t}')">Review and log trade</button>`:''}`:''}
    <details class="study-fold"><summary>Why ${s.ready?'ready':'wait'}</summary><ol class="opt-checks">${s.checks.map(c=>`<li class="${c.ok?'good':'bad'}">${c.ok?'✓':'✗'} <b>${esc(c.k)}</b> · ${esc(c.txt)}</li>`).join('')}</ol></details>
    <small>Options lose value fast after a report. Limited loss and half size only. Four past moves are a small sample.</small></div>`;
}
function prefillEarn(t){
  const p=earnPlanOf(t), m=p?.main;
  if(!m||!earnState(t,p).ready)return;
  go('journal');
  setTimeout(()=>{
    if(cur!=='journal'||!$('.journal-form'))return;
    newTrade();
    $('.journal-form').dataset.event=JSON.stringify({report:p.report,exitOn:p.exitOn});
    const set=(k,v)=>{const el=$('#j_'+k);if(el)el.value=v??'';};
    set('t',t);set('k','multi');tradeFields();
    set('q',earnSize(t,p));set('e',m.net.toFixed(2));
    set('strategy',m.name.replace('Earnings · ',''));set('net',m.credit?'credit':'debit');
    fillLegs(joinLegs(m.legs));
    set('n','Earnings: '+p.why);set('catalyst','Earnings '+p.report);set('reviewDay',p.exitOn);
    set('exitPlan','Close on the morning of '+p.exitOn+', win or lose');
    document.querySelector('.journal-plan')?.setAttribute('open','');
  },30);
}
const joinLegs=legs=>legs.map(({side,type,strike,exp})=>({side,type,strike,exp}));
function earnList(){
  const rows=TICK.map(t=>({t,p:earnPlanOf(t)})).filter(r=>r.p).sort((a,b)=>a.p.report.localeCompare(b.p.report));
  if(!rows.length)return '';
  return `<div class="card"><h2>Earnings trades · next 8 days</h2>${rows.map(({t,p})=>{const s=earnState(t,p);
    return `<div class="put-row opt-row"><button class="link" onclick="go('${t}')">${esc(t)}</button><span><span class="pill ${s.ready?'good':'mid'}">${s.ready?'Ready · half size':'Wait'}</span> <b>${niceDay(p.report)}</b>${p.main?' · '+esc(p.main.name.replace('Earnings · ','')):''}<small>${esc(s.why)}</small></span></div>`;}).join('')}</div>`;
}

// ---------- price alerts (checked every 15 minutes while the market is open) ----------
function alertsBox(t){
  if(!window.__user)return '<p class="mute">Sign in to get a Telegram message when a price is reached.</p>';
  const all=store.get('priceAlerts',[])||[], sent=store.get('levelSent',{})||{}, px=stockQuote(t).price, d=setupView(t)?.direction||{};
  const mine=all.filter(a=>a.t===t);
  const quick=[['Support',d.support],['Resistance',d.resistance]].filter(([,v])=>v>0);
  return `${mine.map(a=>{const hit=sent['price|'+a.id];
      return `<div class="scan-row"><span>${a.dir==='above'?'▲':'▼'}</span><span>${a.dir==='above'?'Rises to':'Falls to'} ${dollars(a.p)}<small>${hit?'Sent '+esc(hit):'Waiting'}</small></span><button onclick="dropAlert('${esc(a.id)}')" aria-label="Remove alert at ${dollars(a.p)}">×</button></div>`;}).join('')}
    <div class="tools"><input class="field" id="alert_price" type="number" step="any" min="0.01" inputmode="decimal" placeholder="Price $" aria-label="Alert price for ${esc(t)}" style="width:110px">
      <button onclick="addAlert('${t}',document.getElementById('alert_price').value)">Add alert</button>
      ${quick.map(([k,v])=>`<button onclick="addAlert('${t}',${v})">${k} ${dollars(v)}</button>`).join('')}</div>
    <small class="mute">Now ${dollars(px)}. One Telegram message per alert. Prices can be 15 minutes late.</small>`;
}
function addAlert(t,value){
  const p=+value, px=stockQuote(t).price, all=store.get('priceAlerts',[])||[];
  if(!(p>0)||!(px>0)||p===px)return alert('Enter a price different from the price now.');
  if(all.length>=50)return alert('50 alerts is the most. Remove an old one first.');
  store.set('priceAlerts',[...all,{id:newId(),t,p,dir:p>px?'above':'below',on:TODAY}]);
  render();
}
function dropAlert(id){ store.set('priceAlerts',(store.get('priceAlerts',[])||[]).filter(a=>a.id!==id)); render(); }

// ---------- ideas outside the list ----------
function ideasCard(){
  const x=PULSE().ideas, rows=(x?.rows||[]).filter(r=>!TICK.includes(r.t));
  if(!rows.length)return '';
  return `<div class="card"><h2>Ideas outside your list</h2><p class="mute">Large US stocks that are moving or busy now. A place to look, not a signal.</p>
    ${rows.map(r=>`<div class="scan-row"><span class="${tone(r.pct)}">${r.pct>0?'▲':'▼'}</span><span><b>${esc(r.t)}</b> ${esc(r.name)}<small>${dollars(r.p)} · ${esc(r.why.join(' · '))}</small></span>
      ${window.__user&&window.__add?`<button onclick="addIdea(this,'${esc(r.t)}')">Add</button>`:'<span></span>'}</div>`).join('')}
    <small>Updated ${esc(newsTime(x.at))}. Adding a stock loads its charts and setups in a few minutes.</small></div>`;
}
async function addIdea(button,t){
  button.disabled=true;
  const problem=await window.__add(t);
  button.textContent=problem?'Try again':'Added';
  if(problem){button.disabled=false;alert(problem);}
}

// ---------- the whole account: which way does it lean, and what does a day cost? ----------
function positionValue(x,stock,later=0){
  if(x.kind==='shares')return x.qty*stock;
  const iv=stockIV(x.t).iv||40;
  return tradeLegs(x).reduce((v,q,i)=>{
    const left=days(TODAY,x.legs?.[i]?.exp||x.expiry)-later;
    return v+q.side*modelPremium(stock,q.strike,iv,left,q.type==='P');
  },0)*100*x.qty;
}
function accountTilt(){
  const open=(readJournal()||[]).filter(x=>openTrade(x)&&DATA[x.t]&&(x.kind==='shares'||(tradeLegs(x).length&&(x.legs||[x]).every(q=>validDay(q.exp||x.expiry)))));
  const out={n:open.length,down:0,up:0,day:0,weeks:{},skipped:(readJournal()||[]).filter(openTrade).length-open.length};
  for(const x of open){
    const px=stockQuote(x.t).price||DATA[x.t].c.at(-1), beta=DATA[x.t].beta||1, now=positionValue(x,px);
    out.down+=positionValue(x,px*(1-.05*beta))-now;
    out.up+=positionValue(x,px*(1+.05*beta))-now;
    if(x.kind!=='shares'){
      out.day+=positionValue(x,px,1)-now;
      const friday=addDays(x.expiry,5-(new Date(x.expiry+'T12:00Z').getUTCDay()||7));
      out.weeks[friday]=(out.weeks[friday]||0)+1;
    }
  }
  return out;
}
const wholeGain=v=>{const n=Math.round(v);return n?(n>0?'+$':'−$')+Math.abs(n).toLocaleString():'$0';};
function tiltPanel(){
  const a=accountTilt();
  if(!a.n)return '';
  const acc=optSettings().account, limit=acc*optSettings().maxOpen/100, worst=Math.min(a.down,a.up), pctOf=v=>acc?(Math.abs(v)/acc*100).toFixed(1)+'% of account':'';
  const lean=Math.abs(a.down-a.up)<.01*acc?'Balanced':a.up>a.down?'Leans up':'Leans down';
  const crowded=Object.entries(a.weeks).filter(([,n])=>n>=3);
  return `<section class="card tilt"><h2>Whole account · ${lean}</h2><div class="put-stats">
      <div><small>If SPY falls 5%</small><strong class="${tone(Math.round(a.down))}">${wholeGain(a.down)}</strong><small>${pctOf(a.down)}</small></div>
      <div><small>If SPY rises 5%</small><strong class="${tone(Math.round(a.up))}">${wholeGain(a.up)}</strong><small>${pctOf(a.up)}</small></div>
      <div><small>Each quiet day</small><strong class="${tone(Math.round(a.day))}">${wholeGain(a.day)}</strong><small>option time value</small></div></div>
    ${worst<-limit?`<p class="bad">One 5% market move could cost more than your open-risk limit of ${dollars(limit)}. Make the account smaller or more balanced.</p>`:''}
    ${crowded.map(([w,n])=>`<p class="risk-attention">${n} trades end the week of ${niceDay(w)}. Spread them out.</p>`).join('')}
    <small>Estimate from each stock's beta and 90-day IV.${a.skipped?` ${a.skipped} trade(s) left out: missing strike, expiry or price.`:''}</small></section>`;
}
