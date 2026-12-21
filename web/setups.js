// Options setups: the nightly options routine for every stock (job/options_desk.py).
// Course text never appears here; the steps are written in our own words.
const COURSE = 'https://app.theartofoptionstrading.com/#';
let setupFilter = 'all';

function optSettings(){ return Object.assign({account:10000, risk:2, maxOpen:10, weeklyStop:5}, store.get('optSettings', {})); }
// Most each open journal trade can still lose (sold puts without a stop count the full assignment).
function maxLossOf(x){
  const n = +x.qty || 0, e = +x.entry || 0, stop = +x.stop || 0;
  if (x.kind === 'shares') return (stop > 0 ? Math.max(0, e - stop) : e) * n;
  if (['call','longput'].includes(x.kind) || (x.kind === 'multi' && x.net === 'debit')) return e * 100 * n;
  if (x.kind === 'multi'){
    const w = ['P','C'].map(k => (x.legs || []).filter(q => q.type === k).map(q => +q.strike))
      .map(ks => ks.length > 1 ? Math.max(...ks) - Math.min(...ks) : 0);
    return Math.max(0, Math.max(...w) - e) * 100 * n || (stop > e ? (stop - e) * 100 * n : 0);
  }
  if (stop > e) return (stop - e) * 100 * n;
  return x.kind === 'put' ? Math.max(0, +x.strike - e) * 100 * n : 0;
}
const openRisk = () => trades().filter(openTrade).reduce((a, x) => a + maxLossOf(x), 0);
function exitNums(m){
  if (m.credit) return [m.net / 2, m.net * 2];
  if (m.legs.length === 1) return [m.net * 1.75, m.net / 2];
  const w = Math.abs(m.legs[0].strike - m.legs[1].strike);
  return [m.net + (w - m.net) * 0.5, m.net / 2];
}
// Fill the journal form from tonight's setup. The 3 boxes stay for the user to tick.
function prefillTrade(t){
  const x = setupView(t), m = x?.main;
  if (!m) return;
  go('journal');
  setTimeout(() => {
    newTrade();
    const set = (k, v) => { const el = $('#j_' + k); if (el) el.value = v ?? ''; };
    const one = m.legs.length === 1, q = m.legs[0];
    const [good, bad] = exitNums(m), d = x.direction || {};
    set('t', t); set('k', one ? (q.type === 'C' ? 'call' : 'longput') : 'multi'); tradeFields();
    set('q', Math.max(1, m.size || 1)); set('e', m.net.toFixed(2)); set('g', good.toFixed(2)); set('s', bad.toFixed(2));
    if (one){ set('strike', q.strike); set('expiry', q.exp); }
    else { set('strategy', STRATS.includes(m.name) ? m.name : 'Other'); set('net', m.credit ? 'credit' : 'debit'); fillLegs(m.legs.map(l => ({side:l.side, type:l.type, strike:l.strike, exp:l.exp}))); }
    set('n', x.reason);
    const nxt = DATA[t]?.earn?.next?.d;
    set('catalyst', nxt ? 'Earnings ' + nxt : '');
    set('reviewDay', (m.exits.time.match(/\d{4}-\d\d-\d\d/) || [''])[0]);
    set('exitPlan', [m.exits.profit, m.exits.loss, m.exits.time].join(' · '));
    if (x.bucket === 'Up') set('wrongLo', d.wrong); else if (x.bucket === 'Down') set('wrongHi', d.wrong);
    else if (x.bucket === 'Range'){ set('wrongLo', d.lo); set('wrongHi', d.hi); }
    set('invalid', d.wrong ? 'A close past $' + f2(d.wrong) : x.bucket === 'Range' ? 'A close outside $' + f2(d.lo) + ' to $' + f2(d.hi) : '');
    document.querySelector('.journal-plan')?.setAttribute('open', '');
  }, 30);
}
function paperCard(){
  const p = store.get('paper', null), st = p?.stats;
  if (!p?.trades?.length) return `<div class="card"><h2>Paper log</h2><p class="mute">Every "Setup ready" is saved here as a pretend trade at the real bid and ask, then closed by its own exits. Nothing yet.</p></div>`;
  const rows = [...p.trades].reverse().slice(0, 12);
  return `<div class="card paper-card"><h2>Paper log · does the routine make money?</h2>
    <div class="put-stats">
      <div><small>Closed</small><strong>${st.n}</strong><small>${st.open} open</small></div>
      <div><small>Win rate</small><strong>${st.winRate == null ? '—' : st.winRate + '%'}</strong></div>
      <div><small>Avg win / loss</small><strong>${st.avgWin == null ? '—' : '$' + Math.round(st.avgWin)} / ${st.avgLoss == null ? '—' : '−$' + Math.round(-st.avgLoss)}</strong></div>
      <div><small>Per trade</small><strong class="${tone(st.perTrade)}">${st.perTrade == null ? '—' : gain(st.perTrade)}</strong></div></div>
    <table><tr><th>Opened</th><th>Stock</th><th>Trade</th><th>Entry</th><th>Now / exit</th><th>Result</th></tr>
    ${rows.map(r => `<tr><td>${esc(r.opened)}</td><td><b>${esc(r.t)}</b></td><td>${esc(r.name)}</td><td>$${f2(r.entry)}</td>
      <td>${r.closed ? '$' + f2(r.exit) + ' · ' + esc(r.exitWhy) : r.mark != null ? '$' + f2(r.mark) : '—'}</td>
      <td class="${tone(r.pnl)}">${r.closed ? gain(r.pnl) : 'open'}</td></tr>`).join('')}</table>
    <small>1 contract each, real closing bid and ask. ${st.n < 20 ? 'Too few trades to judge: wait for 20-30.' : 'Judge the routine on these numbers, not on one trade.'}</small></div>`;
}
function saveOptSetting(k, v){ const s = optSettings(); s[k] = Math.max(0, +v || 0); store.set('optSettings', s); render(); }
function contracts(m){ const s = optSettings(); return m && m.maxLoss > 0 ? Math.floor(s.account * s.risk / 100 / m.maxLoss) : 0; }

