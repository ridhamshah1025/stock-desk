// What it all means: every number of one stock, with a picture and plain words. Pick a stock and all of it changes.
// The numbers come from STOCK_COLS in stocks.js, so this page and the Stocks list always say the same. Loaded after stocks.js.
const EX_PAGE = 'explain';
const exStock = key => { const t = key.split(':')[1]; return DATA[t] ? t : store.get('exStock', '') in DATA ? store.get('exStock', '') : TICK.find(q => DATA[q].co) || TICK[0]; };
const isExplain = key => key === EX_PAGE || (key.startsWith(EX_PAGE + ':') && !!DATA[key.split(':')[1]]);

// ---------- small pictures ----------
const share = (v, lo, hi) => Math.min(100, Math.max(0, (v - lo) / (hi - lo || 1) * 100));
// A bar from lo to hi with colored parts and one dot. zones: [where it ends, color, words].
function exGauge({lo, hi, at, tag, zones, ends = [], tick}, say){
  if (at == null) return '';
  let from = lo;
  const parts = zones.map(([end, c, name]) => { const w = (end - from) / (hi - lo) * 100; from = end; return {w, c, name}; }), x = share(at, lo, hi);
  return `<div class="ex-gauge" role="img" aria-label="${esc(say)}"><b class="ex-tag" style="left:${Math.min(85, Math.max(15, x))}%">${tag}</b>
    <div class="ex-bar">${parts.map(p => `<i class="${p.c}" style="width:${p.w}%"></i>`).join('')}${tick ? `<s style="left:${share(tick, lo, hi)}%"></s>` : ''}<u style="left:${x}%"></u></div>
    <div class="ex-names">${ends.length ? ends.map(e => `<span>${e}</span>`).join('') : parts.map(p => `<span style="width:${p.w}%">${p.name}</span>`).join('')}</div></div>`;
}
// Bars to compare: [name, value, words, color].
function exBars(rows){
  const top = Math.max(...rows.map(r => Math.abs(r[1])), 1e-9);
  return `<div class="ex-bars">${rows.map(([n, v, word, c]) => `<div class="cal-bar"><span>${n}</span><i><u style="width:${Math.max(2, Math.abs(v) / top * 100).toFixed(1)}%;background:var(--${c})"></u></i><b>${word}</b></div>`).join('')}</div>`;
}
// Yes and no rows: [passed, name, small words]. passed: true, false, 'mid' or null when we do not know.
const exTicks = rows => `<ul class="ex-ticks">${rows.map(([ok, n, s]) => `<li><span class="${ok == null ? 'mute' : ok === 'mid' ? 'pending' : ok ? 'good' : 'bad'}">${ok == null ? '?' : ok === 'mid' ? '●' : ok ? '✓' : '✕'}</span><span>${n}${s ? `<small>${s}</small>` : ''}</span></li>`).join('')}</ul>`;
const exWords = rows => `<dl class="ex-words">${rows.map(([n, s]) => `<div><dt>${n}</dt><dd>${s}</dd></div>`).join('')}</dl>`;
// Boxes with one of them on: [key, name, words].
const exPick = (rows, on, cls = '') => `<div class="ex-pick ${cls}">${rows.map(([k, n, s, c]) => `<div class="${k === on ? 'on ' + (c || '') : ''}"><b>${n}</b>${s ? `<small>${s}</small>` : ''}</div>`).join('')}</div>`;
function exCandles(S, n, curves, say, bands){
  const from = Math.max(0, S.c.length - n), cut = v => v.slice(from);
  return miniCandles(cut(S.c).map((_, i) => [S.o[from+i], S.h[from+i], S.l[from+i], S.c[from+i]]), curves.map(([k, c]) => [cut(S[k]), c]), [], say, bands);
}

// ---------- the words for one stock ----------
const CHECK_SAY = {'Direction':'We can see if it goes up, down or sideways', 'Reason':'At least 3 good signs, and more good than bad', 'Options price':'We know if its options are cheap or expensive', 'Strategy':'There is an option trade for this view',
  'Contract':'It found a price and an end date', 'Earnings':'No report before the trade ends', 'Easy to trade':'Many people trade these options', 'Market and sector':'The market and its group are not both against it', 'Size and exits':'The most you can lose fits your limit'};
