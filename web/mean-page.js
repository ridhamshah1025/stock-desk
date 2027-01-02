// The lesson pages: arrows, labels and the box that explains. The words are in mean-notes.js. Loaded only with ?learn (mean.js).
const MEAN_PAGES = [['Today', [['home', 'Today'], ['calendar', 'Calendar']]], ['Stocks', [['stocks', 'My stocks'], ['LEMO', 'One stock'], ['SPY', 'One fund'], ['best', 'Best and worst'], ['scan', 'Breakout'], ['falling', 'Falling Knife'], ['scan:LEMO', 'Check a stock'], ['earnings', 'Earnings'], ['stars', 'My stars'],
  ['sectors', 'Sectors'], ['lines', 'Average lines'], ['setups', 'All option setups'], ['puts', 'Put finder'], ['add', 'Add a stock'], ['explain', 'What it all means']]], ['My trades', [['journal', 'My trades'], ['setup', 'Set up']]], ['Learn', [['guide', 'Learn']]]];
const meanKeys = MEAN_PAGES.flatMap(([, l]) => l.map(([k]) => k)), meanWide = () => innerWidth >= 1200;

// ---------- pictures ----------
const meanSvg = (w, h, say, body) => `<svg class="pic" viewBox="0 0 ${w} ${h}" role="img" aria-label="${say}">${body}</svg>`;
const meanText = (x, y, t, c = '', a = 'middle') => `<text x="${x}" y="${y}" text-anchor="${a}" class="${c}">${t}</text>`;
const meanCandle = (x, o, c, h, l, w = 9) => `<g stroke="var(--${c < o ? 'up' : 'dn'})" fill="var(--${c < o ? 'up' : 'dn'})"><path d="M${x} ${h}V${l}"/><rect x="${x - w / 2}" y="${Math.min(o, c)}" width="${w}" height="${Math.max(2, Math.abs(o - c))}"/></g>`;
// Candles from closes. Small y is a high price.
const meanBars = (ys, x0 = 16, dx = 17) => ys.slice(1).map((y, i) => meanCandle(x0 + i * dx, ys[i], y, Math.min(ys[i], y) - 5, Math.max(ys[i], y) + 5)).join('');
function meanSteps(up){
  const f = y => up ? y : 150 - y, ys = [118, 104, 96, 108, 92, 84, 97, 85, 77, 60, 66, 58, 40].map(f), line = f(70);
  const mark = (i, n, name) => { const x = 16 + (i - 1) * 17, y = up ? ys[i] - 15 : ys[i] + 22; return `<circle cx="${x}" cy="${y - 4}" r="8" fill="var(--blue)"/><text x="${x}" y="${y}" text-anchor="middle" style="fill:var(--onfill);font-weight:700">${n}</text>`; };
  return meanSvg(300, 172, up ? 'A breakout in three steps' : 'A falling knife in three steps', `<path d="M4 ${line}H225" stroke="var(--${up ? 'dn' : 'up'})" stroke-width="2" stroke-dasharray="5 4"/>${meanText(230, line + 4, up ? 'The line' : 'Support', '', 'start')}${meanBars(ys)}${mark(8, 1)}${mark(9, 2)}${mark(12, 3)}${meanText(150, 166, up ? '1 Watch · 2 Broke out · 3 Confirmed' : '1 Watch · 2 Broke down · 3 Confirmed', 'm')}`);
}
const meanGauge = (at, zones, hi = 100, tag = at) => exGauge({lo:0, hi, at, tag, zones}, `${tag} on a scale to ${hi}`);
const meanWave = (say, lines, more = '') => meanSvg(300, 120, say, lines.map(([d, c, w = 2, dash = '']) => `<path d="${d}" fill="none" stroke="var(--${c})" stroke-width="${w}" stroke-dasharray="${dash}"/>`).join('') + more);
const MEAN_PICS = {
  up:() => meanSteps(true), down:() => meanSteps(false),
  rsi:() => meanGauge(74, [[30, 'warm', 'Fell a lot'], [70, 'plain', 'Normal'], [100, 'warm', 'Ran up a lot']]),
  iv:() => meanGauge(42, [[35, 'cool', 'Calm'], [50, 'plain', 'Normal'], [100, 'warm', 'High']], 100, '42%'),
  rank:() => meanGauge(20, [[25, 'cool', 'Cheap'], [50, 'plain', 'Middle'], [100, 'warm', 'Expensive']], 100, 'Rank 20'),
  candle:() => meanSvg(300, 132, 'A green and a red candle', meanCandle(70, 92, 36, 14, 112, 26) + meanCandle(215, 36, 92, 14, 112, 26) + meanText(92, 20, 'Highest', 'm', 'start') + meanText(92, 41, 'Close', '', 'start') + meanText(92, 96, 'Open', '', 'start') + meanText(92, 114, 'Lowest', 'm', 'start') + meanText(237, 41, 'Open', '', 'start') + meanText(237, 96, 'Close', '', 'start') + meanText(70, 128, 'Up day') + meanText(215, 128, 'Down day')),
  cross:() => meanWave('The fast line goes over the slow line', [['M6 80 C60 100 110 100 150 66 S240 22 292 16', 'up'], ['M6 64 C70 78 120 82 160 66 S250 44 292 38', 'dn']], `<circle cx="151" cy="66" r="9" fill="none" stroke="var(--up)" stroke-width="2.5"/>${meanText(290, 12, '8 day', '', 'end')}${meanText(290, 56, '21 day', '', 'end')}${meanText(151, 96, 'It goes above here', 'm')}`),
  long:() => meanWave('The price is above its 200-day line', [['M6 96 L40 70 62 86 96 54 122 70 160 38 184 56 220 28 246 44 292 14', 'ink', 1.8], ['M6 100 C90 92 180 74 292 56', 'gold', 2.5]], meanText(292, 74, '200-day line', '', 'end') + meanText(40, 50, 'Price') + meanText(150, 114, 'Price above the line, so the long trend is up', 'm')),
  volume:() => meanSvg(300, 110, 'Volume bars with one big day', [26, 30, 22, 28, 24, 31, 27, 76, 40, 30].map((h, i) => `<rect x="${14 + i * 28}" y="${88 - h}" width="18" height="${h}" fill="var(--${i === 7 ? 'up' : 'grey'})" opacity="${i === 7 ? 1 : .5}"/>`).join('') + '<path d="M8 58H290" stroke="var(--mute)" stroke-dasharray="4 4"/>' + meanText(12, 53, 'Normal day', 'm', 'start') + meanText(219, 104, 'Big volume')),
  zone:() => meanSvg(300, 130, 'Price between support and resistance', `<rect x="4" y="18" width="292" height="14" fill="var(--dn)" opacity=".22"/><rect x="4" y="98" width="292" height="14" fill="var(--up)" opacity=".22"/><path d="M6 72 L30 100 62 36 92 64 118 96 150 34 178 70 206 98 240 50 262 62" fill="none" stroke="var(--ink)" stroke-width="2"/>${meanText(292, 13, 'Resistance, a ceiling', '', 'end')}${meanText(292, 126, 'Support, a floor', '', 'end')}`),
  jump:() => meanSvg(300, 120, 'The price jumps after a report', meanBars([78, 72, 80, 74, 70, 76]) + meanBars([30, 34, 26, 30, 22], 152) + `<path d="M118 8V112" stroke="var(--gold)" stroke-width="2" stroke-dasharray="4 4"/>${meanText(124, 108, 'Report day', '', 'start')}${meanText(232, 62, 'It can jump up or down', 'm')}`),
  track:() => meanSvg(300, 84, 'A trade between its two exits', `<rect x="20" y="34" width="260" height="8" rx="4" fill="var(--grid)"/><path d="M104 28V48" stroke="var(--ink)" stroke-width="2"/><circle cx="176" cy="38" r="8" fill="var(--ink)"/>${meanText(176, 22, 'Now +$30')}${meanText(104, 64, 'You bought here', 'm')}${meanText(20, 80, 'Get out, −$50', '', 'start')}${meanText(280, 80, 'Take profit, +$100', '', 'end')}`),
  payoff:() => meanSvg(300, 120, 'Loss is limited and profit is limited', `<path d="M8 62H292" stroke="var(--mute)" stroke-dasharray="4 4"/><path d="M8 96H110L146 62" fill="none" stroke="var(--dn)" stroke-width="3"/><path d="M146 62L186 24H292" fill="none" stroke="var(--up)" stroke-width="3"/>${meanText(12, 112, 'Most you can lose', '', 'start')}${meanText(290, 16, 'Most you can make', '', 'end')}${meanText(150, 78, 'Zero', 'm', 'start')}`),
  range:() => exGauge({lo:0, hi:100, at:78, tag:'Now $78', zones:[[100, 'plain', '']], ends:['Low $0', 'High $100']}, 'Price $78 between $0 and $100'),
  tags:() => meanSteps(true),
  dip:() => meanWave('Price makes a lower low but RSI does not', [['M10 20 L60 52 100 34 160 62 210 40', 'ink'], ['M10 82 L60 112 100 92 160 98 210 84', 'blue']], `<path d="M60 52L160 62" stroke="var(--dn)" stroke-dasharray="4 3"/><path d="M60 112L160 98" stroke="var(--up)" stroke-dasharray="4 3"/>${meanText(292, 46, 'Price, lower', '', 'end')}${meanText(292, 92, 'RSI, higher', '', 'end')}`)};

