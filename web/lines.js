// Average lines: the 8 and 21-day pair, and the 200-week line. Information only: both are made from past closes.
let lineTab = 'short', lineShow = 'All', lineSort = 'new';
const NEAR_CHOICES = [3, 5, 10];
const nearLimit = () => NEAR_CHOICES.includes(store.get('nearLine', 5)) ? store.get('nearLine', 5) : 5;   // match daily.near_setting
const dayYear = d => new Date(d + 'T12:00Z').toLocaleDateString('en-US', {month:'short', day:'numeric', year:'numeric', timeZone:'UTC'});
const lineDay = d => d.slice(0, 4) === TODAY.slice(0, 4) ? shortDay(d) : dayYear(d);
// Every bar where line a goes to the other side of line b. Equal values keep the old side. Match rules.over in the job.
function crossings(a, b){
  const out = [];
  let was = null;
  a.forEach((x, i) => {
    if (x == null || b[i] == null || x === b[i]) return;
    const up = x > b[i];
    if (was !== null && up !== was) out.push({i, up});
    was = up;
  });
  return {list:out, up:was};
}
function shortLine(S){
  const {list, up} = crossings(S.e8, S.e21), last = list.at(-1);
  return {up, list, last:last && {...last, d:S.d[last.i], p:S.c[last.i], since:(S.c.at(-1) / S.c[last.i] - 1) * 100}};
}
// The 200-week line from weekly candles: [day, open, high, low, close, volume, line].
function longLine(S){
  if (!S.weeks) return null;
  const R = S.weeks.rows, now = R.at(-1), col = k => R.map(r => r[k]);
  if (now[6] == null) return {young:true, weeks:S.weeks.n};
  const c = col(4), line = col(6), {list, up} = crossings(c, line), last = list.at(-1);
  const dist = (now[4] / now[6] - 1) * 100, then = R.at(-5), before = then?.[6] == null ? null : (then[4] / then[6] - 1) * 100;
  let touch = R.length - 1;
  while (touch >= 0 && !(line[touch] != null && R[touch][3] <= line[touch] && R[touch][2] >= line[touch])) touch--;
  const near = Math.abs(dist) <= nearLimit();
  return {R, line, list, up, dist, near, closer:!near && Math.abs(dist) <= 15 && before != null && Math.abs(dist) < Math.abs(before), now:now[6],
    from:R.find(r => r[6] != null)[0], touch:touch < 0 ? null : {i:touch, d:R[touch][0]}, last:last && {...last, d:R[last.i][0], p:R[last.i][4]}};
}