const TEST_SAY = {'Sales growth of 10% or more':'Sales grow 10% or more', 'Operating margin of 15% or more':'Keeps $15 or more of each $100 sold', 'Positive free cash flow':'Cash is left after all bills', 'Operating cash covers profit':'The profit is real cash', 'At most one failed Leo check':'At most 1 problem in the deeper checks'};
const TREND_SAY = {Up:'Both go up. This is the best case for a trade up.', Dip:'The weeks go up, but the last days are not strong. Wait until the days turn up again.', Bounce:'The weeks go down, but the last days are better. It can be only a short rise.', Down:'Both go down. Do not buy only because it looks cheap.'};
const STAGE_SAY = {none:'We found no falling line on this chart, so there is nothing to break.', old_break:'It broke its falling line a long time ago. That is old news.', below:'The price is still under its falling line. Nothing to do yet.', failed:'It went over the line and then fell back under it. That is a warning.',
  setting_up:'It is close to its falling line. Watch for a close above it.', breakout:'It closed above the line. Wait for one more strong close.', confirmed:'It closed above the line, and then above the high of that day. The breakout is real, but it can still fail.'};
const over = (g, line) => g.pct ? `The price is ${Math.abs(g.pct).toFixed(1)}% ${g.pct < 0 ? 'under' : 'above'} ${line}` : `The price is right at ${line}`;
function floorSay(t, r){
  const one = (k, name, lost) => { const g = gapOf(t, k); return !g ? `We found no ${name} close to the price.` : g.inside ? `The price is inside its ${name} now.` : !g.pct ? `The price is right at its ${name}.` : `${over(g, 'its ' + name)}${(k === 'sup') === (g.pct > 0) ? '' : lost}.`; };
  return `${one('sup', 'support', ', so that floor did not hold')} ${one('res', 'resistance', ', so that ceiling did not hold')}${DATA[t].supBreak ? ` <b class="bad">Its support broke.</b> ${esc(lostText(DATA[t]))}.` : ''}`;
}
function rsiSay(S){
  const v = S.rsi.at(-1), s = rsiSignals(S).find(q => lastIdx(S) - q.b - 5 <= 20);
  return `${v > 70 ? 'It ran up a lot. It can rest or fall back.' : v < 30 ? 'It fell a lot. It can bounce, but a weak stock can stay low.' : 'It is in the middle, so nothing special.'}${s ? ` <b>${s.bull ? 'Bullish' : 'Bearish'} divergence.</b> ${s.bull ? 'The price made a lower low, but RSI did not. The fall may lose power.' : 'The price made a higher high, but RSI did not. The rise may lose power.'}` : ''}`;
}
function earnSay(t){
  const d = DATA[t].co?.next, n = d ? days(TODAY, d) : -1;
  return dateConflict(t) ? 'Two sources give two different days. Check the date yourself.' : n < 0 ? 'We do not have the next date yet.' : n <= 14 ? 'That is soon. The price can jump up or down on that day, so be careful.' : 'That is not soon. An option that ends after this day still has the risk of a jump.';
}