// ---------- finding the parts ----------
// A note is [selector, name, words, more]. "sel|text" takes only parts that hold this text, "sel|^text" only parts that start with it.
// more: eg = example, no = what it does not mean, pic = picture, go = words of the label with an arrow.
let meanNow = [], meanOf = new WeakMap(), meanPop = null, meanPinned = null, meanWait = 0, meanQuiet = 0;
const meanFlat = el => (el.value && !el.textContent ? el.value : el.textContent).replace(/\s+/g, ' ').trim();
function meanFind(root, at){
  return at.split(' || ').flatMap(one => { const [sel, text] = one.split('|'); return [...root.querySelectorAll(sel)].filter(el => !text || (text[0] === '^' ? meanFlat(el).startsWith(text.slice(1)) : meanFlat(el).includes(text))); });
}
const meanNotesFor = key => [...(MEAN_NOTES[{scan:'scan', falling:'falling', 'scan:LEMO':'one'}[key] || (DATA[key] ? DATA[key].etf ? 'fund' : 'stock' : isExplain(key) ? 'explain' : key)] || []), ...(DATA[key] ? MEAN_NOTES.stock : []), ...(['scan', 'falling', 'best', 'earnings', 'stars', 'stocks', 'scan:LEMO'].includes(key) ? MEAN_NOTES.market : []), ...MEAN_NOTES.all];
function meanMark(){
  const main = $('#main');
  meanOf = new WeakMap();
  meanNow = [];
  for (const [at, name, say, more = {}] of meanNotesFor(cur)){
    const els = meanFind(main, at).filter(el => !meanOf.has(el));
    if (!els.length) continue;
    const note = {name, say, ...more, els};
    for (const el of els) meanOf.set(el, note);
    meanNow.push(note);
  }
  for (const [at, name, say, more = {}] of MEAN_NOTES.header) for (const el of meanFind(document.querySelector('header'), at)) if (!meanOf.has(el)) meanOf.set(el, {name, say, ...more, els:[el]});
}
// What is inside of a closed fold still has a size in some browsers, so ask every fold around it.
function meanSeen(el){
  const r = el.getBoundingClientRect();
  for (let e = el, up; (up = e.parentElement); e = up) if (up.tagName === 'DETAILS' && !up.open && e.tagName !== 'SUMMARY') return false;
  return r.width > 0 && r.height > 0;
}

