// Links only. The course and its examples stay on the course site.
const COURSE_CASES = {
  "Long call": ["tch-call", "tch-itm", "chp-call", "!lottery", "!weekly-call", "!gnx-ivhigh"],
  "LEAPS call": ["klm-leaps", "mkt-leaps"],
  "Cash-secured put": ["rtl-csp", "bev-csp", "frd-wheel", "mkt-csp", "snk-csp", "sft-csp", "med-csp", "!csp-junk"],
  "Covered call": ["bev-cc", "pwr-cc", "med-atm-cc", "hot-cc", "shp-earn-cc", "!cc-below", "wheel-cc"],
  "Bull call spread": ["tch-spread", "chp-bcs", "shp-bcs", "idx-rebound", "bnk-small", "frd-small", "earn-debit"],
  "Bear put spread": ["idx-hedge", "sho-bps", "trk-bps", "tec-bps", "idx-bear", "mal-slow", "trk-earn"],
  "Bull put spread": ["rtl-bps", "enr-bps", "pwr-bps", "chp-bps", "bnk-bps", "idx-bps", "tel-small", "!too-big", "!rtl-earn-mistake", "earn-after"],
  "Long put": ["sho-put", "trk-put", "!put-after-crash"],
  "Bear call spread": ["air-bcs", "new-bcs"],
  "Naked call": ["!naked-call"],
  "Iron condor": ["utl-ic", "stp-ic", "idx-ic", "idx-ic-wide", "!ic-tight", "earn-ic", "bnk-earn-ic"],
  "Iron butterfly": [],
  "Call butterfly": ["pin-fly", "min-fly", "stp-earn-fly"],
  "Calendar spread": ["cal-100", "idx-cal"],
  "Long straddle": ["drg-straddle", "coil-straddle", "!straddle-late"],
  "Long strangle": ["drg-strangle", "coil-strangle", "aux-strangle", "earn-strangle"],
  "Protective put": ["sft-pp", "tch-pp"],
  "Collar": ["chp-collar", "chp-big-collar"],
  "Diagonal spread": ["pmcc", "mkt-pmcc"],
};
function courseHelp(name,all=false){
  const cases=Object.hasOwn(COURSE_CASES,name)?COURSE_CASES[name]:[];
  const ch=['Long call','Long put','LEAPS call'].includes(name)?2:
    ['Covered call','Cash-secured put','Collar'].includes(name)?3:cases.length||name==='Iron butterfly'?4:7;
  const link=(route,label)=>`<a href="${COURSE}/${route}" target="_blank" rel="noopener noreferrer">${label} ↗</a>`;
  const matches=all?cases:[cases.find(c=>!c.startsWith('!')),cases.find(c=>c.startsWith('!'))].filter(Boolean);
  return `<span class="study-links">${matches.map((c,i)=>link('example/'+c.replace('!',''),(c.startsWith('!')?'Pitfall':'Example')+(all?' '+(i+1):''))).join('')}
    ${link('chapter/'+ch+'/sheet','Ch. '+ch+' sheet')}${!cases.length?link('bonus/3','Checklist'):''}</span>`;
}

function neutralHour(t,tm=null){
  const b=DATA[t].h1;
  if(!b?.c?.length)return '<p class="mute">Hourly candles unavailable for this close.</p>';
  const lo=Math.min(...b.l),hi=Math.max(...b.h);
  return `<details class="study-fold"><summary>1-hour chart · no entry signal</summary>${hourSvg(t,tm||{sup:[lo,lo],res:[hi,hi],asof:b.t.at(-1)},stockQuote(t).price)}</details>`;
}