// ---------- small candle picture ----------
// rows: [open, high, low, close]. curves: [values, color]. marks: {i, y, up, dot}. bands: [low, high, color].
function miniCandles(rows, curves, marks, label, bands = []){
  const W = 300, H = 112, n = rows.length, xw = W / n, X = i => (i + .5) * xw;
  const all = [...rows.flatMap(r => [r[1], r[2]]), ...curves.flatMap(([v]) => v.filter(x => x != null)), ...bands.flatMap(b => [b[0], b[1]])];
  const lo = Math.min(...all), hi = Math.max(...all), Y = p => 12 + (hi - p) / (hi - lo || 1) * (H - 24), bw = Math.max(1, xw * .62);
  const bars = rows.map(([o, h, l, c], i) => { const col = c >= o ? 'var(--up)' : 'var(--dn)';
    return `<path d="M${X(i).toFixed(1)},${Y(h).toFixed(1)}V${Y(l).toFixed(1)}" stroke="${col}"/><rect x="${(X(i) - bw / 2).toFixed(1)}" y="${Y(Math.max(o, c)).toFixed(1)}" width="${bw.toFixed(1)}" height="${Math.max(1, Math.abs(Y(o) - Y(c))).toFixed(1)}" fill="${col}"/>`; }).join('');
  const paths = curves.map(([v, col]) => `<path d="${v.map((x, i) => x == null ? '' : `${i && v[i-1] != null ? 'L' : 'M'}${X(i).toFixed(1)},${Y(x).toFixed(1)}`).join('')}" fill="none" stroke="${col}" stroke-width="2.4" stroke-linejoin="round"/>`).join('');
  return `<svg class="mini-candles" viewBox="0 0 ${W} ${H}" role="img" aria-label="${esc(label)}">${bands.map(([a, b, c]) => `<rect class="line-band" x="0" width="${W}" y="${Y(b).toFixed(1)}" height="${Math.max(3, Y(a) - Y(b)).toFixed(1)}" fill="var(--${c})" opacity=".28"/>`).join('')}<g opacity=".5">${bars}</g>${paths}${marks.map(m => markShape(m, X(m.i), Y(m.y))).join('')}</svg>`;
}
// A cross up is a green ring, a cross down a red arrow, a touch a blue dot.
function markShape(m, x, y){
  if (m.dot) return `<circle class="line-dot" cx="${x}" cy="${y}" r="4.5" fill="var(--blue)" stroke="var(--card)" stroke-width="1.5"/>`;
  if (m.up || m.ring) return `<circle class="line-ring" cx="${x}" cy="${y}" r="5" fill="none" stroke="${m.up ? 'var(--up)' : 'var(--dn)'}" stroke-width="2.2"/>`;
  return `<path class="line-arrow" d="M${x - 6},${y - 17}h12l-6,10z" fill="var(--dn)" stroke="var(--card)" stroke-width="1"/>`;
}