// ---------- labels and arrows ----------
function meanDraw(){
  const wrap = $('.wrap'), base = wrap.getBoundingClientRect(), side = $('.mean-notes'), wide = meanWide();
  wrap.querySelectorAll('.mean-dot').forEach(x => x.remove());
  const big = meanNow.filter(n => n.go).map(n => ({n, el:n.els.find(meanSeen)})).filter(x => x.el).map(x => { const r = x.el.getBoundingClientRect(); return {...x, r, y:r.top - base.top, x:r.right - base.left}; }).sort((a, b) => a.y - b.y || a.x - b.x);
  side.innerHTML = '<h2>The parts of this page</h2>' + big.map(({n}, i) => `<button class="mean-note" data-i="${i}"><b><i>${i + 1}</i>${n.name}</b><small>${n.go}</small></button>`).join('');
  const cards = [...side.querySelectorAll('button')], left = base.width - 282, edge = left - 26;
  let free = 10, lines = '';
  const heights = cards.map(c => c.offsetHeight);
  big.forEach(({n, el, r, x, y}, i) => {
    const card = cards[i], dot = document.createElement('i'), ax = Math.max(12, x - 2), ay = Math.max(12, y - 9);
    Object.assign(dot, {className:'mean-dot', textContent:i + 1});
    Object.assign(dot.style, {left:ax + 'px', top:ay + 'px'});
    dot.dataset.i = i;
    wrap.append(dot);
    card.meanNote = n; card.meanEl = el;
    if (!wide) return;
    const top = Math.max(free, y - 4), cy = top + Math.min(20, heights[i] / 2), turn = Math.max(edge, ax + 16), half = (left + turn) / 2;
    card.style.top = top + 'px';
    free = top + heights[i] + 8;
    lines += `<path data-i="${i}" d="M${left} ${cy} C${half} ${cy} ${half} ${ay} ${turn} ${ay}H${ax + 20}"/><path class="end" data-i="${i}" d="M${ax + 12} ${ay}l9 -5v10z"/>`;
  });
  // The side must not be shorter than its labels.
  side.style.height = wide ? free + 'px' : '';
  wrap.style.minHeight = wide ? free + 20 + 'px' : '';
  const svg = $('.mean-lines');
  svg.setAttribute('width', base.width); svg.setAttribute('height', Math.max(base.height, free));
  svg.innerHTML = lines;
  const all = new Map(meanNow.filter(n => n.els.length).map(n => [n.name, n]));
  $('.mean-list dl').innerHTML = [...all.values()].map(n => `<div><dt>${n.name}</dt><dd>${n.say}${n.eg ? ` <b>Example.</b> ${n.eg}` : ''}</dd></div>`).join('');
}
const meanLight = i => { for (const el of document.querySelectorAll('.mean-note,.mean-dot,.mean-lines path')) el.classList.toggle('lit', i != null && el.dataset.i === String(i)); $('.mean-lines').classList.toggle('pick', i != null); };

