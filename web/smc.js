// Research only. Combine matching date ranges using each symbol's event count.
const studyRules = {
  swept: ['Break after sweep', 'Price dipped below a confirmed pullback low, then closed above the prior peak on a later day.'],
  filtered: ['Sweep + body + volume', 'The same break with a green body at least half the range and volume above the previous 20-day average.'],
  early: ['Early break (BOS*)', 'Price closed above the pre-pullback high before a sweep.'],
  pivot: ['Daily pivot break', 'Two upward breaks in succession using five sessions on each side of a pivot.'],
  leg5: ['Short leg · 5 days', 'Another upward break after tracking changes in direction with a five-day lookback.'],
  leg50: ['Long leg · 50 days', 'Another upward break after tracking changes in direction with a 50-day lookback.']
};
const studyPct = n => (n > 0 ? '+' : '') + n.toFixed(2) + '%';
let studyRule = 'swept', studyScope = 'list';

function studyPeriod(t, key, title) {
  const ref = DATA[t].smc[key];
  const universe = studyScope === 'list' ? Object.keys(DATA) : [t];
  const matching = universe.map(sym => DATA[sym].smc)
    .filter(s => s?.asof === DATA[t].smc.asof && s[key]?.start === ref.start && s[key].end === ref.end);
  const rows = matching.map(s => s[key].results[studyRule]).filter(r => r?.n);
  const sum = fn => rows.reduce((acc,r) => acc + fn(r), 0);
  const losses = sum(r => r.losses), n = sum(r => r.n), avg = field => sum(r => r.n*r[field])/n;
  const head = `<strong>${title}</strong><div class="mute">${esc(ref.start)} – ${esc(ref.end)}</div>`;
  if (!n) return `<div>${head}<p>No completed examples.</p></div>`;
  const scope = studyScope === 'list' ? ` · ${rows.length} of ${matching.length} symbols` : '';
  const excluded = universe.length - matching.length;
  return `<div>${head}
    <div class="study-values"><div>Average<b>${studyPct(avg('avg'))}</b></div>
    <div>All starts<b>${studyPct(avg('baseline'))}</b></div></div>
    <div>${losses} ${losses===1?"loss":"losses"} in ${n} ${n===1?'example':'examples'}${scope}</div>
    <div class="mute">Worst ${studyPct(Math.min(...rows.map(r=>r.worst)))} · Avg. gap size ${avg('gap').toFixed(2)}%</div>
    ${excluded ? `<p>${excluded} omitted for missing or different dates.</p>` : ''}</div>`;
}

function studyResults(t) {
  return `<p>${studyRules[studyRule][1]}</p><div class="swing-grid">
    ${studyPeriod(t,'recent','Latest 252 sessions')}${studyPeriod(t,'prior','Earlier history')}</div>
    <p class="mute">Hypothetical 10-session returns after costs. Samples can be small and overlap. No alerts use this test.</p>`;
}

function changeStudy(select) {
  if (select.id === 'study-rule') studyRule = select.value;
  else studyScope = select.value;
  document.getElementById('study-results').innerHTML = studyResults(cur);
}

function studyPaper(t, s) {
  const rows = s.paper || [], done = rows.filter(r=>Number.isFinite(r.net));
  const count = rows.length ? `${done.length} finished · ${rows.length-done.length} pending` : 'No entries';
  const history = rows.slice(-5).reverse().map(r => {
    const caption = r.rules.map(k => studyRules[k]?.[0]).filter(Boolean).join(' · ');
    const detail = Number.isFinite(r.net)
      ? `${esc(r.entryDay)} open ${dollars(r.entry)} → ${esc(r.exitDay)} close ${dollars(r.exit)} · ${studyPct(r.net)}`
      : r.due <= s.asof ? 'Review required · prices changed or missing' : 'Due ' + esc(r.due);
    return `<div class="study-row"><strong>${esc(r.day)}</strong> · ${caption}<div>${detail}</div></div>`;
  }).join('');
  return `<details id="study-paper"><summary>${esc(t)} paper log <small>${count}</small></summary>
    <p>All six rules share one entry per day. The nightly job records new upward examples before the next open and checks them after ten sessions. Missed days stay blank.</p>
    ${rows.length ? `<p class="mute">Losses among finished entries · ${done.filter(r=>r.net<0).length}. Showing up to five of the last 100 dates while listed.</p>${history}` :
     '<p>No forward examples recorded here. Historical tests stay separate.</p>'}</details>`;
}

function smcCard(t) {
  const s = DATA[t].smc;
  const card = (label,body) => `<details id="smc" class="card fold"><summary>SMC backtest <small>${label}</small></summary>${body}</details>`;
  if (priceDateWarning(t)) return card('Check date','Waiting for a chart aligned with SPY.');
  if (!s?.recent || !s.prior || s.asof !== barDate(t)) return card('Unavailable','Waiting for a complete daily history and verified close.');
  const e = s.last;
  const name = {first:'First break',IDM:'Pullback swept (IDM)',BOS:'Break after sweep', 'BOS*':'Early break',CHoCH:'Direction changed'};
  const latest = e ? `<div class="study-latest"><div class="mute">${esc(t)} · Last structure event on ${esc(e.day)}</div><strong>${name[e.kind]} · ${e.bias>0?"Uptrend":"Downtrend"}</strong>
    <div>Protected ${e.bias>0?'low':'high'} ${dollars(e.protected)}
    ${e.kind==='IDM' ? ' · Break level '+dollars(e.target) : ' · Crossed '+dollars(e.price)}</div>
    ${e.kind==='BOS' ? '<div>Sweep on '+esc(e.sweep)+'</div>' : ''}</div>` : '';
  return card('Daily · Research', `<p>Did this Smart Money Concepts pattern beat an ordinary start over the next 10 trading days? For example, an average gain of 1% trails an all-starts gain of 2%.</p>${latest}
    <div class="study-pick">
    <label>Compare<select id="study-scope" onchange="changeStudy(this)">
      <option value="list">Watchlist</option><option value="one" ${studyScope==='one'?'selected':''}>${esc(t)} only</option></select></label>
    <label>Upward move<select id="study-rule" onchange="changeStudy(this)">
      ${Object.entries(studyRules).map(([key,[title]])=>`<option value="${key}" ${key===studyRule?'selected':''}>${title}</option>`).join('')}
    </select></label></div>
    <div id="study-results" aria-live="polite">${studyResults(t)}</div>
    ${studyPaper(t,s)}
    <details id="study-method"><summary>How this works</summary>
      <p>Entry at the next open, exit at the tenth close. Each side costs an assumed 0.05%. Gap size measures the absolute move from the signal close to the next open.</p>
      <p>All starts uses every eligible date for each symbol, weighted by its example count. Only matching periods are pooled. No dividends, stop orders or options are modeled.</p>
      <p>The daily All 44 adaptation skips inside bars. A close through the protected swing changes direction. A wick through a confirmed pullback counts as an inducement sweep (IDM). These tests use up to five years. Changing the start date can change the labels. The chart’s separate pivot view uses up to 750 days.</p>
      <p>The leg comparisons use lengths from LuxAlgo SMC (CC BY-NC-SA 4.0). Labels can differ from TradingView and Profit Pathway.</p>
    </details>`);
}