// ---------- the page ----------
function shortCard(t){
  const S = DATA[t], x = shortLine(S), N = lastIdx(S), day = (S.c[N] / S.c[N-1] - 1) * 100, back = x.last ? N - x.last.i : 0;
  const show = back <= 130 ? Math.max(24, back + 7) : 66, i0 = Math.max(0, N + 1 - show), cut = v => v.slice(i0);
  const word = x.up == null ? 'No line yet' : x.up ? '▲ Above' : '▼ Below';
  return `<button class="card line-card ${x.up ? 'over' : 'under'}" onclick="openLine('${t}','short')">
    <span class="lc-top"><b>${esc(t)}${starred(t) ? ' <i class="starred">★</i>' : ''}</b><b class="${x.up ? 'good' : 'bad'}">${word}</b></span>
    <span class="lc-name">${esc(S.name)}</span>
    <span class="lc-top"><span>$${f2(S.c[N])}</span><span class="${tone(day)}">${arrow(day)}</span></span>
    ${miniCandles(cut(S.d).map((_, k) => [S.o[i0+k], S.h[i0+k], S.l[i0+k], S.c[i0+k]]), [[cut(S.e8), 'var(--up)'], [cut(S.e21), 'var(--dn)']],
      x.last && x.last.i >= i0 ? [{i:x.last.i - i0, y:x.last.up ? S.e21[x.last.i] : S.h[x.last.i], up:x.last.up}] : [], `${t}: last ${show} days with the 8 and 21-day lines`)}
    <span class="lc-say">${!x.last ? 'No cross in the last 3 years.' : !back ? `<b>New.</b> Went ${x.last.up ? 'above' : 'below'} at the last close, $${f2(x.last.p)}.` : `Went ${x.last.up ? 'above' : 'below'} on ${lineDay(x.last.d)} at $${f2(x.last.p)}. <b class="${tone(x.last.since)}">${pct(x.last.since)}</b> since.`}</span></button>`;
}
function longCard(t){
  const S = DATA[t], x = longLine(S), top = right => `<span class="lc-top"><b>${esc(t)}${starred(t) ? ' <i class="starred">★</i>' : ''}</b>${right}</span><span class="lc-name">${esc(S.name)}</span>`;
  if (x.young) return `<button class="card line-card" onclick="go('${t}')">${top('')}<span class="lc-say">Too new. It has ${x.weeks} weeks of prices and this line needs 200.</span></button>`;
  const show = 52, i0 = Math.max(0, x.R.length - show), rows = x.R.slice(i0), marks = [];
  if (x.last && x.last.i >= i0) marks.push({i:x.last.i - i0, y:x.line[x.last.i], up:x.last.up, ring:true});
  if (x.touch && x.touch.i >= i0) marks.push({i:x.touch.i - i0, y:x.line[x.touch.i], dot:true});
  return `<button class="card line-card ${x.up ? 'over' : 'under'}" onclick="openLine('${t}','long')">
    ${top(x.near ? '<b class="tag">Near</b>' : x.closer ? '<b class="tag soft">Getting closer</b>' : '')}
    <span class="lc-big ${x.up ? 'good' : 'bad'}">${Math.abs(x.dist).toFixed(1)}% ${x.up ? 'above' : 'below'}</span>
    <span class="lc-top"><span>Price $${f2(x.R.at(-1)[4])}</span><span>Line $${f2(x.now)}</span></span>
    ${miniCandles(rows.map(r => r.slice(1, 5)), [[rows.map(r => r[6]), 'var(--gold)']], marks, `${t}: last year in weekly candles with the 200-week line`)}
    <span class="lc-say">${x.touch ? `Last touch in the week of ${lineDay(x.touch.d)}.` : `No touch since ${dayYear(x.from)}.`}<br>${x.last ? `Went ${x.last.up ? 'above' : 'below'} in the week of ${lineDay(x.last.d)}, at $${f2(x.last.p)}.` : `No cross since ${dayYear(x.from)}.`}</span></button>`;
}
const SORTS = {new:'Newest cross', up:'Biggest rise, last close', down:'Biggest drop, last close', name:'A to Z'};
function linesPage(){
  const short = lineTab === 'short', ready = TICK.some(t => DATA[t].weeks), have = short ? TICK : TICK.filter(t => DATA[t].weeks);
  const info = Object.fromEntries(have.map(t => [t, short ? shortLine(DATA[t]) : longLine(DATA[t])])), day = t => stockDay(DATA[t]);
  const groups = {All:() => true, ...(short ? {} : {'Near or closer':t => info[t].near || info[t].closer}), Above:t => info[t].up === true, Below:t => info[t].up === false, '★':starred};
  const pick = groups[lineShow] ? lineShow : 'All', gap = t => info[t].young ? Infinity : Math.abs(info[t].dist);
  const order = !short ? (a, b) => gap(a) - gap(b) || 0 : {new:(a, b) => (info[b].last?.i ?? -1) - DATA[b].c.length - (info[a].last?.i ?? -1) + DATA[a].c.length, up:(a, b) => day(b) - day(a), down:(a, b) => day(a) - day(b), name:(a, b) => a.localeCompare(b)}[lineSort];
  const rows = have.filter(groups[pick]).sort(order);
  return `<div class="col full lines-page"><h1>Average lines</h1>
    <div class="sc-chips" role="group" aria-label="Which line">${[['short', '8 and 21 day'], ['long', '200 week']].map(([k, n]) => `<button class="${lineTab === k ? 'on' : ''}" aria-pressed="${lineTab === k}" onclick="lineTab='${k}';lineShow='All';render()">${n}</button>`).join('')}</div>
    ${short ? `<p>The 8-day line follows the price fast. The 21-day line is slower. <b>8 above 21</b> means the last days were stronger than the last weeks. <b>8 below 21</b> means they were weaker.</p>
      <p class="practice"><b>Not a buy or sell signal.</b> A cross comes late, and the price can turn back or go sideways. Look at support, resistance, volume and RSI too. Daily chart only.</p>`
    : `<p><b>Only use this for companies you want to own for many years.</b> The line is the average price of about 4 years. A weak company can fall through it and never come back.</p>
      <p class="practice"><b>Not a buy signal.</b> The price can fall straight through the line.</p>
      <div class="near-pick"><span>Near means within</span><span class="sc-chips" role="group" aria-label="Near means within">${NEAR_CHOICES.map(k => `<button class="${nearLimit() === k ? 'on' : ''}" aria-pressed="${nearLimit() === k}" onclick="store.set('nearLine',${k},true);render()">${k}%</button>`).join('')}</span></div>`}
    ${!short && !ready ? '<div class="card"><p>Comes with the next evening update, after 4:35 PM ET.</p></div>' : `
    <div class="line-tools"><div class="sc-chips" role="group" aria-label="Show">${Object.entries(groups).map(([k, f]) => `<button class="${pick === k ? 'on' : ''}" aria-pressed="${pick === k}" ${k === '★' ? 'aria-label="My stars"' : ''} onclick="lineShow='${k}';render()">${k} ${have.filter(f).length}</button>`).join('')}</div>
      ${short ? `<label class="line-sort">Sort <select class="field" id="line-sort" onchange="lineSort=this.value;render()">${Object.entries(SORTS).map(([k, n]) => `<option value="${k}" ${lineSort === k ? 'selected' : ''}>${n}</option>`).join('')}</select></label>` : '<span class="mute small">Closest first</span>'}</div>
    <div class="line-grid ${short ? 'two-up' : 'one-up'}">${rows.map(short ? shortCard : longCard).join('') || `<p class="mute">${pick === '★' ? 'No stars yet. Open a stock and tap ☆ next to its name.' : 'No stock here today.'}</p>`}</div>
    <p class="mute small">${short ? 'A green ring means it went above. A red arrow means it went below.' : 'The blue dot is the last touch. The ring is the last cross, green for above and red for below.'} Tap a card for the big chart.</p>`}
    <p class="mute small">Yahoo prices, close of ${lineDay(barDate('SPY'))}. Not live. ${window.__user ? 'The evening Telegram message tells you about a new cross' + (short ? '.' : ' or a stock that comes near.') : ''} For learning only, not advice.</p>
    <p><button class="link" onclick="go('learn:${short ? '8-and-21-ema' : 'the-200-day-line'}')">Learn about ${short ? 'the 8 and 21-day lines' : 'long average lines'} →</button> <button class="link" onclick="go('add')">Change my list →</button></p></div>`;
}
const stockDay = S => (S.c.at(-1) / S.c.at(-2) - 1) * 100;
function openLine(t, kind){
  tf = kind === 'long' ? 'W' : 'D';
  layers.w200 = kind === 'long';
  layers.e821 = kind === 'short';
  go(t);
  setRange(kind === 'long' ? (innerWidth < 720 ? 750 : 1300) : 125);
  // On a phone the chart comes after the answer and the reasons: go straight to it.
  if (innerWidth < 1000) scrollTo(0, $('.chart-card').getBoundingClientRect().top + scrollY - $('header').offsetHeight - 8);
}