// ---------- the box ----------
function meanHide(){
  meanPop?.remove(); meanPop = meanPinned = null;
  $('.mean-arrow')?.remove();
  document.querySelectorAll('.mean-hit').forEach(el => el.classList.remove('mean-hit'));
  meanLight(null);
}
function meanShow(note, el, pin, spot){
  meanHide();
  el.classList.add('mean-hit');
  const card = [...document.querySelectorAll('.mean-note')].find(c => c.meanNote === note);
  if (card) meanLight(card.dataset.i);
  const pop = meanPop = document.createElement('div'), tip = document.createElement('i');
  pop.className = 'mean-pop' + (pin ? ' pin' : '');
  pop.setAttribute('role', 'status');
  pop.innerHTML = `<button aria-label="Close">×</button><h3>${note.name}</h3>${note.pic ? MEAN_PICS[note.pic]() : ''}<p>${note.say}</p>${note.eg ? `<p class="eg"><b>Example.</b> ${note.eg}</p>` : ''}${note.no ? `<p class="no"><b>It does not mean</b> ${note.no}</p>` : ''}`;
  // The mouse is now over the page again. Do not open the next box at once.
  pop.firstChild.onclick = () => { meanHide(); meanQuiet = performance.now() + 400; };
  document.body.append(pop, tip);
  if (pin) meanPinned = el;
  // Under the part, or over it. Next to the mouse when the part is taller than half of the screen.
  const r = el.getBoundingClientRect(), tall = r.height > innerHeight * .5, x = tall && spot ? spot[0] : (Math.max(0, r.left) + Math.min(innerWidth, r.right)) / 2, low = tall ? (spot ? spot[1] + 14 : Math.max(r.top, 0) + 60) : r.bottom, high = tall ? low - 28 : r.top;
  const w = pop.offsetWidth, h = pop.offsetHeight, under = low + h + 18 <= innerHeight || high - h - 18 < 0, top = under ? Math.min(low + 12, innerHeight - h - 10) : high - h - 12, px = Math.min(Math.max(10, x - w / 2), innerWidth - w - 10);
  Object.assign(pop.style, {left:px + 'px', top:Math.max(10, top) + 'px'});
  tip.className = 'mean-arrow' + (under ? '' : ' down');
  Object.assign(tip.style, {left:Math.min(Math.max(px + 14, x - 8), px + w - 30) + 'px', top:(under ? Math.max(10, top) - 8 : top + h - 9) + 'px'});
}
const meanNoteAt = el => { for (let e = el; e && e !== document.body; e = e.parentElement) if (meanOf.has(e)) return [meanOf.get(e), e]; return null; };