// The job sizes with $10,000 and 2%. Re-check the size with the user's own settings.
function setupView(t){
  const x = DATA[t]?.optSetup;
  if (!x) return null;
  if (!x.main || x.verdict === 'Skip' && x.main.size >= 1) return x;
  const n = contracts(x.main), s = optSettings();
  const checks = x.checks.map(c => c.k !== 'Size and exits' ? c : {...c, ok: n >= 1,
    txt: `${n} contract${n === 1 ? '' : 's'} (risk $${Math.round(s.account * s.risk / 100).toLocaleString()}, most it can lose $${x.main.maxLoss.toLocaleString()} each)`});
  const liquid = checks.find(c => c.k === 'Easy to trade')?.ok;
  const verdict = x.bucket === "Don't know" || !liquid || n < 1 ? 'Skip' : checks.every(c => c.ok) ? 'Setup ready' : 'Wait';
  const first = verdict === 'Skip' ? ['Direction', 'Easy to trade', 'Size and exits'] : [];
  const bad = checks.find(c => !c.ok && first.includes(c.k)) || checks.find(c => !c.ok);
  return {...x, checks, verdict, why: bad ? bad.txt : x.reason, main: {...x.main, size: n}};
}

const VERDICT_TONE = {'Setup ready': 'good', 'Wait': 'mid', 'Skip': 'bad'};
const money = v => v == null ? 'No limit' : '$' + Math.round(v).toLocaleString();
function legText(m){
  return [...m.legs].sort((a, b) => a.side - b.side).map(q => `${q.side > 0 ? 'Buy' : 'Sell'} $${q.strike} ${q.type === 'C' ? 'call' : 'put'}`).join(' · ');
}