const labViews={up:'Up',down:'Down',flat:'In a range',big:'Big move either way',protect:'I own shares',all:'Compare all'};
function strategyLab(t,x){
  const saved=store.get('goal:'+t,{}), price=DATA[t].c.at(-1);
  const view=saved.view||({Up:'up',Down:'down',Range:'flat'}[x?.bucket]||'all');
  const date=saved.date>=TODAY?saved.date:addDays(TODAY,30);
  const iv=stockIV(t).iv;
  return `<details class="study-fold lab" id="strategy-lab" ontoggle="if(this.open)updateLab('${t}')">
    <summary>Test my idea · price, date &amp; IV</summary>
    <p>${esc(t)} closed at ${dollars(price)}. Compare your target with the move implied by 90-day IV. Try a lower future IV to test a drop after news.</p>
    <div class="checker-fields" oninput="updateLab('${t}',true)">
      <label>My view<select id="lab_view" class="field">${Object.entries(labViews).map(([k,v])=>`<option value="${k}" ${k===view?'selected':''}>${v}</option>`).join('')}</select></label>
      <label>My target $<input class="field" id="lab_price" type="number" min="0.01" step="any" value="${esc(saved.price||price)}" inputmode="decimal"></label>
      <label>By date<input class="field" id="lab_date" type="date" min="${addDays(TODAY,1)}" value="${esc(date)}"></label>
      <label>Starting IV %<input class="field" id="lab_iv" type="number" min=".01" step="any" inputmode="decimal" value="${iv||''}"></label>
      <label>Future IV %<input class="field" id="lab_next" type="number" min=".01" step="any" inputmode="decimal" placeholder="Same as start"></label>
    </div>
    <div id="lab_output" aria-live="polite"></div>
    <p class="note">One set, before fees. Model assumes 4% interest, no dividends and no early exercise. Each leg uses the same scenario IV. Check actual strikes, premiums, share coverage and assignment risk with your broker.</p>
  </details>`;
}

// Signed value of each leg through the earliest expiry. Later legs retain time value.
function scenarioValue(legs,stock,elapsed,iv,netDebit,basis=null){
  if(!legs.length||elapsed<0||!(iv>0)||stock<0||legs.some(l=>l.days<elapsed))return null;
  return 100*((basis==null?0:stock-basis)-netDebit+
    legs.reduce((v,l)=>v+l.n*modelPremium(stock,l.strike,iv,l.days-elapsed,l.put),0));
}
function scenarioRows(legs,net,basis,spot,price,elapsed,iv,qty=1){
  const first=Math.min(...legs.map(l=>l.days));
  if(first<elapsed)return '<p class="bad">The first leg expires before your date. Choose an earlier review.</p>';
  return `<div class="sim-stats">${[['At target',price,iv],['Flat',spot,iv],['Down 10%',spot*.9,iv],['Up 10%',spot*1.1,iv],['IV −10 pts',price,Math.max(.1,iv-10)]].map(([label,s,v])=>{
    const pl=qty*scenarioValue(legs,s,elapsed,v,net,basis);
    return `<span><small>${label}</small><b class="${tone(pl)}">${gain(pl)}</b></span>`;
  }).join('')}</div>`;
}