// ---------- every card ----------
// n: name. keys: the numbers from the Stocks list. also: other columns this card explains. what: what it is. pic: the picture. say: what it means for this stock. learn: a lesson.
const EXPLAIN = [
  ['answer', 'The answer', 'What the app says today, and why.', [
    {n:'App says', keys:['answer'], also:['says', 'why'], what:'The answer for today. The app looks again after every close.',
      pic:({x}) => exPick([['Setup ready', '✓ Ready', 'All 9 checks passed', 'good'], ['Early', '◐ Early', 'It broke out, but the big trend is not up yet. Practice only', 'early'], ['Wait', '● Wait', 'Close, but something is missing', 'pending'], ['Skip', '✕ Skip', 'No clear direction, hard to trade, or too big for you', 'mute']], x?.verdict || 'Wait', 'one'),
      say:({t, x}) => `${esc(plainWhy(t, x))}.`},
    {n:'The 9 checks', what:'All 9 must pass before the app says Ready.', pic:({x}) => x?.checks?.length ? exTicks(x.checks.map(c => [c.ok, CHECK_NAMES[c.k] || esc(c.k), CHECK_SAY[c.k]])) : '', cls:'two-col',
      say:({x}) => { const c = x?.checks || [], ok = c.filter(q => q.ok).length; return !c.length ? 'The first check comes tonight.' : `${ok} of ${c.length} passed.${ok < c.length ? '' : x.verdict === 'Early' ? ' But the big trend is not up yet, so it is practice only.' : ' We have not proven that these rules make money.'}`; }},
    {n:'Review', keys:['review'], what:'An extra check for buying shares, not options. ● means in the middle.', pic:({t}) => { const D = decision(t); return exTicks(D.rows.slice(0, 5).map(([q, c, s]) => [c === 'good' ? true : c === 'bad' ? false : 'mid', q, s])); },
      say:({t}) => ({Ready:'Ready means look at it yourself now, before you decide.', Watch:'Watch means wait. Something is not good yet.', Skip:'Skip means no.'}[decision(t).word])}]],
  ['trend', 'The trend', 'Does it go up or down?', [
    {n:'Price', keys:['price', 'day', 'usual', 'ext'], what:'Each candle is one day. Green closed higher than it opened. Red closed lower.', pic:({S, t}) => exCandles(S, 30, [], `${t}: last 30 days`), learn:'What is a candle?',
      say:({S, q}) => { const u = usualDay(S), m = Math.abs(q.change ?? 0); return `The last move is ${m > u * 1.5 ? 'much bigger than' : m < u * .5 ? 'smaller than' : 'about like'} a normal day.`; }},
    {n:'Trend', keys:['trend'], what:'We look at the weeks and at the days. It is strong when both agree.', learn:'Uptrend and downtrend',
      pic:({x}) => exPick([['Up', 'Up', 'Weeks up, days up', 'good'], ['Dip', 'Dip', 'Weeks up, days weaker', 'pending'], ['Bounce', 'Bounce', 'Weeks down, days better', 'pending'], ['Down', 'Down', 'Weeks down, days down', 'bad']], trendOf(x)?.k),
      say:({x}) => TREND_SAY[trendOf(x)?.k] || 'The trend is not clear.'},
    {n:'8 and 21 day lines', keys:['cross', 'e8', 'e21'], what:'The average price of the last days. The green 8 day line is fast. The red 21 day line is slower.', learn:'8 and 21 EMA', pic:({S, t}) => exCandles(S, 45, [['e8', 'var(--up)'], ['e21', 'var(--dn)']], `${t}: last 45 days with the 8 and 21-day lines`),
      say:({S}) => { const up = shortLine(S).up; return up == null ? 'There are not enough prices yet.' : `Green is ${up ? 'above' : 'below'} red, so the last days are ${up ? 'stronger' : 'weaker'} than the last weeks. It comes late, so it is not a buy or sell signal.`; }},
    {n:'200 day line', keys:['e200'], what:'The average price of about 200 days. It shows the long trend.', learn:'The 200-day line', pic:({S, t}) => exCandles(S, 250, [['e200', 'var(--gold)']], `${t}: last year with the 200-day line`),
      say:({t}) => { const g = gapOf(t, 'e200'); return g ? `${over(g, 'this line')}${g.pct ? `, so the long trend is ${g.pct < 0 ? 'down' : 'up'}` : ''}.` : 'It is too new for this line.'; }},
    {n:'200 week line', keys:['w200'], what:'The average price of about 4 years. Use it only for companies you want to own for years.', learn:'The 200-day line',
      pic:({S, t}) => { const R = S.weeks?.rows.slice(-104); return R && R.at(-1)[6] != null ? miniCandles(R.map(r => r.slice(1, 5)), [[R.map(r => r[6]), 'var(--gold)']], [], `${t}: last 2 years in weekly candles with the 200-week line`) : ''; },
      say:({S, t}) => { const g = gapOf(t, 'w200'); return !S.weeks ? 'This number comes with the next evening update, after 4:35 PM ET.' : !g ? 'It is too new. This line needs 200 weeks of prices.' : `${over(g, 'this line')}.${Math.abs(g.pct) <= nearLimit() ? ' That is near.' : ''} The price can fall straight through it.`; }}]],
  ['levels', 'Floors and ceilings', 'Where did the price turn before?', [
    {n:'Support and resistance', keys:['sup', 'res'], also:['level'], what:'Support is a floor. Buyers stopped a fall there before. Resistance is a ceiling. Sellers stopped a rise there.', learn:'A zone, not a line',
      pic:({S, t}) => exCandles(S, 125, [], `${t}: last 6 months with support in green and resistance in red`, ['S', 'R'].map(k => S.zones.find(z => z.kind === k)).filter(Boolean).map(z => [z.lo, z.hi, z.kind === 'S' ? 'up' : 'dn'])), say:r => floorSay(r.t, r)},
    {n:'Stage', keys:['stage'], what:'We draw a line over the falling highs, or use a flat ceiling. A close above it is a breakout.', learn:'Two closes to confirm',
      pic:({S}) => exPick([['below', '1. Under the line'], ['setting_up', '2. Setting up'], ['breakout', '3. Breakout', '', 'good'], ['confirmed', '4. Confirmed', '', 'good']], stageOf(S), 'one'),
      say:({S}) => { const b = liveBreak(S); return `${STAGE_SAY[stageOf(S)]}${b ? ` It broke ${overWhat(b)}.` : ''}`; }},
    {n:'From high', keys:['hi'], what:'How far the price is under its highest price of the last 52 weeks.', pic:({S, q, t}) => exCandles(S, 250, [], `${t}: last year`) + exGauge({lo:Math.min(S.lo52, q.price), hi:Math.max(S.hi52, q.price), at:q.price, tag:'$' + f2(q.price), zones:[[Math.max(S.hi52, q.price), 'plain', '']], ends:[`Low $${f2(S.lo52)}`, `High $${f2(S.hi52)}`]}, `Now $${f2(q.price)}, low $${f2(S.lo52)}, high $${f2(S.hi52)}`),
      say:({S, q}) => { const p = share(q.price, S.lo52, S.hi52); return p > 67 ? 'It is close to its high of the year.' : p < 33 ? 'It is close to its low of the year.' : 'It is in the middle of its year.'; }}]],
  ['power', 'Power', 'How strong is the move?', [
    {n:'RSI', keys:['rsi'], what:'A number from 0 to 100. It shows how fast the price went up or down in the last weeks.', learn:'RSI: 70 and 30', pic:({S}) => exGauge({lo:0, hi:100, at:S.rsi.at(-1), tag:num(S.rsi.at(-1), 0), zones:[[30, 'warm', 'Fell a lot'], [70, 'plain', 'Normal'], [100, 'warm', 'Ran up a lot']]}, `RSI ${num(S.rsi.at(-1), 0)} of 100`), say:({S}) => rsiSay(S)},
    {n:'Volume', keys:['vol'], what:'How many shares people traded. A big move with big volume is more real.', learn:'Volume', pic:({S}) => S.vavg.at(-1) ? exBars([['Normal day', S.vavg.at(-1), exCount(S.vavg.at(-1)), 'grey'], ['Last day', S.v.at(-1), exCount(S.v.at(-1)), 'blue']]) : '',
      say:({S}) => { const v = S.v.at(-1) / S.vavg.at(-1); return !(v > 0) ? 'No volume yet.' : v >= 1.5 ? 'That is strong. Many people traded.' : v < .7 ? 'That is quiet. Do not trust a big move on a quiet day.' : 'That is a normal day.'; }},
    {n:'3 months', keys:['m3'], what:'The change in 3 months, next to SPY. SPY is a fund with 500 big US companies.', learn:'Strong against the market', pic:({S, t}) => t === 'SPY' ? '' : exBars([[esc(t), S.perf3, pct(S.perf3), S.perf3 < 0 ? 'dn' : 'up'], ['SPY', S.spy3, pct(S.spy3), S.spy3 < 0 ? 'dn' : 'up']]),
      say:({S, t}) => t === 'SPY' ? 'This is SPY, so there is nothing to compare.' : `It did ${S.perf3 >= S.spy3 ? 'better' : 'worse'} than the market.`},
    {n:'Clues', keys:['clues'], what:'5 small signs that the price can go up.', pic:({S}) => exTicks((S.clues || []).map(c => [c.ok, esc(exClue(c.k))])), say:({S}) => `${clueCount(S) >= 3 ? 'Three or more agree, that is good.' : 'Less than 3 agree, that is not enough.'} A missing clue does not mean it will fall.`}]],
  ['company', 'The company', 'Is the business good, and is the price fair?', [
    {n:'Company', keys:['co'], also:['qual'], what:'5 checks of the business. Strong passes 4 or 5. Mixed passes 2 or 3. Weak passes less.', pic:({V}) => exTicks(V.tests.map(([n, ok, s]) => [ok, TEST_SAY[n] || esc(n), s && s !== '—' ? esc(s) : ''])), say:({V}) => ({Strong:'The business looks healthy. The stock can still fall.', Mixed:'Some parts are good and some are not. Look at the ✕ rows.', Weak:'Be careful. Most checks failed.'}[V.co[0]] || 'We do not have the numbers yet.')},
    {n:'Price check', keys:['fair'], what:'P/E is what you pay for $1 of yearly profit. P/E 20 means you pay $20.', learn:'P/E ratio',
      pic:({S, C}) => S.peHist && C.pe > 0 ? exBars([['P/E now', C.pe, num(C.pe), 'blue'], ['Its usual', S.peHist.median, num(S.peHist.median), 'grey']]) : (C.fpe || C.pe) > 0 ? exGauge({lo:0, hi:60, at:C.fpe || C.pe, tag:num(C.fpe || C.pe), zones:[[18, 'cool', 'Low'], [30, 'plain', 'Fair'], [60, 'warm', 'High']]}, `P/E ${num(C.fpe || C.pe)}`) : '',
      say:({V}) => ({good:'The price is low for its profits. Sometimes that is because people expect trouble.', mid:V.price[0] === 'No P/E' ? 'There is no profit, or no number, so we cannot check this.' : 'The price is normal for its profits.', bad:'The price is high for its profits. The company must grow a lot to earn it.'}[V.price[1]])},
    {n:'Sales growth', keys:['sales'], what:'Sales now, compared with a year ago.', learn:'Sales growth', pic:({V}) => V.growth == null ? '' : exBars([['A year ago', 100, '$100', 'grey'], ['Now', 100 + V.growth, '$' + Math.round(100 + V.growth), V.growth < 0 ? 'dn' : 'up']]), say:({V}) => V.growth == null ? 'No number yet.' : V.growth >= 10 ? 'It sells more. 10% or more is good.' : V.growth > 0 ? 'It grows slowly.' : V.growth === 0 ? 'It does not grow.' : 'It sells less than a year ago.'},
    {n:'Margin', keys:['margin'], what:'How much of each $100 of sales is left as profit, before tax and interest.', learn:'Margins', pic:({C}) => C.om == null ? '' : exBars([['Sales', 100, '$100', 'grey'], [C.om < 0 ? 'Loss' : 'Profit', C.om, (C.om < 0 ? '−$' : '$') + Math.round(Math.abs(C.om)), C.om < 0 ? 'dn' : 'up']]), say:({C}) => C.om == null ? 'No number yet.' : C.om >= 15 ? '15% or more is good.' : C.om > 5 ? 'That is in the middle.' : C.om >= 0 ? 'That is thin. A small problem can turn it into a loss.' : 'It loses money on its sales.'},
    {n:'Analysts and target', keys:['analysts', 'target'], what:'Analysts work at banks and research firms. They say buy, hold or sell, and guess the price in 12 months.',
      pic:({C, q}) => { const g = C.target || {}; return g.targetMeanPrice > 0 && g.targetLowPrice > 0 && g.targetHighPrice > g.targetLowPrice ? exGauge({lo:Math.min(g.targetLowPrice, q.price), hi:Math.max(g.targetHighPrice, q.price), at:q.price, tag:'Now $' + f2(q.price), tick:g.targetMeanPrice, zones:[[Math.max(g.targetHighPrice, q.price), 'plain', '']], ends:[`Lowest $${Math.round(g.targetLowPrice)}`, `Average $${Math.round(g.targetMeanPrice)}`, `Highest $${Math.round(g.targetHighPrice)}`]}, `Price $${f2(q.price)}, average target $${f2(g.targetMeanPrice)}`) : ''; },
      say:() => 'It is only a guess, and it can change fast. Never buy only because of a target.'},
    {n:'Size and sector', keys:['size', 'sector'], what:'Size is the price of the whole company. Sector is the kind of business.', learn:'What a company costs', pic:({C}) => C.mcap > 0 ? exGauge({lo:9, hi:13, at:Math.log10(C.mcap), tag:'$' + B(C.mcap), zones:[[10, 'plain', 'Small'], [Math.log10(2e11), 'plain', 'Big'], [13, 'plain', 'Giant']]}, `The company costs $${B(C.mcap)}`) : '', say:({C}) => !(C.mcap > 0) ? 'No number yet.' : C.mcap >= 2e11 ? 'It is one of the giants. Giants often move slower.' : C.mcap >= 1e10 ? 'It is a big company.' : 'It is a small company. Small ones can move fast.'}]],
  ['options', 'Option prices', 'Are options cheap or expensive now?', [
    {n:'IV', keys:['iv'], also:['ivs'], what:'IV shows how much people pay for options. High IV means options are expensive, because people expect big moves.', learn:'IV: implied volatility', pic:({iv}) => exIV(iv.iv, '90-day IV'), say:({iv}) => iv.iv == null ? 'No number now.' : iv.iv < 35 ? 'That is a calm number. Options do not cost a lot.' : iv.iv < 50 ? 'That is a normal number for a stock.' : 'That is a high number. If IV falls, an option you bought can lose money.'},
    {n:'IV rank and percentile', keys:['rank', 'pctl'], what:'Is IV high for this stock? Rank 0 is its lowest IV of the year and 100 its highest. Percentile is on how many days IV was lower.', learn:'IV rank and percentile',
      pic:({iv}) => iv.rank == null ? '' : exGauge({lo:0, hi:100, at:iv.rank, tag:'Rank ' + num(iv.rank, 0), zones:[[25, 'cool', 'Cheap'], [50, 'plain', 'Middle'], [100, 'warm', 'Expensive']]}, `IV rank ${num(iv.rank, 0)} of 100`), say:({iv}) => iv.rank == null ? 'We need more days of prices first.' : iv.rank > 50 ? 'For this stock, options are expensive now.' : iv.rank < 25 ? 'For this stock, options are cheap now.' : 'For this stock, options are in the middle now.'},
    {n:'90-day move', keys:['move'], what:'How far option prices think the stock can go in 90 days, up or down.', learn:'Expected move',
      pic:({iv}) => iv.move == null ? '' : exGauge({lo:iv.price - iv.move, hi:iv.price + iv.move, at:iv.price, tag:'$' + f2(iv.price), zones:[[iv.price + iv.move, 'cool', '']], ends:['$' + f2(iv.price - iv.move), '$' + f2(iv.price + iv.move)]}, `From $${f2(iv.price - iv.move)} to $${f2(iv.price + iv.move)}`), say:({iv}) => iv.move == null ? 'No number now.' : 'It should stay inside this range about 2 out of 3 times. It can also go further.'},
    {n:'1-year IV', keys:['leaps'], what:'The same as IV, but for options that end in about 1 year. People call them LEAPS.', learn:'LEAPS or shares?', pic:({t}) => exIV(leapsIV(t)[0], '1-year IV'), say:({t}) => { const v = leapsIV(t)[0], n = stockIV(t).iv; return v == null ? 'No number now.' : n == null ? '' : v < n - 1 ? 'It is lower than the 90-day IV. People expect the big moves soon.' : v > n + 1 ? 'It is higher than the 90-day IV.' : 'It is about the same as the 90-day IV.'; }},
    {n:'Earnings', keys:['earn'], what:'The day the company shows its sales and profit. It happens 4 times a year.', learn:'IV crush after earnings', skip:r => r.S.etf,
      pic:({C}) => { const n = C?.next ? days(TODAY, C.next) : -1; return n < 0 ? '' : exGauge({lo:0, hi:Math.max(90, n), at:n, tag:n < 1 ? 'Today' : n === 1 ? 'Tomorrow' : `In ${n} days`, zones:[[14, 'warm', 'Soon'], [Math.max(90, n), 'plain', 'Later']]}, `Next report in ${n} days`); }, say:({t}) => earnSay(t)}]],
  ['trade', 'The trade box', 'You see this box only when the app says Ready.', [
    {n:'Words in the trade box', wide:true, what:'', pic:() => exWords([['Call', 'An option that makes money when the stock goes up.'], ['Put', 'An option that makes money when the stock goes down.'], ['Strike', 'The price written in the option, like $150.'], ['End date', 'The last day of the option. After it, the option is gone.'],
      ['Most you can lose', 'The worst case in dollars. The app keeps it under your limit.'], ['Most you can make', 'The best case in dollars. Some trades have no limit.'], ['Rough chance', 'A guess from option prices. It is not a promise.'], ['Limit price', 'The price you type in the order. You do not get a worse one.'],
      ['It must win', 'How many of 100 trades must win, so you end at zero.'], ['When to get out', 'Three exits. Take the profit, stop the loss, or leave on the last day to hold.'], ['We are wrong if', 'A close past this price ends the idea. Get out.'], ['Practice first', 'Finish 20 trades with pretend money before you use real money.']])}]],
  ['chart', 'Buttons on the chart', 'Open a stock and tap Chart layers.', [
    {n:'What each button draws', wide:true, what:'', pic:() => exWords([['Trendlines', 'A line over the falling highs or under the rising lows.'], ['Zones', 'Support in green and resistance in red.'], ['200 EMA', 'The 200 day line.'], ['200 wk EMA', 'The 200 week line, on the weekly chart.'], ['8 / 21 EMA', 'The fast and the slower average line.'],
      ['TT / BT', 'Candles with a long tail. The price went there and came back fast.'], ['Patterns', 'Bigger shapes, like a flag, a wedge or a double bottom.'], ['Candle labels', 'Names of candle shapes, like hammer or doji.'], ['Gaps', 'Empty places where the price jumped from one day to the next.'], ['Fibonacci', 'How much of the last big move the price gave back.'], ['Volume', 'Bars for how many shares people traded.'], ['RSI', 'The 0 to 100 line under the chart.']])}]]];