function tradeChoice(c, main){
  const pick = main && c.name === main.name;
  return `<div class="opt-choice${pick ? ' on' : ''}">
    <div><b>${esc(c.name)}</b>${pick ? ' <span class="pill good">Picked</span>' : ''} ${(c.tags || []).map(x => `<span class="pill">${esc(x)}</span>`).join(' ')}</div>
    <div class="mute">${esc(legText(c))} · ${esc(c.exp)} (${c.days} days)</div>
    <div class="put-stats">
      <div><small>${c.credit ? 'You collect' : 'You pay'}</small><strong>$${Math.round(c.net * 100).toLocaleString()}</strong></div>
      <div><small>Most you can make</small><strong>${money(c.maxProfit)}</strong></div>
      <div><small>Most you can lose</small><strong>${money(c.maxLoss)}</strong></div>
      <div><small>Break-even</small><strong>${c.be.map(b => '$' + f2(b)).join(' / ')}</strong></div>
      <div><small>Rough chance of profit</small><strong>${Math.round(c.chance * 100)}%</strong></div>
      <div><small>Cash tied up</small><strong>${money(c.cash)}</strong></div>
    </div>${c.earnings ? '<div class="bad">Earnings come before this expiry.</div>' : ''}</div>`;
}

function riskNote(m){
  const s = optSettings(), cap = s.account * s.maxOpen / 100, now = openRisk(), add = m.maxLoss * Math.max(1, m.size);
  const why = pauseReason();
  return (why ? `<div class="bad">Paused: ${esc(why)}. Review your last trades first.</div>` : '') +
    (now + add > cap ? `<div class="bad">Over your open-risk limit: $${Math.round(now).toLocaleString()} at risk now + $${Math.round(add).toLocaleString()} > $${Math.round(cap).toLocaleString()} (${s.maxOpen}% of the account).</div>` : '');
}
function setupCard(t){
  const x = setupView(t);
  if (!x) return '<p class="mute">Waiting for the first nightly run of the options routine.</p>';
  const m = x.main;
  const facts = (x.facts || []).map(f => `<li class="${f.lean > 0 ? 'good' : f.lean < 0 ? 'bad' : 'mute'}">${f.lean > 0 ? '▲' : f.lean < 0 ? '▼' : '•'} ${esc(f.t)}</li>`).join('');
  return `<div class="opt-setup">
    <div class="opt-head"><span class="pill ${VERDICT_TONE[x.verdict]}">${esc(x.verdict)}</span> <b>${esc(x.bucket)}</b> · IV rank ${x.ivRank ?? '—'} · ${esc(x.asof)} close</div>
    <p><b>Why:</b> ${esc(x.reason)}</p>
    ${x.verdict !== 'Setup ready' ? `<p class="mute">Not ready: ${esc(x.why)}</p>` : ''}
    <ol class="opt-checks">${x.checks.map(c => `<li class="${c.ok ? 'good' : 'bad'}">${c.ok ? '✓' : '✗'} <b>${esc(c.k)}</b> · ${esc(c.txt)}</li>`).join('')}</ol>
    ${m ? `<h3>The trade: ${esc(m.name)}</h3>
      <div>${esc(legText(m))} · ${esc(m.exp)} · <b>${m.size} contract${m.size === 1 ? '' : 's'}</b></div>
      <div class="opt-exits"><div><small>Take profit</small>${esc(m.exits.profit)}</div><div><small>Get out</small>${esc(m.exits.loss)}</div><div><small>Time stop</small>${esc(m.exits.time)}</div></div>
      ${x.direction?.wrong ? `<div class="mute">The idea is wrong on a close past $${f2(x.direction.wrong)}.</div>` : ''}
      ${riskNote(m)}
      <button class="primary" onclick="prefillTrade('${t}')">Save to journal (you tick the 3 boxes)</button>` : ''}
    ${x.choices?.length ? `<details class="study-fold"><summary>Compare ${x.choices.length} trades for this idea</summary>${x.choices.map(c => tradeChoice(c, m)).join('')}</details>` : ''}
    ${facts ? `<details class="study-fold"><summary>All facts the app found (${x.facts.length})</summary><ul class="opt-facts">${facts}</ul></details>` : ''}
    <p class="note">Before you trade, answer yourself: Is the reason mine? Am I OK losing the full amount? Am I reacting to a move? ${m?.example ? `<a href="${COURSE}/examples/${m.example}" target="_blank" rel="noopener noreferrer">Similar course examples ↗</a>` : ''}</p>
    <p class="note">${esc(x.note || '')} Prices are from the close. Strikes and chances are estimates.</p>
  </div>`;
}