// ---------- the page ----------
function meanBar(){
  const i = meanKeys.indexOf(meanPage(cur));
  const option = ([k, n]) => `<option value="${k}" ${k === meanKeys[i] ? 'selected' : ''}>${n}</option>`;
  $('.mean-bar').innerHTML = `<p><b>What it means.</b> ${meanWide() ? 'Follow the arrows. Move the mouse over any word, number or color to see what it means.' : 'Tap any word, number or color to see what it means.'} All stocks here are made up.</p>
    <button onclick="go('${meanKeys.at(i - 1)}')" aria-label="Page before">‹</button><select aria-label="Page" onchange="go(this.value)">${MEAN_PAGES.map(([g, l]) => `<optgroup label="${g}">${l.map(option).join('')}</optgroup>`).join('')}</select><button onclick="go('${meanKeys[(i + 1) % meanKeys.length]}')" aria-label="Next page">›</button>
    <button class="back" onclick="meanLeave()">Close the lesson</button>`;
  const head = document.querySelector('header');
  $('.mean-bar').style.setProperty('--top', getComputedStyle(head).position === 'sticky' ? head.offsetHeight + 'px' : '0px');
}
function meanLeave(){
  let back = '#home';
  try { back = sessionStorage.getItem('meanBack') || back; } catch { /* Then it is the Today page. */ }
  location.href = location.pathname + back;
}
function meanRefresh(){ meanHide(); meanMark(); meanDraw(); }
const meanSoon = () => { clearTimeout(meanWait); meanWait = setTimeout(meanRefresh, 60); };
function meanReady(){
  document.body.classList.add('mean');
  const bar = document.createElement('div'), notes = document.createElement('aside'), lines = document.createElementNS('http://www.w3.org/2000/svg', 'svg'), list = document.createElement('details');
  bar.className = 'mean-bar'; notes.className = 'mean-notes'; lines.setAttribute('class', 'mean-lines'); lines.setAttribute('aria-hidden', 'true');
  notes.setAttribute('aria-label', 'The parts of this page');
  list.className = 'card fold mean-list'; list.innerHTML = '<summary>Read all meanings of this page as a list</summary><dl></dl>';
  document.querySelector('header').after(bar);
  $('.wrap').append(notes, lines);
  $('.wrap').after(list);
  const draw = render;
  window.render = () => { draw(); meanBar(); meanSoon(); };
  // In the lesson a click explains. Only the folds open and close, so that you can read what is inside.
  const main = $('#main');
  main.addEventListener('click', e => {
    const got = meanNoteAt(e.target);
    if (e.target.closest('summary')){ setTimeout(meanSoon, 30); return; }
    e.preventDefault(); e.stopPropagation();
    if (got && meanPinned !== got[1]) meanShow(...got, true, [e.clientX, e.clientY]); else meanHide();
  }, true);
  for (const kind of ['mousedown', 'submit', 'change', 'keydown']) main.addEventListener(kind, e => { if (kind === 'keydown' ? ['Enter', ' '].includes(e.key) && !e.target.closest('summary') && e.target.matches('input,select') : e.target.closest('select,input,form')) { e.preventDefault(); e.stopPropagation(); } }, true);
  main.addEventListener('toggle', meanSoon, true);
  const over = e => { if (e.pointerType === 'touch' || meanPinned || performance.now() < meanQuiet) return; const got = meanNoteAt(e.target); if (!got) return meanHide(); if (!got[1].classList.contains('mean-hit')) meanShow(...got, false, [e.clientX, e.clientY]); };
  for (const part of [main, document.querySelector('header')]){ part.addEventListener('pointerover', over); part.addEventListener('pointerleave', () => { if (!meanPinned) meanHide(); }); }
  main.addEventListener('focusin', e => { const got = meanNoteAt(e.target); if (got && e.target.matches(':focus-visible') && !meanPinned) meanShow(...got); });
  const card = e => { const c = e.target.closest('.mean-note'); return c?.meanNote ? c : null; };
  notes.addEventListener('pointerover', e => { const c = card(e); if (c && e.pointerType !== 'touch' && !meanPinned && !c.classList.contains('lit')){ meanHide(); c.meanEl.classList.add('mean-hit'); meanLight(c.dataset.i); } });
  notes.addEventListener('pointerleave', () => { if (!meanPinned) meanHide(); });
  notes.addEventListener('click', e => { const c = card(e); if (!c) return; const r = c.meanEl.getBoundingClientRect(); if (r.top < 120 || r.bottom > innerHeight) c.meanEl.scrollIntoView({block:r.height > innerHeight * .6 ? 'start' : 'center'}); meanShow(c.meanNote, c.meanEl, true); });
  document.addEventListener('keydown', e => { if (e.key === 'Escape') meanHide(); });
  document.addEventListener('pointerdown', e => { if (meanPinned && !e.target.closest('.mean-pop,.mean-note,#main')) meanHide(); });
  window.addEventListener('scroll', () => { if (meanPop && !meanPinned) meanHide(); }, {passive:true});
  window.addEventListener('resize', () => { meanBar(); meanSoon(); });
  new ResizeObserver(meanSoon).observe(main);
  if (!meanKeys.includes(cur) && meanPage(cur) !== cur) go(meanPage(cur));
  meanBar(); meanSoon();
}
