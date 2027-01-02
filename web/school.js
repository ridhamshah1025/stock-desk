// Learn: every lesson is something to play with. Candles replay step by step, option curves move,
// company numbers slide. Lesson data lives in school-charts.js, school-options.js and school-money.js.
const School = (() => {
  const $id = id => document.getElementById(id);
  const safe = s => String(s ?? '').replace(/[&<>"']/g, c => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
  const slug = s => s.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '');
  const col = c => `var(--${c || 'mute'})`;
  const usd = (v, d = 0) => (v < -.004 ? '−$' : '$') + Math.abs(v).toLocaleString('en-US', {minimumFractionDigits:d, maximumFractionDigits:d});
  const sign = v => (Math.round(v) > 0 ? '+' : '') + usd(Math.round(v));
  const clamp = (v, a, b) => Math.min(b, Math.max(a, v));

  // ---------- made-up candles that always repeat the same way ----------
  function rng(text){
    let a = [...text].reduce((h, c) => Math.imul(h, 31) + c.charCodeAt(0) | 0, 7);
    return () => { a = a + 0x6D2B79F5 | 0; let t = Math.imul(a ^ a >>> 15, 1 | a); t = t + Math.imul(t ^ t >>> 7, 61 | t) ^ t; return ((t ^ t >>> 14) >>> 0) / 4294967296; };
  }
  const points = path => path.trim().split(/\s+/).map(p => p.split(':').map(Number));
  // "0:92 10:70" = candle 0 is near 92 and candle 10 turns exactly at 70. Turning points are exact highs and lows.
  function grow(path, seed, unit, fixed = {}){
    const pts = points(path), r = rng(seed), n = pts.at(-1)[0] + 1, out = [];
    if (!unit) unit = pts.reduce((a, p, k) => k ? a + Math.abs(p[1] - pts[k-1][1]) : 0, 0) / (n - 1);
    const kind = pts.map(([, p], k) => { const a = pts[k-1]?.[1], b = pts[k+1]?.[1]; return a == null || b == null ? '' : a < p && b < p ? 'h' : a > p && b > p ? 'l' : ''; });
    const wob = unit * .45;
    for (let i = 0, k = 0; i < n; i++){
      while (k < pts.length - 2 && i >= pts[k+1][0]) k++;
      const [ia, pa] = pts[k], [ib, pb] = pts[k+1], at = i === ia ? k : i === ib ? k + 1 : -1;
      let top = Infinity, low = -Infinity;
      for (const q of [k, k + 1]) { if (kind[q] === 'h') top = pts[q][1] - unit * .06; if (kind[q] === 'l') low = pts[q][1] + unit * .06; }
      const o = i ? out[i-1][3] : pa;
      let c = pa + (pb - pa) * (i - ia) / (ib - ia || 1) + (at < 0 ? (r() - .5) * 2 * wob : 0), h, l;
      if (at >= 0 && kind[at]) c = pts[at][1] + (kind[at] === 'h' ? -1 : 1) * unit * .35;
      c = clamp(c, low, top);
      h = Math.max(o, c) + (r() * .8 + .08) * wob; l = Math.min(o, c) - (r() * .8 + .08) * wob;
      if (at >= 0 && kind[at] === 'h') h = pts[at][1]; else h = Math.max(Math.min(h, top), o, c);
      if (at >= 0 && kind[at] === 'l') l = pts[at][1]; else l = Math.min(Math.max(l, low), o, c);
      out.push([o, h, l, c]);
      if (fixed[i]) out[i] = [...fixed[i]];
    }
    return {bars:out, unit};
  }
  const volumes = (bars, unit, seed, spikes = {}) => { const r = rng(seed + 'v'); return bars.map(([o,,, c], i) => (spikes[i] || 0) || .35 + r() * .35 + Math.min(.5, Math.abs(c - o) / unit * .12)); };
  const ema = (c, n) => { const k = 2 / (n + 1); let e = c[0]; return c.map((v, i) => e = i ? v * k + e * (1 - k) : v); };
  const sma = (c, n) => c.map((_, i) => i + 1 < n ? null : c.slice(i - n + 1, i + 1).reduce((a, b) => a + b, 0) / n);
  function rsi(c, n = 14){
    let up = 0, dn = 0;
    return c.map((v, i) => {
      if (!i) return null;
      const d = v - c[i-1], u = Math.max(d, 0), w = Math.max(-d, 0);
      if (i <= n){ up += u / n; dn += w / n; if (i < n) return null; } else { up = (up * (n - 1) + u) / n; dn = (dn * (n - 1) + w) / n; }
      return dn ? 100 - 100 / (1 + up / dn) : 100;
    });
  }

  // ---------- turn a lesson into candles, overlays and steps ----------
  const cache = new Map();
  function scene(L, fail = false){
    const id = L.id + (fail ? '!' : '');
    if (cache.has(id)) return cache.get(id);
    let bars, unit, steps = L.s || [], split = 1e9;
    if (L.bars){                                                  // candle pattern: lead-in, the pattern, what follows
      const lead = L.lead === 'up' ? -1 : 1, up = L.side === 'dn' ? -1 : 1, go = L.side === 'no' ? 1 : up;
      const a = grow(`0:${100 + lead * 11} 3:${100 + lead * 7} 5:${100 + lead * 8.6} 9:100`, L.id, 1.4), k = a.bars.length, z = a.bars[k-1][3];
      bars = [...a.bars, ...L.bars.map(b => b.map(v => z + v))]; unit = 1.4;
      const last = bars.at(-1)[3], ext = L.bars.map(b => z + (go > 0 ? b[2] : b[1])), stop = go > 0 ? Math.min(...ext) : Math.max(...ext);
      const edge = go > 0 ? Math.max(...bars.slice(k).map(q => q[1])) : Math.min(...bars.slice(k).map(q => q[2])), ent = edge + go * .2, st = stop - go * .3, aim = ent + (ent - st) * (L.bars.length > 2 ? 1.2 : 1.5);
      const move = fail ? [[4, stop - last - go * 1], [9, stop - last - go * 7]] : [[3, ent - last + go * 1.6], [5, ent - last + go * .4], [10, aim - last + go * 1.2]];
      const b = grow(`0:${last} ` + move.map(([i, d]) => `${i}:${last + d}`).join(' '), L.id + 'z' + fail, 1.4);
      bars = [...bars, ...b.bars.slice(1)];
      const e = k + L.bars.length - 1;
      steps = [[k - 1, L.lead === 'up' ? 'Price has been going up. This shape only matters after a move.' : 'Price has been falling. This shape only matters after a move.'],
        ...(L.bars.length > 1 ? [[e - 1, L.mid || 'The first part is here. Wait. The shape is not complete.']] : []), [e, L.w],
        [bars.length - 1, fail ? `Price closed past the other side of the shape, so the idea was wrong. A small planned loss.` : L.side === 'no' ? 'This time price went up. It could go down just as easily. Let the next candle decide.' : `The next candles went ${go > 0 ? 'up' : 'down'}. ${L.y}`]];
      const res = {bars, unit, steps, marks:[['T', e, go > 0 ? 'l' : 'h', L.name, L.side === 'no' ? 'gold' : go > 0 ? 'up' : 'dn']], zone:[k, e], trade:L.side === 'no' ? null : [e, ent, st, aim], hide:0, split:e};
      cache.set(id, res); return res;
    }
    const main = grow(L.p, L.id, L.unit, L.x);
    bars = main.bars; unit = main.unit;
    if (L.f){
      split = L.f[0];
      if (fail){
        const b = grow(`${split}:${bars[split][3]} ${L.f[1]}`, L.id + 'f', unit, L.f[3]);   // indexes stay absolute
        bars = [...bars.slice(0, split + 1), ...b.bars.slice(split + 1)];
        steps = [...steps.filter(([i]) => typeof i === 'string' || i <= split), [bars.length - 1, L.f[2]]];
      }
    }
    const close = bars.map(b => b[3]), hide = L.hide || 0, e8 = ema(close, 8), e21 = ema(close, 21);
    const cross = {up:[], dn:[]};
    close.forEach((_, i) => { if (i > hide && (e8[i] > e21[i]) !== (e8[i-1] > e21[i-1])) cross[e8[i] > e21[i] ? 'up' : 'dn'].push(i); });
    const at = v => typeof v === 'string' ? cross[v.slice(0, 2)][+v.slice(2) - 1] ?? null : v;
    steps = steps.map(([i, t]) => [at(i), t]).filter(([i]) => i != null).sort((a, b) => a[0] - b[0]);
    const res = {bars, unit, steps, marks:(L.m || []).map(m => m[0] === 'T' ? ['T', at(m[1]), ...m.slice(2)] : m).filter(m => m[1] != null), trade:fail && L.t && split < L.t[0] ? null : L.t || null, noTrade:fail && L.t && split < L.t[0], hide, split,
      vol:L.vol ? volumes(bars, unit, L.id, L.vol) : null, e8, e21, rsi:L.panel === 'rsi' ? rsi(close) : null, close};
    if (L.ov?.includes('bb')){ const m = sma(close, 20); res.bb = m.map((v, i) => { if (v == null) return null; const w = close.slice(i - 19, i + 1), sd = Math.sqrt(w.reduce((a, q) => a + (q - v) ** 2, 0) / 20); return [v + 2 * sd, v, v - 2 * sd]; }); }
    if (L.panel === 'macd'){ const a = ema(close, 12), b = ema(close, 26), d = a.map((v, i) => v - b[i]), g = ema(d, 9); res.macd = d.map((v, i) => [v, g[i]]); }
    cache.set(id, res); return res;
  }
  const priceOf = (sc, p) => typeof p === 'string' ? sc.bars[+p.slice(1)][{o:0,h:1,l:2,c:3}[p[0]]] : p;

  // ---------- draw candles as SVG ----------
  // o: {n: candles shown, W, H, mini, marks, trade, user: price the user tapped, answer}
  function draw(sc, o){
    const {W, mini} = o, hide = sc.hide || 0, total = Math.max(sc.bars.length, o.total || 0) - hide, n = Math.min(o.n ?? sc.bars.length, sc.bars.length);
    const ph = mini ? 0 : sc.rsi || sc.macd ? 78 : 0, vh = mini || !sc.vol ? 0 : 42, H = o.H, top = mini ? 4 : 20, bottom = H - ph - vh - (mini ? 4 : 18), padR = mini ? 4 : o.trade && (sc.trade || o.gutter) ? 98 : sc.ov?.includes?.('e') || sc.rsi ? 34 : 12;
    const all = [...sc.bars.slice(hide), ...(o.also || []).slice(hide)], ps = [];
    if (!mini || o.marks) for (const m of sc.marks || []){ if (m[0] === 'H') ps.push(priceOf(sc, m[1])); if (m[0] === 'L') ps.push(priceOf(sc, m[2]), priceOf(sc, m[4])); if (m[0] === 'B') ps.push(priceOf(sc, m[2]), priceOf(sc, m[4])); if (m[0] === 'C') ps.push(...points(m[1]).map(q => q[1])); }
    if (sc.trade && !mini) ps.push(...sc.trade.slice(1));
    let lo = Math.min(...all.map(b => b[2]), ...ps), hi = Math.max(...all.map(b => b[1]), ...ps); const pad = (hi - lo) * (mini ? .04 : .09); lo -= pad; hi += pad;
    const step = (W - 6 - padR) / total, X = i => 6 + (i - hide + .5) * step, Y = p => top + (hi - p) / (hi - lo) * (bottom - top), w = clamp(step * .62, 1.6, 13);
    const last = n - 1, seen = i => i <= last, right = W - padR, edge = W - (mini ? 4 : 8);
    let s = '', tags = '';
    const text = (x, y, t, c = 'ink', a = 'middle', b = 600) => `<text x="${x.toFixed(1)}" y="${y.toFixed(1)}" text-anchor="${a}" style="fill:${col(c)};font-weight:${b}" class="halo">${safe(t)}</text>`;
    const wide = t => String(t).length * 6.4, used = [];
    // Put a label where no other label is. dir: 1 moves it down, -1 up.
    const place = (x, y, t, c, a = 'middle', dir = 1) => { const w = wide(t), l = a === 'start' ? x : a === 'end' ? x - w : x - w / 2; for (let i = 0; i < 6 && used.some(u => l < u[0] + u[2] + 4 && l + w + 4 > u[0] && Math.abs(y - u[1]) < 13); i++) y += 14 * dir; used.push([l, y, w]); return text(x, clamp(y, 12, H - 4), t, c, a); };
    if (sc.zone && o.marks !== false && seen(sc.zone[1])) s += `<rect x="${X(sc.zone[0]) - step * .55}" y="${top - 4}" width="${(sc.zone[1] - sc.zone[0] + 1.1) * step}" height="${bottom - top + 8}" rx="6" fill="${col('blue')}" opacity=".1"/>`;
    if (o.marks !== false) for (const m of sc.marks || []){
      if (m[0] === 'B'){ const [, i1, a, i2, b, t, c, show] = m; if (!seen(show ?? i1)) continue;
        const p = priceOf(sc, a), q = priceOf(sc, b), x1 = X(i1) - step / 2, x2 = i2 ? Math.min(X(i2) + step / 2, right) : right, y1 = Y(Math.max(p, q)), y2 = Y(Math.min(p, q));
        s += `<rect x="${x1}" y="${y1}" width="${Math.max(4, x2 - x1)}" height="${Math.max(2, y2 - y1)}" fill="${col(c)}" opacity=".17"/>`;
        if (!mini && t) tags += place(clamp((x1 + x2) / 2, wide(t) / 2 + 4, right - wide(t) / 2), y2 - y1 > 17 ? (y1 + y2) / 2 + 4 : y2 + 14, t, c); }
      if (m[0] === 'H'){ const [, p0, i1, t, c, show] = m; if (!seen(show ?? i1)) continue; const p = priceOf(sc, p0);
        s += `<line x1="${X(i1)}" x2="${right}" y1="${Y(p)}" y2="${Y(p)}" stroke="${col(c)}" stroke-width="1.6" stroke-dasharray="6 4"/>`; if (!mini && t){ const b = sc.bars[Math.round(i1)], under = b && Math.abs(b[2] - p) < Math.abs(b[1] - p), x = Math.min(X(i1) + (i1 ? 4 : 0), right - wide(t)); tags += place(Math.max(8, x), Y(p) + (under ? 15 : -7), t, c, 'start', under ? 1 : -1); } }
      if (m[0] === 'L'){ const [, i1, a, i2, b, t, c, show] = m; if (!seen(show ?? i2)) continue; const p = priceOf(sc, a), q = priceOf(sc, b);
        s += `<line x1="${X(i1)}" y1="${Y(p)}" x2="${X(i2)}" y2="${Y(q)}" stroke="${col(c)}" stroke-width="2"/>`; if (!mini && t) tags += place(clamp(X(i2), wide(t) / 2, right - wide(t) / 2), Y(q) + (q >= p ? -9 : 16), t, c, 'middle', q >= p ? -1 : 1); }
      if (m[0] === 'C'){ const [, path, t, c] = m, pts = points(path), line = []; for (let i = hide; i <= last; i++){ const k = Math.max(0, pts.findIndex((q, j) => j === pts.length - 2 || pts[j+1][0] >= i)), [ia, pa] = pts[k], [ib, pb] = pts[k+1], w = ib - ia, f = clamp((i - ia) / w, 0, 1), sl = j => { const u = pts[Math.max(0, j - 1)], v = pts[Math.min(pts.length - 1, j + 1)]; return (v[1] - u[1]) / (v[0] - u[0]); }, a2 = f * f, a3 = a2 * f; line.push([X(i), Y((2 * a3 - 3 * a2 + 1) * pa + (a3 - 2 * a2 + f) * w * sl(k) + (3 * a2 - 2 * a3) * pb + (a3 - a2) * w * sl(k + 1))]); }
        if (line.length > 1){ s += `<polyline points="${line.map(q => q.map(v => v.toFixed(1)).join(',')).join(' ')}" fill="none" stroke="${col(c)}" stroke-width="2"/>`; if (!mini) tags += place(clamp(line.at(-1)[0], wide(t), right), line.at(-1)[1] - 8, t, c, 'end', -1); } }
    }
    const curve = (v, c, t, dash = '') => { const q = []; for (let i = hide; i <= last; i++) if (v[i] != null) q.push(X(i).toFixed(1) + ',' + Y(v[i]).toFixed(1)); if (q.length < 2) return; s += `<polyline points="${q.join(' ')}" fill="none" stroke="${col(c)}" stroke-width="${mini ? 1.4 : 2}" ${dash}/>`; if (!mini && t){ const [x, y] = q.at(-1).split(',').map(Number); tags += text(Math.min(x + 4, right), y - 5, t, c, x + wide(t) > right ? 'end' : 'start'); } };
    if (sc.ov?.includes?.('e') || o.ema) { curve(sc.e21, 'gold', '21'); curve(sc.e8, 'blue', '8'); }
    if (sc.bb) { curve(sc.bb.map(b => b?.[0]), 'grey', 'upper band'); curve(sc.bb.map(b => b?.[1]), 'gold', ''); curve(sc.bb.map(b => b?.[2]), 'grey', ''); }
    for (let i = hide; i <= last; i++){ const [op, h, l, c] = sc.bars[i], g = c >= op, f = g ? 'up' : 'dn', x = X(i);
      s += `<line x1="${x.toFixed(1)}" x2="${x.toFixed(1)}" y1="${Y(h).toFixed(1)}" y2="${Y(l).toFixed(1)}" stroke="${col(f)}" stroke-width="${mini ? 1 : 1.4}"/><rect x="${(x - w / 2).toFixed(1)}" y="${Y(Math.max(op, c)).toFixed(1)}" width="${w.toFixed(1)}" height="${Math.max(1.4, Math.abs(Y(op) - Y(c))).toFixed(1)}" fill="${col(f)}" rx="1"/>`; }
    if (o.marks !== false && !mini){ for (const m of sc.marks || []) if (m[0] === 'T'){ const [, i, side, t, c] = m; if (!seen(i) || i < hide) continue; const x = clamp(X(i), wide(t) / 2 + 2, right - wide(t) / 2); const span = Math.ceil(wide(t) / 2 / step), near = sc.bars.slice(Math.max(hide, i - span), Math.min(last, i + span) + 1), far = side === 'h' ? Math.max(...near.map(b => b[1])) : Math.min(...near.map(b => b[2])), own = sc.bars[i][side === 'h' ? 1 : 2], lim = 34 * (hi - lo) / (bottom - top); let y = side === 'h' ? Y(Math.min(far, own + lim)) - 8 : Y(Math.max(far, own - lim)) + 16;
        tags += place(x, y, t, c || 'ink', 'middle', side === 'h' ? -1 : 1); } }
    if (sc.trade && o.trade && last >= sc.trade[0]){ const [i, e, st, g] = sc.trade, x = X(i), long = g > e;
      s += `<rect x="${x}" y="${Math.min(Y(e), Y(g))}" width="${right - x}" height="${Math.abs(Y(e) - Y(g))}" fill="${col('up')}" opacity=".09"/><rect x="${x}" y="${Math.min(Y(e), Y(st))}" width="${right - x}" height="${Math.abs(Y(e) - Y(st))}" fill="${col('dn')}" opacity=".11"/>`;
      const rows = [[g, 'Target', 'up'], [e, long ? 'Buy' : 'Sell', 'blue'], [st, 'Stop', 'dn']].map(q => [...q, Y(q[0])]).sort((a, b) => a[3] - b[3]); rows[1][4] = rows[1][3]; rows[0][4] = Math.min(rows[0][3], rows[1][3] - 15); rows[2][4] = Math.max(rows[2][3], rows[1][3] + 15);
      for (const [p, t, c, y, ly] of rows){ s += `<line x1="${x}" x2="${right + 4}" y1="${y}" y2="${y}" stroke="${col(c)}" stroke-width="1.6"/>`; tags += text(right + 7, ly + 4, `${t} $${p.toFixed(p % 1 ? 2 : 0)}`, c, 'start'); } }
    if (o.user != null){ s += `<line x1="0" x2="${right}" y1="${Y(o.user)}" y2="${Y(o.user)}" stroke="${col('ink')}" stroke-width="2"/>`; tags += text(8, Y(o.user) - 6, 'Your stop $' + o.user.toFixed(2), 'ink', 'start', 700); }
    if (vh){ const y0 = H - ph - 14, mx = Math.max(...sc.vol); s += `<line x1="6" x2="${right}" y1="${y0}" y2="${y0}" stroke="${col('line')}"/>`; for (let i = hide; i <= last; i++) s += `<rect x="${(X(i) - w / 2).toFixed(1)}" y="${(y0 - sc.vol[i] / mx * (vh - 8)).toFixed(1)}" width="${w.toFixed(1)}" height="${(sc.vol[i] / mx * (vh - 8)).toFixed(1)}" fill="${col(sc.bars[i][3] >= sc.bars[i][0] ? 'up' : 'dn')}" opacity=".55"/>`; tags += text(8, y0 - vh + 14, 'Volume', 'mute', 'start', 500); }
    if (sc.rsi && ph){ const y = v => H - 8 - v / 100 * (ph - 16), pt = []; for (const v of [30, 70]) s += `<line x1="6" x2="${right}" y1="${y(v)}" y2="${y(v)}" stroke="${col('line')}"/>` + text(edge, y(v) + 4, v, 'mute', 'end', 500);
      for (let i = hide; i <= last; i++) if (sc.rsi[i] != null) pt.push(X(i).toFixed(1) + ',' + y(sc.rsi[i]).toFixed(1));
      s += `<polyline points="${pt.join(' ')}" fill="none" stroke="${col('blue')}" stroke-width="2"/>`; tags += text(8, y(100) + 4, 'RSI ' + (sc.rsi[last] == null ? '' : Math.round(sc.rsi[last])), 'blue', 'start');
      if (o.marks !== false) for (const m of sc.marks || []) if (m[0] === 'R' && seen(m[2])) s += `<line x1="${X(m[1])}" y1="${y(sc.rsi[m[1]])}" x2="${X(m[2])}" y2="${y(sc.rsi[m[2]])}" stroke="${col(m[3])}" stroke-width="2.4"/>`; }
    if (sc.macd && ph){ const v = sc.macd.slice(hide), mx = Math.max(...v.flat().map(Math.abs)), y = q => H - ph / 2 - 4 - q / mx * (ph / 2 - 8); s += `<line x1="6" x2="${right}" y1="${y(0)}" y2="${y(0)}" stroke="${col('line')}"/>`;
      for (const [k, c] of [[1, 'gold'], [0, 'blue']]) s += `<polyline points="${sc.macd.slice(0, n).map((q, i) => i < hide ? '' : X(i).toFixed(1) + ',' + y(q[k]).toFixed(1)).join(' ')}" fill="none" stroke="${col(c)}" stroke-width="2"/>`; tags += text(8, H - ph + 10, 'MACD (blue) and its signal line (gold)', 'mute', 'start', 500); }
    return {svg:`<svg viewBox="0 0 ${W} ${H}" width="${W}" height="${H}" ${mini ? 'aria-hidden="true"' : `role="img" aria-label="${safe(o.label || 'Candle chart')}"`}>${s}${tags}</svg>`, price:py => hi - (py - top) / (bottom - top) * (hi - lo)};
  }

  // ---------- lessons and groups ----------
  let ALL = [], BY = {};
  function load(){
    if (ALL.length) return;
    const add = (g, kind, list) => list.forEach(L => ALL.push({...L, g, kind:L.kind || kind, id:L.id || slug(L.name)}));
    for (const [g, list] of Object.entries(CHART_LESSONS)) add(g, 'scene', list);
    for (const [g, list] of Object.entries(OPTION_SCHOOL)) add(g, g === 'optplans' ? 'option' : 'lab', list);
    for (const [g, list] of Object.entries(MONEY_LESSONS)) add(g, 'calc', list);
    const order = SCHOOL_GROUPS.map(g => g.id);
    ALL.sort((a, b) => order.indexOf(a.g) - order.indexOf(b.g));
    for (const L of ALL){ if (BY[L.id]) console.error('Two lessons share the id', L.id); BY[L.id] = L; }
  }
  const group = id => SCHOOL_GROUPS.find(g => g.id === id);
  const inGroup = id => ALL.filter(L => L.g === id);
  const saved = () => ({done:{}, right:0, asked:0, game:[0, 0], ...(store.get('school', {}) || {})});
  const isDone = id => !!saved().done[id];
  function finish(id){ const s = saved(); if (s.done[id]) return; s.done[id] = 1; store.set('school', s); const el = $id('sc-done'); if (el) el.innerHTML = doneHtml(id); }
  const doneHtml = id => isDone(id) ? '<span class="good">✓ Learned</span>' : `<button onclick="School.mark('${id}')">I got it</button>`;
  const open = id => `onclick="go('learn:${id}')"`;
  const has = key => { load(); const id = key.slice(6); return !!(BY[id] || group(id) || ['words', 'game', 'quiz'].includes(id)); };
  const title = key => { load(); const id = key.slice(6); return BY[id]?.name || group(id)?.name || {words:'Words', game:'Chart game', quiz:'Quiz'}[id] || 'Learn'; };

  function mini(L){
    if (L.kind === 'option') return `<div class="sc-mini">${payMini(L)}</div>`;
    if (L.p || L.bars){ const sc = {...scene(L), ov:L.ov || []}; return `<div class="sc-mini">${draw(sc, {W:150, H:74, mini:true, marks:true}).svg}</div>`; }
    return `<div class="sc-mini sc-word">${safe(L.icon || L.name.split(' ')[0])}</div>`;
  }
  const card = L => `<button class="sc-card" ${open(L.id)}>${mini(L)}<span><b>${safe(L.name)}</b>${isDone(L.id) ? '<i class="good" aria-label="learned">✓</i>' : ''}<small>${L.side ? sideWord(L) : safe(L.sub || '')}</small></span></button>`;
  const sideWord = L => L.side === 'up' ? '<em class="good">▲ leans up</em>' : L.side === 'dn' ? '<em class="bad">▼ leans down</em>' : '<em class="mid">◆ either way</em>';

  function home(){
    load();
    const s = saved(), done = ALL.filter(L => s.done[L.id]).length, next = ALL.find(L => !s.done[L.id]);
    const mine = trades().find(x => openTrade(x) && x.kind !== 'shares'), plan = mine && BY[slug({call:'Long call', longput:'Long put', put:'Cash-secured put', cc:'Covered call'}[mine.kind] || mine.strategy || '')];
    return `<section class="col full school"><h1>Learn</h1>
      <input class="field sc-find" type="search" placeholder="Find any word, shape or strategy" aria-label="Find a lesson or word" oninput="School.find(this.value)"><div id="sc-found" hidden></div>
      <div id="sc-home">
      ${next ? `<div class="card answer blue"><small>${done ? `${done} of ${ALL.length} learned` : 'Start here'}</small><h2>${safe(next.name)}</h2><p>${safe(next.w || next.sub || '')}</p><button class="primary" ${open(next.id)}>${done ? 'Next lesson' : 'Start'} · 1 minute</button></div>` : '<div class="card answer good-edge"><h2>You finished every lesson</h2><p>Play the chart game to stay sharp.</p></div>'}
      <button class="row-link" onclick="meanOpen('home')"><span><b>What does this mean?</b><small>Every page of the site with arrows and examples</small></span><span>→</span></button>
      <button class="row-link" onclick="go('explain')"><span><b>What it all means</b><small>Every number the app shows for a stock, with pictures</small></span><span>→</span></button>
      ${plan ? `<button class="row-link" ${open(plan.id)}><span><b>For your open ${safe(mine.t)} trade</b><small>${safe(plan.name)}: see how it makes and loses money</small></span><span>→</span></button>` : ''}
      ${SCHOOL_SHELVES.map(([name, ids]) => `<h2>${name}</h2><div class="sc-shelf">${ids.map(id => { const g = group(id), list = inGroup(id), n = list.filter(L => s.done[L.id]).length;
        return `<button class="sc-topic" ${open(id)}><b>${g.name}</b><small>${g.q}</small><span class="sc-bar"><i style="width:${n / list.length * 100}%"></i></span><small>${n} of ${list.length}</small></button>`; }).join('')}</div>`).join('')}
      <h2>Practice</h2><div class="sc-shelf">
        <button class="sc-topic" ${open('game')}><b>Chart game</b><small>Real past charts from your list. Up or down?</small><small>${s.game[1] ? `${s.game[0]} of ${s.game[1]} right` : 'Not played yet'}</small></button>
        <button class="sc-topic" ${open('quiz')}><b>Name the shape</b><small>10 quick pictures</small><small>${s.asked ? `${s.right} of ${s.asked} right` : 'Not played yet'}</small></button>
        <button class="sc-topic" ${open('words')}><b>All words</b><small>${WORDS.length} short meanings</small></button></div>
      <h2>More</h2>${checklists()}${studyGuide()}
      <p class="note">All lesson charts are made up, so the idea is easy to see. The chart game and "on your list" use real prices.</p></div></section>`;
  }
  function find(q){
    q = q.trim().toLowerCase(); const box = $id('sc-found'); box.hidden = !q; $id('sc-home').hidden = !!q; if (!q) return;
    const score = t => t === q ? 0 : t.startsWith(q) ? 1 : t.includes(' ' + q) ? 2 : t.includes(q) ? 3 : 9;
    const ls = ALL.map(L => [Math.min(score(L.name.toLowerCase()), score((L.aka || '').toLowerCase())), L]).filter(r => r[0] < 9).sort((a, b) => a[0] - b[0]).slice(0, 12).map(r => r[1]);
    const ws = WORDS.map(w => [score(w[0].toLowerCase()), w]).filter(r => r[0] < 9).sort((a, b) => a[0] - b[0]).slice(0, 10).map(r => r[1]);
    box.innerHTML = (ls.length ? `<h2>Lessons</h2><div class="sc-grid">${ls.map(card).join('')}</div>` : '') + (ws.length ? `<h2>Words</h2>${ws.map(word).join('')}` : '') || '<p class="mute">Nothing found. Try one short word, like "flag" or "delta".</p>';
  }
  const word = ([w, m, id]) => `<div class="sc-def"><b>${safe(w)}</b><span>${safe(m)}${id && BY[id] ? ` <button class="link" ${open(id)}>See it →</button>` : ''}</span></div>`;

  function topic(g){
    const list = inGroup(g.id), parts = g.parts ? g.parts.map(([n, f]) => [n, list.filter(f)]) : [['', list]];
    return `<section class="col full school"><button class="back" onclick="go('guide')">← Learn</button><h1>${g.name}</h1><p class="lead">${g.about}</p>
      ${g.proof ? `<div class="card sc-proof"><b>Does it work?</b> ${g.proof}</div>` : ''}
      ${parts.map(([n, ls]) => ls.length ? `${n ? `<h2>${n}</h2>` : ''}<div class="sc-grid">${ls.map(card).join('')}</div>` : '').join('')}</section>`;
  }

  // ---------- one lesson ----------
  let S = {};
  function page(key){
    load(); const id = key.slice(6), g = group(id), L = BY[id];
    if (g) return topic(g);
    if (id === 'words') return wordsPage();
    if (id === 'game') return gamePage();
    if (id === 'quiz') return quizPage();
    if (S.id !== id) S = {id, fail:false, step:0, n:0};
    const list = inGroup(L.g), k = list.indexOf(L), next = list[k + 1] || ALL[ALL.indexOf(L) + 1], G = group(L.g);
    return `<section class="col school"><button class="back" onclick="go('learn:${L.g}')">← ${G.name}</button>
      <div class="sc-head"><h1>${safe(L.name)}</h1><span id="sc-done">${doneHtml(id)}</span></div>
      <p class="lead">${safe(L.bars ? L.w : L.lead0 || L.w || '')}</p>${L.side && L.kind === 'scene' ? `<p>${sideWord(L)}</p>` : ''}
      <div id="sc-play">${L.kind === 'scene' ? scenePage(L) : L.kind === 'option' ? optionPage(L) : L.kind === 'calc' ? calcPage(L) : LABS[L.lab].html(L)}</div>
      ${L.more ? `<div class="card sc-more">${L.more}</div>` : ''}
      ${L.kind === 'scene' && (L.proof || G.proof) ? `<div class="card sc-proof"><b>Does it work?</b> ${L.proof || G.proof}</div>` : ''}
      ${onList(L)}
      ${next ? `<button class="row-link" ${open(next.id)}><span><small>Next lesson</small><b>${safe(next.name)}</b></span><span>→</span></button>` : ''}
      ${L.link ? `<p class="note">Idea from <a href="${L.link[1]}" target="_blank" rel="noopener noreferrer">${L.link[0]} ↗</a>, in our own words.</p>` : ''}</section>`;
  }
  function rules(L){
    const up = L.side !== 'dn', c = L.bars;
    const go = L.go || (c ? `The next candle closes ${up ? 'above the top' : 'under the bottom'} of the shape` : `A candle closes ${up ? 'above' : 'under'} the line, with more volume than normal`);
    const out = L.out || (c ? `A close ${up ? 'under the bottom' : 'above the top'} of the shape` : `A close back ${up ? 'under' : 'above'} the line`);
    const aim = L.aim || (c ? `The next ${up ? 'resistance' : 'support'}, or 2 times what you risk` : 'The height of the shape, added from the line');
    return `<div class="sc-rules"><div><small>${up ? 'Buy when' : 'It is weak when'}</small>${go}</div><div><small>Wrong if</small>${out}</div><div><small>Aim for</small>${aim}</div></div>`;
  }
  function scenePage(L){
    const f = !!(L.f || L.bars);
    return `<div class="card sc-stage"><div id="sc-chart"></div><p id="sc-say" aria-live="polite"></p>
      <input type="range" id="sc-scrub" min="1" aria-label="Move through the candles" oninput="School.scrub(+this.value)">
      <div class="sc-keys"><button onclick="School.step(-1)" aria-label="Step back">←</button><button class="primary" id="sc-next" onclick="School.step(1)">Next</button><button onclick="School.play()" id="sc-auto">Play</button></div>
      ${f ? `<div class="sc-ends" role="group" aria-label="Choose the ending"><button onclick="School.ending(false)">When it works</button><button onclick="School.ending(true)">When it fails</button></div>` : ''}</div>
      ${L.side && L.side !== 'no' ? rules(L) : ''}
      <div class="card" id="sc-try"></div>`;
  }
  let timer;
  function paint(){
    const L = BY[S.id], box = $id('sc-chart'); if (!box || !L) return;
    const sc = {...scene(L, S.fail), ov:L.ov || []}, other = L.f || L.bars ? scene(L, !S.fail).bars : null, n = clamp(S.n, (sc.hide || 0) + 1, sc.bars.length), W = box.clientWidth || 600;
    box.innerHTML = draw(sc, {W, H:(W < 500 ? 268 : 330) + (sc.rsi || sc.macd ? 60 : 0) + (sc.vol ? 24 : 0), n, total:other?.length, also:other, trade:true, gutter:!!L.t || !!(L.bars && L.side !== 'no'), label:`${L.name}, example chart`}).svg;
    const k = sc.steps.findLastIndex(([i]) => i <= n - 1), end = n >= sc.bars.length;
    $id('sc-say').innerHTML = `<b>${k + 1 ? `${k + 1} of ${sc.steps.length}` : 'Ready?'}</b> ${safe(k < 0 ? 'Press Next to watch it form.' : sc.steps[k][1])}${end && sc.trade && L.side !== 'no' ? ` <span class="${S.fail ? 'bad' : 'good'}">${outcome(sc)}</span>` : end && sc.noTrade ? ' <span class="good">The signal never came. No trade, no loss.</span>' : ''}`;
    const r = $id('sc-scrub'); r.min = (sc.hide || 0) + 1; r.max = sc.bars.length; r.value = n;
    $id('sc-next').textContent = end ? (L.f || L.bars) && !S.fail ? 'Now see it fail' : 'Watch again' : 'Next';
    document.querySelectorAll('.sc-ends button').forEach((b, i) => { b.classList.toggle('on', !!i === S.fail); b.setAttribute('aria-pressed', !!i === S.fail); });
    if (end) finish(S.id);
  }
  function outcome(sc){ const [, e, st, g] = sc.trade, r = Math.abs(g - e) / Math.abs(e - st); return S.fail ? `You lose the $${Math.abs(e - st).toFixed(2)} a share you planned to risk.` : `You risked $${Math.abs(e - st).toFixed(2)} a share to make $${Math.abs(g - e).toFixed(2)} (${r.toFixed(1)} to 1).`; }
  function glide(to, then){ clearInterval(timer); const d = to >= S.n ? 1 : -1, calm = matchMedia('(prefers-reduced-motion: reduce)').matches; if (calm){ S.n = to; paint(); return then?.(); } timer = setInterval(() => { if (!$id('sc-chart')) return clearInterval(timer); if (S.n === to){ clearInterval(timer); return then?.(); } S.n += d; paint(); }, 75); }
  function step(d){
    S.auto = false; const L = BY[S.id], sc = scene(L, S.fail), stops = sc.steps.map(s => s[0] + 1);
    if (d > 0 && S.n >= sc.bars.length){ if ((L.f || L.bars) && !S.fail){ S.fail = true; S.n = Math.min(sc.split + 1, S.n); return glide(scene(L, true).bars.length); } S.fail = false; S.n = (sc.hide || 0) + 1; return glide(scene(L).steps[0][0] + 1); }
    const to = d > 0 ? stops.find(i => i > S.n) ?? sc.bars.length : stops.filter(i => i < S.n).at(-1) ?? (sc.hide || 0) + 1;
    glide(to);
  }
  function play(){ const sc = scene(BY[S.id], S.fail); if (S.n >= sc.bars.length) S.n = (sc.hide || 0) + 1; glide(sc.bars.length); }
  function scrub(n){ clearInterval(timer); S.n = n; paint(); }
  function ending(f){ S.fail = f; const sc = scene(BY[S.id], f); S.n = Math.min(sc.split + 1, sc.bars.length); paint(); glide(sc.bars.length); }

  // ---------- your turn: tap the stop, or name the picture ----------
  function tryIt(){
    const el = $id('sc-try'), L = BY[S.id]; if (!el) return;
    const sc = {...scene(L), ov:L.ov || []};
    if (!sc.trade){ const wrong = shuffle(inGroup(L.g).filter(q => q !== L && (q.p || q.bars))).slice(0, 2); S.opts = shuffle([L, ...wrong]);
      el.innerHTML = `<h2>Your turn</h2><p>Which one is this?</p><div id="sc-try-pic"></div><div class="sc-opts">${S.opts.map(q => `<button onclick="School.guess(this,${q === L})">${safe(q.name)}</button>`).join('')}</div><p id="sc-tell" role="status"></p>`;
      const box = $id('sc-try-pic'); box.innerHTML = draw({...sc, marks:sc.marks.filter(m => m[0] !== 'T' && m[0] !== 'R').map(m => m[0] === 'C' ? [m[0], m[1], '', m[3]] : m.map((v, i) => typeof v === 'string' && i === (m[0] === 'H' ? 3 : 5) ? '' : v))}, {W:box.clientWidth || 560, H:200, n:sc.bars.length, label:'Unnamed example chart'}).svg; return; }
    el.innerHTML = `<h2>Your turn</h2><p>You ${sc.trade[3] > sc.trade[1] ? 'buy' : 'sell'} at the last candle. <b>Tap the chart where you would put your stop.</b></p><div id="sc-tap"></div><p id="sc-tell" role="status"></p>`;
    paintTry(sc);
  }
  function paintTry(sc){
    const box = $id('sc-tap'), W = box.clientWidth || 560, d = draw({...sc, marks:sc.marks, trade:S.stopAt == null ? null : sc.trade}, {W, H:240, n:sc.trade[0] + 1, total:sc.bars.length, trade:true, gutter:true, user:S.stopAt, label:'Tap to place your stop'});
    box.innerHTML = d.svg; const svg = box.firstChild; svg.style.cursor = 'crosshair'; svg.style.touchAction = 'manipulation';
    svg.onclick = e => { const r = svg.getBoundingClientRect(); S.stopAt = null; const p = draw({...sc, trade:null}, {W, H:240, n:sc.trade[0] + 1, total:sc.bars.length, trade:true, gutter:true}).price((e.clientY - r.top) * 240 / r.height); S.stopAt = p; judge(sc, p); paintTry(sc); };
  }
  function judge(sc, p){
    const [, e, st, g] = sc.trade, up = g > e ? 1 : -1, risk = Math.abs(e - st), off = (p - st) * up, tell = $id('sc-tell');
    const ok = off <= risk * .35 && off >= -risk * .6;
    tell.className = ok ? 'good' : 'bad';
    tell.textContent = (p - e) * up >= 0 ? `Not there. A stop goes on the losing side: ${up > 0 ? 'below' : 'above'} your price.` : ok ? `Good. If price gets there, the idea is wrong. You risk $${Math.abs(e - p).toFixed(2)} a share.` : off > 0 ? 'Too close. A normal small move would push you out before the idea has time to work.' : `Too far. You would risk $${Math.abs(e - p).toFixed(2)} a share. The idea is already wrong much earlier.`;
    tally(ok);
  }
  function tally(ok){ const s = saved(); s.asked++; if (ok) s.right++; store.set('school', s); }
  function guess(b, ok){ b.className = ok ? 'yes' : 'no'; $id('sc-tell').textContent = ok ? 'Right.' : 'Not this one. Look again.'; if (!S.told){ tally(ok); S.told = true; } if (ok) finish(S.id); }
  const shuffle = a => { a = [...a]; for (let i = a.length - 1; i > 0; i--){ const j = Math.floor(Math.random() * (i + 1)); [a[i], a[j]] = [a[j], a[i]]; } return a; };

  // ---------- the lesson on the user's own stocks ----------
  function onList(L){
    const test = LIST_TESTS[L.id] || (L.bars ? s => (s.candles || []).some(c => c.k === L.real && c.i >= s.c.length - 5) : (s => (s.patterns || []).some(p => p.k === L.real || p.name === L.real)));
    if (!LIST_TESTS[L.id] && !L.real) return '';
    const hit = TICK.filter(t => { try { return test(DATA[t], t); } catch { return false; } });
    return `<div class="card"><b>On your list now</b><div class="sc-chips">${hit.slice(0, 12).map(t => `<button onclick="go('${t}')">${t}</button>`).join('') || '<span class="mute">None of your stocks show it today.</span>'}</div>${hit.length ? `<small class="mute">${L.listNote || 'Seen by the computer at the last close. Check the chart yourself.'}</small>` : ''}</div>`;
  }

  // ---------- options: a payoff you can drag ----------
  const BASE_IV = 30;
  function legsOf(L){ return L.legs.split(' ').map(q => { const [, n, k, x, d] = q.match(/^(-?\d+)([CP])([\d.]+)(?:@(\d+))?$/); const leg = {n:+n, put:k === 'P', strike:+x, days:+(d || L.days || 30)}; leg.premium = worth(100, leg, BASE_IV, leg.days); return leg; }); }
  const worth = (s, q, iv, d) => Math.max(modelPremium(s, q.strike, iv, d, q.put), q.put ? q.strike - s : s - q.strike, 0);
  function book(L){ const legs = legsOf(L), first = Math.min(...legs.map(q => q.days)), share = L.sh || 0, paid = legs.reduce((a, q) => a + q.n * q.premium, 0);
    return {legs, first, share, paid, at:(s, day, iv) => 100 * (legs.reduce((a, q) => a + q.n * worth(s, q, iv, q.days - day), 0) - paid) + share * (s - 100)}; }
  function span(L){ const k = legsOf(L).map(q => q.strike), far = Math.max(28, ...k.map(v => Math.abs(v - 100) * 1.8)); return [Math.max(1, 100 - far), 100 + far]; }
  function payMini(L){ const b = book(L), [lo, hi] = span(L), xs = Array.from({length:61}, (_, i) => lo + (hi - lo) * i / 60), v = xs.map(x => b.at(x, b.first, BASE_IV)), top = Math.max(...v, 1), bot = Math.min(...v, -1), Y = q => 6 + (top - q) / (top - bot) * 62;
    return `<svg viewBox="0 0 150 74" aria-hidden="true"><line x1="0" x2="150" y1="${Y(0)}" y2="${Y(0)}" stroke="var(--line)"/>${segments(xs, v).map(([pos, pts]) => `<polyline points="${pts.map(([x, q]) => `${((x - lo) / (hi - lo) * 150).toFixed(1)},${Y(q).toFixed(1)}`).join(' ')}" fill="none" stroke="var(--${pos ? 'up' : 'dn'})" stroke-width="2.4"/>`).join('')}</svg>`; }
  function segments(xs, v){ const out = []; let run = [[xs[0], v[0]]], pos = v[0] >= 0; for (let i = 1; i < xs.length; i++){ const p = v[i] >= 0; if (p !== pos){ const f = v[i-1] / (v[i-1] - v[i]), x = xs[i-1] + f * (xs[i] - xs[i-1]); run.push([x, 0]); out.push([pos, run]); run = [[x, 0]]; pos = p; } run.push([xs[i], v[i]]); } out.push([pos, run]); return out; }
  function facts(L){
    const b = book(L), mixed = b.legs.some(q => q.days !== b.first);
    const xs = [0, .01, ...b.legs.map(q => q.strike), 100, 400], fine = mixed ? Array.from({length:500}, (_, i) => i + .5) : xs, v = fine.map(x => b.at(x, b.first, BASE_IV));
    const slope = b.share / 100 + b.legs.reduce((a, q) => a + (q.put ? 0 : q.n), 0), be = [], grid = Array.from({length:3001}, (_, i) => 1 + i * .1); let prev = b.at(grid[0], b.first, BASE_IV);
    for (let i = 1; i < grid.length; i++){ const q = b.at(grid[i], b.first, BASE_IV); if ((q >= 0) !== (prev >= 0)) be.push(grid[i-1] + .1 * prev / (prev - q)); prev = q; }
    return {cost:b.paid * 100, best:!mixed && slope > .001 ? Infinity : Math.max(...v), worst:!mixed && slope < -.001 ? -Infinity : Math.min(...v), be, mixed};
  }
  const views = {up:'you think it goes up', down:'you think it goes down', flat:'you think it stays near here', big:'you expect a big move, either way', protect:'you own shares and want protection', risk:'learn it, do not trade it'};
  function optionPage(L){
    const F = facts(L), b = book(L); S.px ??= 100; S.day ??= 0; S.iv ??= BASE_IV;
    const range = (k, l, a, z, st) => `<label>${l} <output id="op-${k}-v"></output><input type="range" id="op-${k}" min="${a}" max="${z}" step="${st}" value="${S[k]}" oninput="School.opt('${k}',+this.value)"></label>`, [lo, hi] = span(L);
    return `<div class="sc-rules"><div><small>Use it when</small>${L.v.split(' ').map(v => views[v]).join(', or ')}</div><div><small>Options price (IV)</small>${{low:'Best when IV is low (cheap)', high:'Best when IV is high (you collect more)', any:'IV matters less'}[L.vol || 'any']}</div><div><small>${F.cost >= 0 ? 'You pay' : 'You collect'}</small>${usd(Math.abs(F.cost))} for one${L.sh ? ', plus 100 shares at $100' : ''}</div></div>
      <div class="card sc-stage"><div class="op-now"><span>Your result</span><b id="op-pl"></b><small id="op-when"></small></div><div id="op-chart"></div>
        <div class="op-legend"><span class="k1">last day</span><span class="k2">on the day you pick</span></div>
        ${range('px', 'Stock price', Math.ceil(lo), Math.floor(hi), .5)}${range('day', 'Days passed', 0, b.first, 1)}${range('iv', 'IV (how nervous the market is)', 10, 90, 1)}
        <div class="sc-chips"><button onclick="School.set({px:108})">Stock jumps 8%</button><button onclick="School.set({px:92})">Stock drops 8%</button><button onclick="School.set({day:Math.min(${b.first},${Math.round(b.first / 2)})})">Half the time passes</button><button onclick="School.set({iv:18})">IV falls (after earnings)</button><button onclick="School.set({px:100,day:0,iv:${BASE_IV}})">Start again</button></div></div>
      <div class="sc-facts"><div><small>Most you can make</small><b class="good">${F.best === Infinity ? 'No limit' : usd(F.best)}</b></div><div><small>Most you can lose</small><b class="bad">${F.worst === -Infinity ? 'No limit' : usd(Math.abs(Math.min(0, F.worst)))}</b></div><div><small>Break-even</small><b>${F.be.map(v => '$' + v.toFixed(2)).join(' and ') || 'None'}</b></div></div>
      <div class="card"><h2>The parts</h2>${L.sh ? '<div class="q"><span>Own 100 shares</span><b>$100 each</b></div>' : ''}${b.legs.map(q => `<div class="q"><span>${q.n > 0 ? 'Buy' : 'Sell'} ${Math.abs(q.n)} × $${q.strike} ${q.put ? 'put' : 'call'} · ${q.days} days</span><b>$${q.premium.toFixed(2)} a share</b></div>`).join('')}
        <h2>If one thing changes</h2><div id="op-greeks"></div></div>
      <div class="card"><h2>What can go wrong</h2><p>${safe(L.risk)}</p>${Object.hasOwn(COURSE_CASES, L.name) ? courseHelp(L.name, true) : ''}</div>
      <div class="card" id="op-quiz"></div>`;
  }
  function paintOption(){
    const L = BY[S.id], box = $id('op-chart'); if (!box) return;
    const b = book(L), [lo, hi] = span(L), W = box.clientWidth || 600, H = W < 500 ? 230 : 280, xs = Array.from({length:181}, (_, i) => lo + (hi - lo) * i / 180), end = xs.map(x => b.at(x, b.first, S.iv)), now = xs.map(x => b.at(x, S.day, S.iv)), pl = b.at(S.px, S.day, S.iv);
    let top = Math.max(...end, ...now, 50), bot = Math.min(...end, ...now, -50); const pad = (top - bot) * .1; top += pad; bot -= pad;
    const X = v => 6 + (v - lo) / (hi - lo) * (W - 12), Y = v => 8 + (top - v) / (top - bot) * (H - 34);
    const area = segments(xs, end).map(([p, pts]) => `<polygon points="${[...pts.map(([x, v]) => X(x).toFixed(1) + ',' + Y(v).toFixed(1)), X(pts.at(-1)[0]).toFixed(1) + ',' + Y(0), X(pts[0][0]).toFixed(1) + ',' + Y(0)].join(' ')}" fill="var(--${p ? 'up' : 'dn'})" opacity=".13"/><polyline points="${pts.map(([x, v]) => X(x).toFixed(1) + ',' + Y(v).toFixed(1)).join(' ')}" fill="none" stroke="var(--${p ? 'up' : 'dn'})" stroke-width="2.4"/>`).join('');
    const strikes = [...new Set(b.legs.map(q => q.strike))].map(k => `<line x1="${X(k)}" x2="${X(k)}" y1="${H - 26}" y2="${H - 20}" stroke="var(--mute)"/><text x="${X(k)}" y="${H - 6}" text-anchor="middle">$${k}</text>`).join('');
    box.innerHTML = `<svg viewBox="0 0 ${W} ${H}" width="${W}" height="${H}" role="img" aria-label="Profit or loss for each stock price"><line x1="6" x2="${W - 6}" y1="${Y(0)}" y2="${Y(0)}" stroke="var(--mute)"/><text x="8" y="${Y(0) - 5}">make money ↑</text><text x="8" y="${Y(0) + 14}">lose money ↓</text>${area}
      <polyline points="${xs.map((x, i) => X(x).toFixed(1) + ',' + Y(now[i]).toFixed(1)).join(' ')}" fill="none" stroke="var(--blue)" stroke-width="2.4" stroke-dasharray="6 4"/>${strikes}
      <line x1="${X(S.px)}" x2="${X(S.px)}" y1="6" y2="${H - 24}" stroke="var(--ink)" stroke-dasharray="2 3"/><circle cx="${X(S.px)}" cy="${Y(pl)}" r="7" fill="var(--blue)" stroke="var(--card)" stroke-width="2"/></svg>`;
    const svg = box.firstChild, pick = e => { const r = svg.getBoundingClientRect(); set({px:clamp(Math.round((lo + ((e.clientX - r.left) - 6) / (r.width - 12) * (hi - lo)) * 2) / 2, Math.ceil(lo), Math.floor(hi))}); };
    svg.style.touchAction = 'pan-y'; svg.style.cursor = 'ew-resize'; box.onpointerdown = e => { S.drag = true; pick(e); }; box.onpointermove = e => { if (S.drag && e.buttons) pick(e); }; box.onpointerup = box.onpointerleave = () => S.drag = false;
    $id('op-pl').textContent = sign(pl); $id('op-pl').className = pl >= 0 ? 'good' : 'bad';
    $id('op-when').textContent = `stock at $${S.px}, ${S.day === b.first ? 'on the last day' : S.day ? S.day + ' days later' : 'today'}`;
    $id('op-px-v').textContent = '$' + S.px; $id('op-day-v').textContent = `${S.day} of ${b.first}`; $id('op-iv-v').textContent = S.iv + '%';
    for (const k of ['px', 'day', 'iv']) $id('op-' + k).value = S[k];
    const left = b.first - S.day, d = (b.at(S.px + .5, S.day, S.iv) - b.at(S.px - .5, S.day, S.iv)), g = b.at(S.px + 1, S.day, S.iv) + b.at(S.px - 1, S.day, S.iv) - 2 * pl, t = left ? b.at(S.px, S.day + 1, S.iv) - pl : 0, v = b.at(S.px, S.day, S.iv + 1) - pl;
    $id('op-greeks').innerHTML = [['The stock goes up $1', d, 'Delta'], ['One day passes', t, 'Theta'], ['IV goes up 1 point', v, 'Vega']].map(([a, q, n]) => `<div class="q"><span>${a} <small class="mute">${n}</small></span><b class="${q > .5 ? 'good' : q < -.5 ? 'bad' : ''}">${sign(q)}</b></div>`).join('') + `<div class="q"><span>After that $1, delta itself changes by <small class="mute">Gamma</small></span><b>${sign(g)}</b></div>`;
    if (S.px !== 100 || S.day || S.iv !== BASE_IV) finish(S.id);
  }
  function optQuiz(){
    const el = $id('op-quiz'); if (!el) return; const L = BY[S.id], b = book(L), F = facts(L), [lo, hi] = span(L);
    let px = 100, v = 0; for (let i = 0; i < 40; i++){ px = Math.round(lo + 6 + Math.random() * (hi - lo - 12)); v = b.at(px, b.first, BASE_IV); if (Math.abs(v) > 25) break; }
    S.q = v; el.innerHTML = `<h2>Your turn</h2><p>On the last day the stock is at <b>$${px}</b>. Do you make or lose money?</p><div class="sc-opts"><button onclick="School.optGuess(this,1)">Make money</button><button onclick="School.optGuess(this,-1)">Lose money</button></div><p id="sc-tell" role="status"></p>`; S.qpx = px; S.qbe = F.be;
  }
  function optGuess(b, way){ const ok = way * S.q > 0; b.className = ok ? 'yes' : 'no'; $id('sc-tell').innerHTML = `${ok ? 'Right.' : 'No.'} At $${S.qpx} the result is <b>${sign(S.q)}</b>. Break-even: ${S.qbe.map(v => '$' + v.toFixed(2)).join(' and ') || 'none'}. <button class="link" onclick="School.optQuiz()">Another one</button>`; tally(ok); }
  const set = o => { Object.assign(S, o); paintOption(); };

  // ---------- company and money: slide a number, see what happens ----------
  const FMT = {usd:v => usd(v, v % 1 && v < 1000 ? 2 : 0), pct:v => `${+v.toFixed(1)}%`, x:v => `${+v.toFixed(1)}×`, n:v => (+v.toFixed(2)).toLocaleString(), bn:v => `$${+v.toFixed(v < 10 ? 1 : 0)}B`, yr:v => `${v} years`, days:v => `${v} days`};
  function calcPage(L){
    S.v ??= Object.fromEntries(L.in.map(([k,,,,, v]) => [k, v]));
    const names = L.stock ? TICK.filter(t => { try { const v = L.stock(DATA[t].co || {}, DATA[t]); return v && Object.values(v).every(Number.isFinite); } catch { return false; } }) : [];
    return `<div class="card sc-stage">${names.length ? `<label class="sc-pick">Try a real stock <select class="field" onchange="School.real(this.value)"><option value="">Made-up company</option>${names.map(t => `<option ${S.real === t ? 'selected' : ''}>${t}</option>`).join('')}</select></label>` : ''}
      <div id="cal-out" aria-live="polite"></div>
      ${L.in.map(([k, l, a, z, st, , f]) => `<label>${l} <output id="cal-${k}-v"></output><input type="range" id="cal-${k}" min="${a}" max="${z}" step="${st}" value="${S.v[k]}" oninput="School.calc('${k}',+this.value)"></label>`).join('')}</div>`;
  }
  function paintCalc(){
    const L = BY[S.id], el = $id('cal-out'); if (!el) return; const r = L.out(S.v, FMT);
    const mx = Math.max(...(r.bars || []).map(b => Math.abs(b[1])), 1e-9);
    el.innerHTML = `<div class="cal-big ${r.tone || ''}"><small>${r.label}</small><b>${r.big}</b></div>${(r.bars || []).map(([l, v, c, t]) => `<div class="cal-bar"><span>${l}</span><i><u style="width:${clamp(Math.abs(v) / mx * 100, .5, 100)}%;background:var(--${c})"></u></i><b>${t}</b></div>`).join('')}${r.svg || ''}<p>${r.say}</p>`;
    for (const [k,,,,,, f] of L.in){ $id(`cal-${k}-v`).textContent = FMT[f](S.v[k]); $id('cal-' + k).value = S.v[k]; }
  }
  function calc(k, v){ S.v[k] = v; paintCalc(); finish(S.id); }
  function real(t){ const L = BY[S.id]; S.real = t; if (!t) S.v = Object.fromEntries(L.in.map(([k,,,,, v]) => [k, v])); else { const v = L.stock(DATA[t].co || {}, DATA[t]); for (const [k,, a, z] of L.in) if (k in v){ const r = $id('cal-' + k); if (v[k] > z) r.max = Math.ceil(v[k]); if (v[k] < a) r.min = Math.floor(v[k]); S.v[k] = v[k]; } } paintCalc(); finish(S.id); }

  // ---------- words, quiz and the chart game ----------
  let wordTopic = 'All';
  function wordsPage(){
    const topics = ['All', ...new Set(WORDS.map(w => w[3]))], q = S.wq || '';
    const list = WORDS.filter(w => (wordTopic === 'All' || w[3] === wordTopic) && (w[0] + ' ' + w[1]).toLowerCase().includes(q.toLowerCase())).sort((a, b) => a[0].localeCompare(b[0]));
    return `<section class="col full school"><button class="back" onclick="go('guide')">← Learn</button><h1>All words</h1><input class="field sc-find" type="search" id="w-find" value="${safe(q)}" placeholder="Find a word" aria-label="Find a word" oninput="School.words(this.value)">
      <div class="sc-chips">${topics.map(t => `<button class="${t === wordTopic ? 'on' : ''}" aria-pressed="${t === wordTopic}" onclick="School.wordsIn('${t}')">${t}</button>`).join('')}</div>
      <p class="mute" id="w-count">${list.length} words</p><div id="w-list">${list.map(word).join('')}</div></section>`;
  }
  function words(q){ S.wq = q; const el = document.createElement('div'); el.innerHTML = wordsPage(); $id('w-list').innerHTML = el.querySelector('#w-list').innerHTML; $id('w-count').textContent = el.querySelector('#w-count').textContent; }
  function wordsIn(t){ wordTopic = t; render(); }

  let Q = null;
  function quizPage(){
    if (!Q || Q.k >= 10) Q = {k:0, ok:0, list:shuffle(ALL.filter(L => (L.p || L.bars) && ['candles', 'shapes', 'levels', 'smc', 'liquidity'].includes(L.g))).slice(0, 10)};
    return `<section class="col school"><button class="back" onclick="go('guide')">← Learn</button><h1>Name the shape</h1><div class="card" id="quiz"></div></section>`;
  }
  function paintQuiz(){
    const el = $id('quiz'); if (!el) return;
    if (Q.k >= 10){ el.innerHTML = `<h2>${Q.ok} of 10 right</h2><p>${Q.ok >= 8 ? 'Very good. You can read these.' : 'Tap a lesson you missed and watch it once.'}</p><div class="sc-chips">${Q.list.filter((_, i) => !Q.res[i]).map(L => `<button ${open(L.id)}>${safe(L.name)}</button>`).join('')}</div><button class="primary" onclick="School.again()">Play again</button>`; return; }
    const L = Q.list[Q.k], sc = {...scene(L), ov:L.ov || []}, opts = shuffle([L, ...shuffle(inGroup(L.g).filter(q => q !== L && (q.p || q.bars) && q.name !== L.name)).slice(0, 3)]);
    el.innerHTML = `<small>${Q.k + 1} of 10</small><div id="quiz-pic"></div><div class="sc-opts">${opts.map(q => `<button onclick="School.answer(this,${q === L})" ${q === L ? 'data-right' : ''}>${safe(q.name)}</button>`).join('')}</div><p id="sc-tell" role="status"></p>`;
    const box = $id('quiz-pic'); box.innerHTML = draw({...sc, marks:sc.marks.filter(m => m[0] === 'L' || m[0] === 'H' || m[0] === 'B').map(m => m.map((v, i) => i === (m[0] === 'H' ? 3 : 5) ? '' : v))}, {W:box.clientWidth || 560, H:230, n:Math.min(sc.split + 1, sc.bars.length), label:'Which shape is this?'}).svg;
  }
  function answer(b, ok){ if (Q.locked) return; Q.locked = true; (Q.res ||= [])[Q.k] = ok; if (ok) Q.ok++; tally(ok); b.className = ok ? 'yes' : 'no'; document.querySelector('#quiz [data-right]').className = 'yes'; $id('sc-tell').innerHTML = `${ok ? 'Right.' : 'It is ' + safe(Q.list[Q.k].name) + '.'} ${safe(Q.list[Q.k].w || '')} <button class="primary" onclick="School.nextQ()">Next</button>`; }
  function nextQ(){ Q.k++; Q.locked = false; paintQuiz(); }

  let G = null;
  function newGame(){ const pool = TICK.filter(t => DATA[t].c.length > 160), t = pool[Math.floor(Math.random() * pool.length)], D = DATA[t], end = 110 + Math.floor(Math.random() * (D.c.length - 130)); G = {t, end, n:70}; }
  function gamePage(){ if (!G) newGame(); return `<section class="col school"><button class="back" onclick="go('guide')">← Learn</button><h1>Chart game</h1><p class="lead">A real chart from your list. The name and dates are hidden. Where is the price 10 days later?</p><div class="card sc-stage" id="game"></div></section>`; }
  function paintGame(){
    const el = $id('game'); if (!el) return; const D = DATA[G.t], from = G.end - 70, till = G.end + (G.show || 0), bars = []; for (let i = from; i <= till; i++) bars.push([D.o[i], D.h[i], D.l[i], D.c[i]]);
    const sc = {bars, hide:0, marks:G.show ? [['H', D.c[G.end], 70, 'Price when you chose', 'mute']] : [], e8:D.e8.slice(from, till + 1), e21:D.e21.slice(from, till + 1), rsi:D.rsi.slice(from, till + 1), ov:['e']}, s = saved();
    if (!$id('game-pic')) el.innerHTML = `<div id="game-pic"></div><p class="op-legend"><span class="k2">8-day average</span><span class="k3">21-day average</span></p><div id="game-ask"></div>`;
    const box = $id('game-pic'); box.innerHTML = draw(sc, {W:box.clientWidth || 600, H:340, n:bars.length, total:81, label:'A real past chart, name hidden'}).svg;
    if (!G.pick) $id('game-ask').innerHTML = `<div class="sc-opts three"><button onclick="School.bet('up')">▲ Up 2% or more</button><button onclick="School.bet('flat')">◆ About the same</button><button onclick="School.bet('dn')">▼ Down 2% or more</button></div><p class="mute">${s.game[1] ? `${s.game[0]} of ${s.game[1]} right so far` : 'Look at the trend, the two averages and RSI first.'}</p>`;
  }
  function bet(p){ G.pick = p; G.show = 0; const tick = setInterval(() => { if (!$id('game')) return clearInterval(tick); G.show++; paintGame(); if (G.show >= 10){ clearInterval(tick); const D = DATA[G.t], m = (D.c[G.end + 10] / D.c[G.end] - 1) * 100, real = m >= 2 ? 'up' : m <= -2 ? 'dn' : 'flat', ok = real === p, s = saved(); s.game = [s.game[0] + ok, s.game[1] + 1]; store.set('school', s);
      const up = D.e8[G.end] > D.e21[G.end], r = D.rsi[G.end];
      $id('game-ask').innerHTML = `<p><b class="${ok ? 'good' : 'bad'}">${ok ? 'Right.' : 'Not this time.'}</b> It was ${G.t}, ${D.d[G.end]}. Ten days later: <b>${m >= 0 ? '+' : '−'}${Math.abs(m).toFixed(1)}%</b>.</p><p class="mute">The clues that day: 8-day ${up ? 'above' : 'under'} 21-day, RSI ${Math.round(r)}. You are right on ${s.game[0]} of ${s.game[1]}. Guessing alone gets about 1 in 3, so play 30 before you judge.</p><button class="primary" onclick="School.newGame()">Next chart</button>`; } }, 180); }

  // ---------- after the page is on screen ----------
  function mount(){
    clearInterval(timer); if (typeof cur !== 'string' || !cur.startsWith('learn:')) return;
    const id = cur.slice(6), L = BY[id];
    if (id === 'game') return paintGame();
    if (id === 'quiz') return paintQuiz();
    if (!L) return;
    if (L.kind === 'scene'){ const sc = scene(L); if (!S.n) S.n = Math.min((sc.hide || 0) + 1 + 3, sc.steps[0][0] + 1); paint(); S.stopAt = null; S.told = false; tryIt(); }
    else if (L.kind === 'option'){ paintOption(); optQuiz(); }
    else if (L.kind === 'calc') paintCalc();
    else LABS[L.lab].mount(L);
  }
  let wait; addEventListener('resize', () => { clearTimeout(wait); wait = setTimeout(() => { if (typeof cur === 'string' && cur.startsWith('learn:')) { const L = BY[cur.slice(6)]; if (L?.kind === 'scene') paint(); else if (L?.kind === 'option') paintOption(); else if (cur === 'learn:game') paintGame(); } }, 150); });

  return {home, page, mount, has, title, find, words, wordsIn, mark:id => finish(id), step, play, scrub, ending, guess, opt:(k, v) => set({[k]:v}), set, optQuiz, optGuess, calc, real, answer, nextQ, again:() => { Q = null; render(); }, bet, newGame:() => { newGame(); $id('game').innerHTML = ''; paintGame(); },
    // shared with the labs and the tests
    draw, grow, state:() => S, finish, clamp, usd, sign, segments, all:() => { load(); return ALL; }, scene, facts, book, rng, slug, lesson:id => { load(); return BY[id]; }};
})();