// Rank structures by the thesis. Model strikes are scaled from the built-in teaching examples.
function shortList(view,rank,moveRatio,horizon){
  const rich=rank!=null&&rank>50, big=moveRatio>1;
  const names={
    up:[...(horizon>=180?['LEAPS call','Diagonal spread']:[]),...(rich?['Bull put spread','Cash-secured put']:[]),
      ...(big?['Long call','Bull call spread']:['Bull call spread','Long call']),'Bull put spread','Cash-secured put','Diagonal spread','LEAPS call'],
    down:[...(rich?['Bear call spread']:[]),...(big?['Long put','Bear put spread']:['Bear put spread','Long put']),'Bear call spread'],
    flat:[...(rich?['Iron condor','Iron butterfly']:[]),'Calendar spread','Call butterfly','Iron condor','Bull put spread','Bear call spread'],
    big:['Long straddle','Long strangle'],
    protect:rich?['Collar','Covered call','Protective put','Bear put spread']:['Protective put','Collar','Covered call','Bear put spread'],
    all:OPTION_LESSONS.filter(x=>x[1]!=='risk').map(x=>x[0])
  };
  return [...new Set(names[view]||names.all)];
}
function modelTrade(name,spot,elapsed,iv){
  const [,,,,template,basis]=OPTION_LESSONS.find(x=>x[0]===name);
  const near=Math.max(30,elapsed+7);
  const legs=template.map(([code,k,,d=30])=>{
    const strike=Math.round(spot*k)/100;
    const days=name==='LEAPS call'?Math.max(540,near):near+d-30;
    const put=code.endsWith('P');
    return {n:parseInt(code),put,strike,days,premium:modelPremium(spot,strike,iv,days,put)};
  });
  return {legs,basis:basis?spot:null};
}
function ideaResult(name,legs,basis,debit,spot,target,elapsed,future,source,room){
  const p=payoffs(legs,basis,future);
  const at=scenarioValue(legs,target,elapsed,future,debit,basis);
  const lesson=OPTION_LESSONS.find(x=>x[0]===name);
  const limit=p.mixed?'Review both dates':p.loss>0&&isFinite(p.loss)?dollars(p.loss):'Verify inputs';
  const cashPut=name==='Cash-secured put';
  const fit=!basis&&!cashPut&&!p.mixed&&p.loss>0&&isFinite(p.loss)?Math.floor((room+1e-8)/p.loss):null;
  return `<details class="sim-option"><summary><span><b>${esc(name)}</b><small>${esc(source)}</small></span>
    <b class="${at==null?'mute':tone(at)}">${at==null?'Too late':gain(at)}</b></summary>
    <div class="mute">${basis!=null?'Includes 100 shares at '+dollars(basis)+' · ':''}${legs.map(l=>`${l.n>0?'Buy':'Sell'} ${Math.abs(l.n)} × ${dollars(l.strike)} ${l.put?'put':'call'} · ${l.days}d · ${dollars(l.premium)}`).join('<br>')}</div>
    <p>${debit>=0?'Pay':'Receive'} ${dollars(100*Math.abs(debit))} · Expiry risk ${limit}${p.mixed?'':' · Break-even '+(p.roots.map(x=>dollars(+x)).join(' / ')||'—')}${fit==null?'':' · '+fit+' sets within risk limit'}</p>
    ${scenarioRows(legs,debit,basis,spot,target,elapsed,future)}
    <p>${esc(lesson?.[3]||'Review expiry and assignment risk.')}</p>${courseHelp(name)}</details>`;
}
function updateLab(t,save=false){
  const read=k=>$('#lab_'+k).value;
  const out=$('#lab_output'),view=read('view'),price=+read('price'),date=read('date'),iv=+read('iv'),future=read('next')===''?iv:+read('next');
  const elapsed=days(TODAY,date),spot=DATA[t].c.at(-1),x=setupView(t),rank=x?.ivRank;
  if(!(price>0&&iv>0&&iv<=500&&future>0&&future<=500&&elapsed>=1&&elapsed<=1095&&Number.isFinite(price))){
    out.textContent='Enter a positive target, a date within the next three years and IV between 0 and 500%.';return;
  }
  if(save)store.set('goal:'+t,{view,price,date});
  const move=expectedMove(spot,iv,elapsed), ratio=Math.abs(price-spot)/move,room=riskRoom(t).room;
  const choices=x?.choices||[], names=shortList(view,rank,ratio,elapsed);
  const actual=choices.map(c=>{
    const legs=c.legs.map(q=>({n:q.side,put:q.type==='P',strike:q.strike,days:days(TODAY,q.exp),premium:q.mid}));
    return ideaResult(c.name,legs,c.basis??null,c.net*(c.credit?-1:1),spot,price,elapsed,future,'Saved midpoint · '+[...new Set(c.legs.map(l=>l.exp))].join(' / '),room);
  }).join('');
  const studies=names.filter(name=>!choices.some(c=>c.name===name)).map(name=>{
    const matched=x?.studies?.find(y=>y.name===name && y.legs.every(q=>q.exp>TODAY));
    if(matched){
      const legs=matched.legs.map(q=>({...q,days:days(TODAY,q.exp)}));
      const debit=legs.reduce((v,q)=>v+q.n*q.premium,0);
      const basis=OPTION_LESSONS.find(y=>y[0]===name)[5]?spot:null;
      return ideaResult(name,legs,basis,debit,spot,price,elapsed,future,'Saved midpoints · '+[...new Set(legs.map(l=>l.exp))].join(' / '),room);
    }
    const {legs,basis}=modelTrade(name,spot,elapsed,iv);
    const debit=legs.reduce((n,l)=>n+l.n*l.premium,0);
    return ideaResult(name,legs,basis,debit,spot,price,elapsed,future,'Model only · '+Math.min(...legs.map(l=>l.days))+' days',room);
  });
  const warn=view==='up'&&price<=spot||view==='down'&&price>=spot?'The target disagrees with your direction.':
    view==='big'&&(ratio<=1||rank>50)?'Check whether the move covers both premiums, especially with expensive IV.':
    view==='flat'&&ratio>1?'This target is outside the estimated range.':'';
  out.innerHTML=`<div class="sim-summary"><small>${elapsed} days · ${iv}% IV · Estimated move</small>
    <b>±${dollars(move)} · ${dollars(Math.max(0,spot-move))} to ${dollars(spot+move)}</b>
    Your target needs ${pct(100*(price/spot-1))}, ${ratio>1?'outside':'inside'} this range. ${esc(warn)}
    <small>${rank==null?'IV rank unknown':rank>50?'Higher IV rank · compare premium received with downside.':rank<25?'Lower IV rank · check paid premium against your target.':'Mid-range IV rank · compare both sides.'} Estimates can be exceeded.</small></div>
    ${actual?'<h3>Saved contracts · P/L by your date</h3>'+actual:''}
    <h3>Compare ideas · estimated P/L by your date</h3>
    <p class="mute">Ordered by your view, time and IV. Modeled examples use illustrative prices. Only the nightly checks can mark a setup ready.</p>
    ${studies.slice(0,3).join('')}${studies.length>3?`<details class="study-fold"><summary>${studies.length-3} more comparisons</summary>${studies.slice(3).join('')}</details>`:''}`;
}

