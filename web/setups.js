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
    ${hourBlock(t, x)}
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

// ---------- Top box on each stock page: my trade, tonight's setup, payoff, paper trades, my view ----------
const DIR_VIEWS = ["Up", "Down", "Range", "Don't know"];
function myView(t){ return (store.get('dirView', {}) || {})[t] || null; }
function setView(t, v){
  const all = {...(store.get('dirView', {}) || {})};
  if (v) all[t] = v; else delete all[t];
  store.set('dirView', all); render();
}
// Journal trade -> option legs (side +1 buy / -1 sell). Shares have none.
function tradeLegs(x){
  if (x.kind === 'multi') return (x.legs || []).filter(q => +q.strike > 0).map(q => ({side:+q.side, type:q.type, strike:+q.strike}));
  const k = {call:[1,'C'], longput:[1,'P'], put:[-1,'P'], cc:[-1,'C']}[x.kind];
  return k && +x.strike > 0 ? [{side:k[0], type:k[1], strike:+x.strike}] : [];
}
// Profit or loss of 1 contract at expiry, at stock price s.
function payoffAt(legs, net, credit, s){
  const v = legs.reduce((a, q) => a + q.side * Math.max(0, q.type === 'C' ? s - q.strike : q.strike - s), 0);
  return (v + (credit ? net : -net)) * 100;
}
function payoffSvg(legs, net, credit, spot, id){
  if (!legs.length || !(net >= 0) || !(spot > 0)) return '';
  const ks = legs.map(q => q.strike), lo0 = Math.min(spot, ...ks), hi0 = Math.max(spot, ...ks), pad = Math.max((hi0 - lo0) * 0.6, spot * 0.08);
  const lo = lo0 - pad, hi = hi0 + pad, W = 360, H = 150, L = 46, R = 8, T = 10, B = 24, n = 120;
  const pts = Array.from({length: n + 1}, (_, i) => { const s = lo + (hi - lo) * i / n; return [s, payoffAt(legs, net, credit, s)]; });
  const ys = pts.map(p => p[1]), top = Math.max(...ys, 1), bot = Math.min(...ys, -1);
  const X = s => L + (s - lo) / (hi - lo) * (W - L - R), Y = v => T + (top - v) / (top - bot) * (H - T - B);
  const path = pts.map((p, i) => (i ? 'L' : 'M') + X(p[0]).toFixed(1) + ' ' + Y(p[1]).toFixed(1)).join('');
  const area = path + `L${X(hi).toFixed(1)} ${Y(0).toFixed(1)}L${X(lo).toFixed(1)} ${Y(0).toFixed(1)}Z`;
  const be = [];
  for (let i = 1; i < pts.length; i++) if ((pts[i-1][1] < 0) !== (pts[i][1] < 0)) {
    const [a, va] = pts[i-1], [b, vb] = pts[i]; be.push(a + (b - a) * (-va) / (vb - va));
  }
  const money = v => (v < 0 ? '−$' : '$') + Math.abs(Math.round(v)).toLocaleString();
  const calls = legs.filter(q => q.type === 'C').reduce((a, q) => a + q.side, 0);
  const big = v => Math.abs(v) > 50000 ? 'no limit' : money(v);
  const topTxt = calls > 0 ? 'no limit' : big(top), botTxt = calls < 0 ? 'no limit' : big(bot);
  const data = esc(JSON.stringify({legs, net, credit, lo, hi, L, R, W}));
  return `<figure class="payoff" data-pay="${data}">
    <svg viewBox="0 0 ${W} ${H}" role="img" aria-label="Profit or loss at expiry for 1 contract. Most profit ${topTxt}, most loss ${botTxt}${be.length ? ', break-even ' + be.map(b => '$' + f2(b)).join(' and ') : ''}.">
      <defs><clipPath id="up${id}"><rect x="0" y="0" width="${W}" height="${Y(0)}"/></clipPath><clipPath id="dn${id}"><rect x="0" y="${Y(0)}" width="${W}" height="${H}"/></clipPath></defs>
      <path d="${area}" class="pay-win" clip-path="url(#up${id})"/><path d="${area}" class="pay-loss" clip-path="url(#dn${id})"/>
      <line x1="${L}" x2="${W - R}" y1="${Y(0)}" y2="${Y(0)}" class="pay-zero"/>
      <path d="${path}" class="pay-line"/>
      <line x1="${X(spot)}" x2="${X(spot)}" y1="${T}" y2="${H - B}" class="pay-spot"/>
      <text x="${X(spot)}" y="${H - 8}" text-anchor="middle" class="pay-txt">now $${f2(spot)}</text>
      <text x="${L - 4}" y="${Y(top) + 4}" text-anchor="end" class="pay-txt">${topTxt}</text>
      <text x="${L - 4}" y="${Y(bot)}" text-anchor="end" class="pay-txt">${botTxt}</text>
      <text x="${L - 4}" y="${Y(0) + 4}" text-anchor="end" class="pay-txt">$0</text>
      <line class="pay-cross" x1="0" x2="0" y1="${T}" y2="${H - B}" visibility="hidden"/>
    </svg><figcaption class="pay-tip mute">At expiry, 1 contract. ${be.length ? 'Break-even ' + be.map(b => '$' + f2(b)).join(' / ') + '. ' : ''}Hover to see any price.</figcaption></figure>`;
}
document.addEventListener('pointermove', e => {
  const fig = e.target.closest?.('.payoff');
  if (!fig) return;
  const p = JSON.parse(fig.dataset.pay), svg = fig.querySelector('svg'), r = svg.getBoundingClientRect();
  const x = (e.clientX - r.left) / r.width * p.W;
  if (x < p.L || x > p.W - p.R) return;
  const s = p.lo + (x - p.L) / (p.W - p.L - p.R) * (p.hi - p.lo), v = payoffAt(p.legs, p.net, p.credit, s);
  const c = fig.querySelector('.pay-cross'); c.setAttribute('x1', x); c.setAttribute('x2', x); c.setAttribute('visibility', 'visible');
  fig.querySelector('.pay-tip').innerHTML = `If ${esc(fig.closest('[data-t]')?.dataset.t || 'the stock')} is <b>$${f2(s)}</b> at expiry: <b class="${v >= 0 ? 'good' : 'bad'}">${v >= 0 ? '+' : '−'}$${Math.abs(Math.round(v)).toLocaleString()}</b> per contract`;
});