// ---------- on the stock chart ----------
const shortOn = () => layers.e821 && tf === 'D', longOn = S => layers.w200 && tf === 'W' && !!S.weeks && S.weeks.rows.at(-1)[6] != null;
function lineMarks(S, X, Y, i0, N, H, right){
  let g = '';
  const seen = i => i >= i0 && i < N;
  if (shortOn()){
    const {list, last} = shortLine(S);
    if (last && seen(last.i)){ const x = X(last.i), left = x > right * .7;
      g += `<line class="line-latest" x1="${x}" x2="${x}" y1="0" y2="${H - 18}" stroke="${last.up ? 'var(--up)' : 'var(--dn)'}" stroke-width="1.4" stroke-dasharray="5 4"/>
        <text class="halo" x="${x + (left ? -6 : 6)}" y="${H - 26}" text-anchor="${left ? 'end' : 'start'}" style="fill:${last.up ? 'var(--up)' : 'var(--dn)'};font-weight:650">${last.up ? 'Above' : 'Below'} ${lineDay(last.d)} · $${f2(last.p)}</text>`; }
    g += list.filter(q => seen(q.i)).map(q => markShape(q, X(q.i), Y(q.up ? S.e21[q.i] : S.h[q.i]))).join('');
  }
  if (longOn(S)){
    const x = longLine(S);
    g += x.list.filter(q => seen(q.i)).map(q => markShape({...q, ring:true}, X(q.i), Y(x.line[q.i]))).join('');
    if (x.touch && seen(x.touch.i)) g += markShape({dot:true}, X(x.touch.i), Y(x.line[x.touch.i]));
  }
  return g;
}
function lineNote(S, i0){
  const old = q => q && q.i < i0 ? ' That is before this chart starts.' : '';
  if (shortOn()){ const x = shortLine(S), N = lastIdx(S);
    return x.up == null ? '' : `<b class="${x.up ? 'good' : 'bad'}">The 8-day line is ${x.up ? 'above' : 'below'} the 21-day line.</b> $${f2(S.e8[N])} and $${f2(S.e21[N])}. ${x.last ? `It went ${x.last.up ? 'above' : 'below'} on ${lineDay(x.last.d)} at $${f2(x.last.p)}${x.last.i === N ? ' (new)' : `, ${pct(x.last.since)} since`}.${old(x.last)}` : ''} <span class="mute">Daily chart only. Not a signal.</span>`; }
  if (longOn(S)){ const x = longLine(S);
    return `<b class="${x.up ? 'good' : 'bad'}">${Math.abs(x.dist).toFixed(1)}% ${x.up ? 'above' : 'below'} the 200-week line</b> ($${f2(x.now)}). ${x.touch ? `Last touch in the week of ${lineDay(x.touch.d)}.` : ''} ${x.last ? `It went ${x.last.up ? 'above' : 'below'} in the week of ${lineDay(x.last.d)}.${old(x.last)}` : ''} <span class="mute">For companies you want for years. Not a signal.</span>`; }
  return layers.w200 && tf === 'W' && S.weeks ? `Too new for a 200-week line. It has ${S.weeks.n} weeks of prices.` : '';
}