const exCount = v => v >= 1e9 ? (v / 1e9).toFixed(1) + 'B' : v >= 1e6 ? (v / 1e6).toFixed(1) + 'M' : Math.round(v / 1e3) + 'K';
const exClue = k => ({'At support':'It is at its support', 'Big volume on an up day (last 3 days)':'A day up with big volume in the last 3 days', 'RSI bullish divergence':'Bullish RSI divergence', 'Bullish candle or long lower wick (last 3 days)':'A strong candle in the last 3 days', '8 EMA above 21 EMA':'The 8 day line is above the 21 day line'}[k] || k);
const exIV = (v, name) => v == null ? '' : exGauge({lo:0, hi:Math.max(100, v), at:v, tag:num(v, 0) + '%', zones:[[35, 'cool', 'Calm'], [50, 'plain', 'Normal'], [Math.max(100, v), 'warm', 'High']]}, `${name} ${num(v, 0)}%`);

// ---------- the page ----------
function exCard(c, r){
  const {t} = r, picture = c.pic?.(r) || '', say = c.say?.(r) || '', facts = (c.keys || []).map(k => { const [html, v, tint] = STOCK_COLS[k].f(r); return k === 'ext' && v == null ? '' : `<div data-k="${k}"><dt>${STOCK_COLS[k].n}</dt><dd class="${(tint || '').replace('words', '')}">${html}</dd></div>`; }).join('');
  return `<article class="card ex-card ${c.wide ? 'wide' : ''}"><h3>${c.n}</h3>${c.what ? `<p>${c.what}</p>` : ''}${picture ? `<div class="ex-pic ${c.cls || ''}">${picture}</div>` : ''}
    ${facts || say ? `<div class="ex-now"><b>${esc(t)} now</b>${facts ? `<dl>${facts}</dl>` : ''}${say ? `<p>${say}</p>` : ''}</div>` : ''}
    ${c.learn ? `<button class="link" onclick="go('learn:${School.slug(c.learn)}')">Lesson about this →</button>` : ''}</article>`;
}
function explainPage(){
  const t = exStock(cur), i = TICK.indexOf(t), S = DATA[t], r = {...rowFacts(t), S, C:S.co}, firstCo = TICK.find(q => DATA[q].co);
  const near = closestLine(t), quickly = [['answer', 'The app says', STOCK_COLS.says.f(r)[0]], ['trend', 'Trend', STOCK_COLS.trend.f(r)[0]], ['levels', 'Closest line', near ? `<b>${gapWord(near)}</b><small>${NEAR_LINES[near.k][0]}</small>` : '—'], ['power', 'RSI', `<b>${num(S.rsi.at(-1), 0)}</b><small>of 100</small>`],
    ['company', 'Company', STOCK_COLS.qual.f(r)[0]], ['options', 'Option prices', STOCK_COLS.ivs.f(r)[0]]];
  const at = window.__PULSE?.at;
  return `<div class="col full explain-page" style="--head:${$('header').offsetHeight}px"><div class="ex-top"><div><h1>What it all means</h1><p class="lead">Every number the app shows for a stock. Pick a stock, and all pictures and numbers change.</p></div>
      <div class="ex-choose"><button aria-label="Stock before" onclick="pickExplain('${TICK.at(i - 1)}')">‹</button><select class="field" id="ex-stock" aria-label="Stock" onchange="pickExplain(this.value)">${TICK.map(q => `<option value="${q}" ${q === t ? 'selected' : ''}>${esc(q)} · ${esc(DATA[q].name)}</option>`).join('')}</select><button aria-label="Next stock" onclick="pickExplain('${TICK[(i + 1) % TICK.length]}')">›</button></div></div>
    <h2>Read ${esc(t)} in this order</h2><div class="ex-steps">${quickly.map(([id, n, v], k) => `<button onclick="exJump('${id}')"><small class="ex-n">${k + 1}. ${n}</small><span>${v}</span></button>`).join('')}</div>
    <div class="ex-body"><nav class="ex-menu" aria-label="Parts of this page"><select class="field" id="ex-stock-2" aria-label="Change the stock" onchange="pickExplain(this.value)">${TICK.map(q => `<option ${q === t ? 'selected' : ''}>${esc(q)}</option>`).join('')}</select>${EXPLAIN.map(([id, n]) => `<button onclick="exJump('${id}')">${n}</button>`).join('')}<button class="ex-open" onclick="go('${t}')">Open ${esc(t)} →</button></nav>
      <div class="ex-parts">${EXPLAIN.map(([id, n, q, cards]) => { const fund = id === 'company' && !S.co;
        return `<section id="ex-${id}"><h2>${n} <span>${q}</span></h2>${fund ? `<div class="card"><p>${S.etf ? `${esc(t)} is a fund. It holds many companies, so it has no company numbers.` : 'We do not have company numbers for this one yet.'}</p>${firstCo ? `<button onclick="pickExplain('${firstCo}')">See this part with ${esc(firstCo)}</button>` : ''}</div>` : `<div class="ex-grid left${cards.filter(c => !c.skip?.(r)).length % 3}">${cards.filter(c => !c.skip?.(r)).map(c => exCard(c, r)).join('')}</div>`}</section>`; }).join('')}</div></div>
    <p class="mute small">${at ? `Prices checked ${esc(newsTime(at))}, they can be late.` : `Prices from the close of ${lineDay(barDate('SPY'))}.`} The pictures use the close of ${lineDay(barDate(t))}. For learning only, not advice.</p></div>`;
}
// Change the stock and stay at the same part. The parts above can be taller or shorter for another stock.
function pickExplain(t){
  const y = scrollY, partTop = id => document.getElementById(id).getBoundingClientRect().top, part = [...document.querySelectorAll('.ex-parts>section')].filter(s => partTop(s.id) < 140).at(-1)?.id, top = part && partTop(part), was = document.activeElement?.id || document.activeElement?.getAttribute('aria-label');
  store.set('exStock', t);
  cur = EX_PAGE + ':' + t;
  history.replaceState(history.state, '', '#' + cur);
  render();
  scrollTo(0, y);
  if (part) scrollBy(0, partTop(part) - top);
  (document.getElementById(was) || [...document.querySelectorAll('.ex-choose button')].find(b => b.getAttribute('aria-label') === was))?.focus({preventScroll:true});
}
const exJump = id => document.getElementById('ex-' + id).scrollIntoView({behavior:matchMedia('(prefers-reduced-motion: reduce)').matches ? 'auto' : 'smooth', block:'start'});