function setupsPage(){
  const s = optSettings();
  const rows = TICK.map(t => ({t, x: setupView(t)})).filter(r => r.x);
  const order = {'Setup ready': 0, 'Wait': 1, 'Skip': 2};
  rows.sort((a, b) => order[a.x.verdict] - order[b.x.verdict] || a.t.localeCompare(b.t));
  const count = k => rows.filter(r => r.x.verdict === k).length;
  const shown = rows.filter(r => setupFilter === 'all' || r.x.verdict === setupFilter);
  const filters = [['all', 'All'], ['Setup ready', 'Ready · ' + count('Setup ready')], ['Wait', 'Wait · ' + count('Wait')], ['Skip', 'Skip · ' + count('Skip')]];
  return `<section class="put-finder">
    <div class="date-line">Watchlist · ${esc(barDate('SPY'))} close</div>
    <h1>Options setups</h1>${pauseBanner()}
    <p class="mute">Every night the app runs the options routine on each stock: idea and reason → options cheap or expensive → strategy → contract → earnings → easy to trade → market → size and exits. Ready means all 9 checks pass. It is a process, not a tested edge.</p>
    <div class="card opt-settings"><b>Your sizing</b>
      <label>Account $ <input type="number" min="0" step="500" value="${s.account}" onchange="saveOptSetting('account',this.value)"></label>
      <label>Risk per trade % <input type="number" min="0" step="0.5" value="${s.risk}" onchange="saveOptSetting('risk',this.value)"></label>
      <span class="mute">= $${Math.round(s.account * s.risk / 100).toLocaleString()} most you can lose per trade</span>
      <label>Max open risk % <input type="number" min="0" step="1" value="${s.maxOpen}" onchange="saveOptSetting('maxOpen',this.value)"></label>
      <label>Weekly stop % <input type="number" min="0" step="1" value="${s.weeklyStop}" onchange="saveOptSetting('weeklyStop',this.value)"></label>
      <span class="mute">Open now $${Math.round(openRisk()).toLocaleString()} of $${Math.round(s.account * s.maxOpen / 100).toLocaleString()} · pause after 3 losses in a row or a $${Math.round(s.account * s.weeklyStop / 100).toLocaleString()} losing week</span></div>
    <div class="tools">${filters.map(([id, label]) => `<button aria-pressed="${setupFilter === id}" class="${setupFilter === id ? 'on' : ''}" onclick="setupFilter='${id}';render()">${label}</button>`).join('')}</div>
    ${rows.length ? shown.map(({t, x}) => `<div class="put-row opt-row"><button class="link" onclick="go('${t}');setTimeout(()=>jumpStockSection('opt-setup'),50)">${esc(t)}</button>
      <span><span class="pill ${VERDICT_TONE[x.verdict]}">${esc(x.verdict)}</span> <b>${esc(x.bucket)}</b>${x.main ? ` · ${esc(x.main.name)} · ${esc(x.main.exp)} · lose at most ${money(x.main.maxLoss)} · ${x.main.size} contract${x.main.size === 1 ? '' : 's'}` : ''}
      <small>${esc(x.verdict === 'Setup ready' ? x.reason : x.why)}</small></span></div>`).join('')
      : '<p>Waiting for the first nightly run.</p>'}
    ${paperCard()}
  </section>`;
}