// ---------- 1-hour chart: timing the entry only (the weekly and daily charts give the idea) ----------
// Levels come from the nightly run; the price is the live 15-minute quote when the market is open.
function hourTip(tm, px){
  if (!tm || !(px > 0)) return tm?.tip || '';
  const s = tm.sup, r = tm.res, near = tm.atr / 2;
  const m = z => z[0] === z[1] ? '$' + f2(z[0]) : '$' + f2(z[0]) + '–$' + f2(z[1]);
  const sn = tm.supN ? '1-hour support' : 'the 2-week low', rn = tm.resN ? '1-hour resistance' : 'the 2-week high';
  let t;
  if (tm.bucket === 'Up') t = px < s[0] - near ? `Fell below ${sn} ${m(s)}: wait for it to settle, then check the daily level`
    : px <= s[1] + near ? `At ${sn} ${m(s)}: a good spot to enter` : `Better entry on a dip to ${sn} ${m(s)} (${((px / s[1] - 1) * 100).toFixed(1)}% below now)`;
  else if (tm.bucket === 'Down') t = px > r[1] + near ? `Broke above ${rn} ${m(r)}: wait for it to settle, then check the daily level`
    : px >= r[0] - near ? `At ${rn} ${m(r)}: a good spot to enter` : `Better entry on a bounce to ${rn} ${m(r)} (${((r[0] / px - 1) * 100).toFixed(1)}% above now)`;
  else if (tm.bucket === 'Range') t = `1-hour support ${m(s)}, resistance ${m(r)}`;
  else return '';
  return t + (tm.clash ? '. ' + tm.clash : '');
}
function hourSvg(t, tm, px){
  const b = DATA[t]?.h1;
  if (!b?.c?.length || !tm) return '';
  const n = b.c.length, W = 372, H = 150, L = 4, R = 106, T = 8, B = 18;
  const vals = [...b.h, ...b.l, ...tm.sup, ...tm.res, px].filter(Number.isFinite);
  const top = Math.max(...vals), bot = Math.min(...vals), pad = (top - bot) * 0.04 || 1;
  const Y = v => T + (top + pad - v) / (top - bot + 2 * pad) * (H - T - B), step = (W - L - R) / n, X = i => L + step * (i + 0.5);
  const band = (z, cls, txt) => { const y1 = Y(z[1]), y2 = Y(z[0]);
    return `<rect x="${L}" width="${W - L - R}" y="${y1 - 1}" height="${Math.max(2, y2 - y1 + 2)}" class="${cls}"/>
      <text x="${W - R + 4}" y="${(y1 + y2) / 2 + 3}" class="pay-txt">${txt}</text>`; };
  const days = b.t.map((x, i) => [x.slice(0, 5), i]).filter(([d], i) => i === 0 || d !== b.t[i - 1].slice(0, 5));
  const candles = b.c.map((c, i) => { const up = c >= b.o[i], x = X(i), w = Math.max(1.5, step * 0.6);
    const y1 = Y(Math.max(c, b.o[i])), y2 = Y(Math.min(c, b.o[i]));
    return `<g class="${up ? 'h1-up' : 'h1-dn'}"><title>${esc(b.t[i])} · open $${f2(b.o[i])} high $${f2(b.h[i])} low $${f2(b.l[i])} close $${f2(c)}</title>
      <line x1="${x}" x2="${x}" y1="${Y(b.h[i])}" y2="${Y(b.l[i])}"/><rect x="${x - w / 2}" width="${w}" y="${y1}" height="${Math.max(1, y2 - y1)}"/></g>`; }).join('');
  const sName = tm.supN ? 'support' : '2-wk low', rName = tm.resN ? 'resistance' : '2-wk high';
  return `<figure class="payoff hour-chart">
    <svg viewBox="0 0 ${W} ${H}" role="img" aria-label="1-hour candles, last ${days.length} days. ${sName} $${f2(tm.sup[0])}, ${rName} $${f2(tm.res[1])}, now $${f2(px)}.">
      ${days.map(([d, i], k) => `<line x1="${X(i) - step / 2}" x2="${X(i) - step / 2}" y1="${T}" y2="${H - B}" class="h1-day"/>${k % 2 ? '' : `<text x="${X(i) - step / 2 + 2}" y="${H - 5}" class="pay-txt">${d.replace('-', '/')}</text>`}`).join('')}
      ${band(tm.sup, 'h1-sup', `${sName} $${f2(tm.sup[1])}`)}${band(tm.res, 'h1-res', `${rName} $${f2(tm.res[0])}`)}
      ${candles}
      <line x1="${L}" x2="${W - R}" y1="${Y(px)}" y2="${Y(px)}" class="pay-spot"/><text x="${W - R + 4}" y="${Y(px) + 3}" class="pay-txt h1-now">now $${f2(px)}</text>
    </svg><figcaption class="mute">1-hour candles, last ${days.length} trading days (to ${esc(tm.asof)}). Hover a candle for its prices.</figcaption></figure>`;
}
function hourBlock(t, x){
  const tm = x?.timing;
  if (!tm || x.bucket !== tm.bucket || !['Up', 'Down', 'Range'].includes(tm.bucket)) return '';
  const px = stockQuote(t).price;
  return `<div class="hour-block"><h3>Entry timing · 1-hour chart</h3>
    <p>${esc(hourTip(tm, px))}</p>${hourSvg(t, tm, px)}
    <small class="mute">The daily chart gives the idea; the 1-hour chart only helps pick a better entry price. Use a limit order at the mid price and skip the first 15 minutes after the open.</small></div>`;
}