// A spread at one edge of a range has one wrong level; the other range trades have two.
function rangePlanOk(name,x,price){
  const lo=+x.wrongLo||0,hi=+x.wrongHi||Infinity,goal=+x.goal;
  if(name==='Bull put spread')return lo>0&&lo<price&&goal>=lo;
  if(name==='Bear call spread')return hi>price&&isFinite(hi)&&goal<=hi;
  return lo>0&&lo<price&&hi>price&&isFinite(hi)&&goal>=lo&&goal<=hi;
}
// Validate the editable fill again. A saved preview is never permission to trade.
function setupProblem(t,x){
  const s=setupView(t), m=s?.main, r=riskRoom(t);
  if(!m||s.verdict!=='Setup ready'||!(m.size>0))return 'The setup no longer passes. Return to the stock to review it.';
  const ls=x.kind==='multi'?x.legs:[{side:creditTrade(x)?-1:1,type:['call','cc'].includes(x.kind)?'C':'P',strike:+x.strike,exp:x.expiry}];
  const one=m.legs.length===1;
  if(x.t!==t||x.d!==marketClock().date||x.kind!==setupKind(m)||
     (!one&&x.strategy!==m.name)||creditTrade(x)!==m.credit||ls.length!==m.legs.length||
     ls.some((q,i)=>['type','exp','strike','side'].some(k=>q[k]!==m.legs[i][k])))
    return 'Use today and the same contracts as the setup. Record a different fill separately in Journal.';
  const amount=overlayLoss(m,x);
  if(m.name==='Diagonal spread'&&x.entry>=m.legs[0].strike-m.legs[1].strike)return 'Review the actual diagonal debit against the strikes.';
  if(ownLimit(m.name)&&!(amount>0&&x.qty<=m.size))return 'That is more than your set-aside cash or shares cover.';
  if(!ownLimit(m.name)&&!(amount>0&&amount<=r.room+1e-7&&x.qty<=m.size))return 'That quantity or fill exceeds your available risk of '+dollars(r.room)+'.';
  if(!(x.goal>0&&validDay(x.by)&&x.by>=x.d&&x.by<=m.exp))return 'Add a stock target and a date from today through expiration.';
  if(!x.invalid||!x.exitPlan||!validDay(x.reviewDay)||x.reviewDay<x.d||x.reviewDay>m.exp||x.by>x.reviewDay)
    return 'Write the level that cancels your idea and your exit plan. Set a review date on or after the target date and by expiry.';
  if(!(x.target>0&&x.stop>0&&(m.credit?+x.target<x.entry&&+x.stop>x.entry:+x.target>x.entry&&+x.stop<x.entry)))
    return 'Check your profit and loss prices against the actual fill.';
  const price=DATA[t].c.at(-1);
  if(sharePlans.includes(m.name))return '';
  if(movePlans.includes(m.name)){
    const bounds=ls.map(q=>Math.abs((q.type==='C'?q.strike+x.entry:q.strike-x.entry)-price));
    if(Math.abs(x.goal-price)<=Math.max(...bounds))return 'Check the move against both break-evens at the actual fill.';
    return '';
  }
  if(s.bucket==='Up'&&!(+x.wrongLo>0&&+x.wrongLo<price&&+x.goal>price)||
     s.bucket==='Down'&&!(+x.wrongHi>price&&+x.goal<price)||
     s.bucket==='Range'&&!rangePlanOk(m.name,x,price))
    return 'Check that the target and invalidation levels agree with the setup direction.';
  return '';
}