// ---------- Today: what changed at the last close ----------
function changedCard(){
  if (priceDateWarning('SPY')) return '';
  const rows = [];
  for (const t of TICK.filter(t => barDate(t) === barDate('SPY'))){ const S = DATA[t], x = shortLine(S), say = [];
    if (isNewStage(S)) say.push(`${STATUS[stageOf(S)]}, was ${STATUS[S.wasStage].toLowerCase()}`);
    if (x.last?.i === lastIdx(S)) say.push(`8-day line went ${x.last.up ? 'above' : 'below'} the 21-day line`);
    const w = longLine(S), W = w?.R;
    if (w?.last && w.last.i === W.length - 1) say.push(`Went ${w.last.up ? 'above' : 'below'} its 200-week line this week`);
    if (say.length) rows.push([t, say, isNewStage(S) ? 0 : 1]);
  }
  rows.sort((a, b) => a[2] - b[2]);
  return rows.length ? `<h2>What changed at the last close</h2><div class="list">${rows.slice(0, 5).map(([t, say]) => `<button class="row-link" onclick="go('${t}')"><span><b>${esc(t)}</b><small>${say.join(' · ')}</small></span><span class="when">→</span></button>`).join('')}
    ${rows.length > 5 ? `<p class="mute small">Also: ${rows.slice(5).map(([t]) => `<button class="link" onclick="go('${t}')">${esc(t)}</button>`).join(' ')}</p>` : ''}</div>` : '';
}
// The next report: what a call plus a put costs, saved each evening in the last 10 days, and the last real moves.
function reportMove(t, day){
  const E = DATA[t].earn, now = DATA[t].earnNow?.d === day ? DATA[t].earnNow : null, past = (E?.rows || []).slice(0, 4).map(r => r.day).filter(v => v != null);
  const priced = now?.none ? 'No weekly options' : now ? `Options expect ±$${f2(now.usd)} (±${now.pct}%)` : days(TODAY, day) <= 10 ? 'Options move not saved yet' : '';
  return [priced, past.length ? `Last ${past.length} moves ${past.map(pct).join(', ')}` : ''].filter(Boolean).join(' · ');
}