function myTradesHtml(t){
  if (readJournal() === null) return '<p class="bad">Journal unavailable.</p>';
  const all = trades(), mine = all.map((x, i) => [x, i]).filter(([x]) => x.t === t && openTrade(x));
  const night = store.get('watchNow', null), seen = night?.alerts?.filter(a => a.t === t) || [];
  if (!mine.length) return `<p class="mute">No open trade in ${esc(t)}.</p>`;
  const px = DATA[t].c.at(-1);
  return mine.map(([x, i]) => {
    const r = position(x, i), legs = tradeLegs(x), net = tradeNumber(x.entry);
    const id = String(x.id || ['t','d','kind','strike','expiry'].map(k => x[k] ?? '').join('|')), al = seen.filter(a => a.id === id);
    const kind = x.kind === 'multi' ? (x.strategy || 'Spread') : KIND[x.kind];
    return `<div class="top-trade">
      <div><b>${esc(kind)}</b> · ${esc(x.qty)} × ${legs.map(q => (q.side > 0 ? 'buy ' : 'sell ') + '$' + q.strike + (q.type === 'C' ? 'C' : 'P')).join(' / ') || 'shares'}${x.expiry ? ' · ' + esc(x.expiry) : ''}
        · <span class="${tone(r.profit)}">${r.profit == null ? (r.share ? 'No price yet' : 'P/L needs a premium update') : gain(r.profit)}</span>
        <button type="button" class="link" onclick="go('journal');setTimeout(()=>editTrade(${i}),30)">Edit / close</button></div>
      ${al.length ? `<ul class="top-alerts">${al.map(a => `<li class="${a.urgent ? 'bad' : 'risk-attention'}">${a.urgent ? '⚠ ' : ''}${esc(a.text)}</li>`).join('')}</ul><small class="mute">Trade watcher · ${esc(night.asof)} close</small>` :
        r.flags.length ? `<div class="risk-attention">${esc(r.flags.join(' · '))}</div>` : '<div class="good">No exit rule hit.</div>'}
      ${legs.length && net > 0 ? payoffSvg(legs, net, creditTrade(x), px, 't' + i) : ''}
    </div>`;
  }).join('');
}
function paperFor(t){
  const rows = (store.get('paper', null)?.trades || []).filter(r => r.t === t);
  if (!rows.length) return `<p class="mute">No pretend trades in ${esc(t)} yet. One is saved each time it says "Setup ready".</p>`;
  const done = rows.filter(r => r.closed), sum = done.reduce((a, r) => a + (r.pnl || 0), 0), wins = done.filter(r => r.pnl > 0).length;
  return `<div class="mute">${done.length} closed (${wins} won) · ${gain(sum)} total · ${rows.length - done.length} open</div>
    <table class="top-paper"><tr><th>Opened</th><th>Trade</th><th>Result</th></tr>${[...rows].reverse().slice(0, 5).map(r =>
      `<tr><td>${esc(r.opened)}</td><td>${esc(r.name)}</td><td class="${tone(r.pnl)}">${r.closed ? gain(r.pnl) + ' · ' + esc(r.exitWhy) : 'open'}</td></tr>`).join('')}</table>`;
}
function topBox(t){
  const x = setupView(t), v = myView(t), app = x?.direction?.app || x?.bucket;
  const pending = v && x && v !== x.bucket;
  const verdict = !x ? null : v === "Don't know" ? 'Skip' : pending ? 'Wait' : x.verdict;
  const m = x?.main, px = DATA[t].c.at(-1);
  return `<section class="card top-box" id="top-box" data-t="${esc(t)}">
    <div class="top-grid">
      <div><h2>Options setup tonight</h2>
        ${!x ? '<p class="mute">Waiting for the first nightly run.</p>' : `
        <div class="opt-head"><span class="pill ${VERDICT_TONE[verdict]}">${esc(verdict)}</span> <b>${esc(v || x.bucket)}</b> · IV rank ${x.ivRank ?? '—'}</div>
        <p>${esc(pending ? (v === "Don't know" ? 'You chose "Don\'t know": no trade.' : `Your view is ${v}. Tonight's run (after the close) builds a trade for it.`) : verdict === 'Setup ready' ? x.reason : x.why)}</p>
        ${m && !pending ? `<div><b>${esc(m.name)}</b> · ${esc(legText(m))} · ${esc(m.exp)} · ${m.credit ? 'collect' : 'pay'} $${Math.round(m.net * 100)} · most you can lose ${money(m.maxLoss)}</div>
          ${payoffSvg(m.legs, m.net, m.credit, px, 's')}
          ${verdict === 'Setup ready' ? `<button class="primary" onclick="prefillTrade('${t}')">Save to journal</button>` : ''}` : ''}
        ${pending ? '' : hourBlock(t, x)}
        <button class="link" onclick="jumpStockSection('opt-setup')">All 9 checks and trade choices ↓</button>`}
        <div class="view-row"><small>Direction: the app reads <b>${esc(app || '—')}</b>. Do you disagree?</small>
          <div class="tools" role="group" aria-label="My direction for ${esc(t)}">${DIR_VIEWS.map(k =>
            `<button aria-pressed="${v === k}" class="${v === k ? 'on' : ''}" onclick="setView('${t}', ${v === k ? 'null' : `'${k.replace("'", "\\'")}'`})">${esc(k)}</button>`).join('')}
            ${v ? `<button onclick="setView('${t}', null)">Use the app's</button>` : ''}</div></div>
      </div>
      <div><h2>My trade in ${esc(t)}</h2>${myTradesHtml(t)}
        <h2>Pretend trades (paper log)</h2>${paperFor(t)}</div>
    </div></section>`;
}