function manageTrade(t,x,i){
  const ls=x.kind==='multi'?x.legs:[{type:['call','cc'].includes(x.kind)?'C':'P',side:creditTrade(x)?-1:1,exp:x.expiry,strike:+x.strike}];
  if(!ls?.length||x.kind==='shares'||ls.some(q=>!(q.strike>0)||!validDay(q.exp)))return '';
  const first=ls.map(q=>q.exp).sort()[0], mixed=ls.some(q=>q.exp!==first), short=ls.filter(q=>+q.side<0);
  const day=x.by>=TODAY&&x.by<=first?x.by:TODAY;
  const iv=stockIV(t).iv;
  return `<details class="study-fold manage" data-row="${i}" ontoggle="if(this.open)runManagement(this)">
    <summary>What if I hold, adjust or close?</summary>
    ${x.manageGuide?`<p>${esc(x.manageGuide)}</p>`:''}
    <p>First expiry ${esc(first)} · ${esc(x.exitPlan||'Review your target, loss limit and time stop.')}</p>
    ${first<TODAY?'<p class="bad">Verify settlement and assignments before updating your journal.</p>':`
    <div class="checker-fields" oninput="runManagement(this.closest('details'))">
      <label>Stock $<input class="field" name="spot" type="number" step="any" value="${esc(x.goal||DATA[t].c.at(-1))}"></label>
      <label>Review date<input class="field" name="day" type="date" value="${day}" min="${TODAY}" max="${first}"></label>
      <label>IV % then<input class="field" name="vol" type="number" step="any" value="${iv||''}"></label>
    </div><div class="manage-result" aria-live="polite"></div>`}
    <p class="mute">Model for ${esc(x.qty)} set(s) from entry. Options only. ${sharePlans.includes(x.strategy)?'Review the shares separately.':''} Uses one IV for all legs, 4% interest, no dividends, fees or early exercise.</p>
    ${mixed?'<p>Review the short expiry first. The later option still has time value. Check its price separately before deciding whether to keep it.</p>':''}
    ${short.length?`<p>Check assignment on ${short.map(q=>dollars(+q.strike)+(q.type==='C'?' call':' put')).join(' and ')}. Check ex-dividend dates and buying power. If assigned, verify shares and remaining legs with your broker.</p>`:''}
    <p>Hold only while your idea and limits still fit. To close, verify the net quote for the entire position and confirm each fill. Before rolling, review the replacement as a new trade.</p>
    <button type="button" class="link" onclick="closeTrade(${i})">Record close or roll</button>
    <span class="study-links"><a target="_blank" rel="noopener noreferrer" href="${COURSE}/chapter/9/sheet">Management sheet ↗</a></span>
    </details>`;
}
function runManagement(el){
  const x=trades()[+el.dataset.row], out=el.querySelector('.manage-result');
  if(!x||!out)return;
  const read=k=>el.querySelector('[name="'+k+'"]').value;
  const target=+read('spot'),iv=+read('vol'),elapsed=days(TODAY,read('day'));
  if(!(target>0&&iv>0&&iv<=500&&elapsed>=0)){out.textContent='Check price, date and IV.';return;}
  const legs=tradeLegs(x).map((q,i)=>({n:q.side,put:q.type==='P',strike:q.strike,days:days(TODAY,x.legs?.[i]?.exp||x.expiry)}));
  const net=creditTrade(x)?-x.entry:+x.entry;
  out.innerHTML=scenarioRows(legs,net,null,DATA[x.t].c.at(-1),target,elapsed,iv,+x.qty);
}
