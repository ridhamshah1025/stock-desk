// Star lists. The first list is the old key "stars". More lists and the message switches are in "starSets":
// {name, tell, best, lists:[{id, name, t:[...], tell}]}. The evening job (job/stars.py) reads both and writes "starNow".
let starList = '', starEdit = '', starFind = '';
const MOST_LISTS = 8;
const starSets = () => store.get('starSets', {});
const starLists = () => { const s = starSets(); return [{id:'', name:s.name || 'My stars', t:store.get('stars', []), tell:s.tell !== false}, ...(s.lists || []).map(l => ({...l, tell:l.tell !== false}))]; };
const inStars = (t, id) => starLists().some(l => (id === true || id === 'all' || l.id === (id === 'main' ? '' : id)) && l.t.includes(t));
function saveLists(change){ const s = structuredClone(starSets()); s.lists ||= []; change(s); store.set('starSets', s, true); }
function putStar(id, t, on){
  const next = list => on ? [...list.filter(x => x !== t), t] : list.filter(x => x !== t);
  if (!id) store.set('stars', next(store.get('stars', [])), true);
  else saveLists(s => { const l = s.lists.find(l => l.id === id); if (l) l.t = next(l.t); });
  render();
}

// ---------- the star button ----------
// One list: a tap is enough. More lists: a small menu asks which ones.
function toggleStar(t, button){
  if (noAccount()) return window.__signin();
  if (starLists().length === 1) return putStar('', t, !starred(t));
  const open = $('#star-menu')?.dataset.t === t;
  closeStarMenu();
  if (open || !button) return;
  const box = document.createElement('div'), at = button.getBoundingClientRect();
  Object.assign(box, {id:'star-menu', className:'star-menu'});
  box.dataset.t = t;
  box.setAttribute('role', 'dialog');
  box.setAttribute('aria-label', `Star lists of ${t}`);
  box.innerHTML = `<b>${esc(t)}</b>${starLists().map(l => `<label><input type="checkbox" ${l.t.includes(t) ? 'checked' : ''} onchange="putStar('${l.id}','${t}',this.checked)">${esc(l.name)}</label>`).join('')}<button onclick="closeStarMenu()">Done</button>`;
  document.body.append(box);
  box.style.left = Math.max(8, Math.min(at.left, innerWidth - box.offsetWidth - 8)) + 'px';
  box.style.top = (at.bottom + box.offsetHeight + 8 > innerHeight ? Math.max(8, at.top - box.offsetHeight - 6) : at.bottom + 6) + 'px';
  box.querySelector('input').focus({preventScroll:true});
}
function closeStarMenu(){ $('#star-menu')?.remove(); }
document.addEventListener('pointerdown', e => { if (!e.target.closest('#star-menu,.star')) document.getElementById('star-menu')?.remove(); });
document.addEventListener('keydown', e => { if (e.key === 'Escape') document.getElementById('star-menu')?.remove(); });
window.addEventListener('hashchange', () => document.getElementById('star-menu')?.remove());
window.addEventListener('scroll', () => document.getElementById('star-menu')?.remove(), {passive:true});

// The filter on the other pages. `act` is the call, with % for the value: one list is a button, more lists are a choice.
function starPick(value, act){
  const lists = starLists();
  if (lists.length === 1 || noAccount()) return `<button class="${value ? 'on' : ''}" aria-pressed="${!!value}" onclick="${act.replace('%', !value)}">★ My stars</button>`;
  return `<select class="field star-pick ${value ? 'on' : ''}" aria-label="Star list" onchange="${act.replace('%', 'this.value')}"><option value="">★ Any stock</option><option value="all" ${value === true || value === 'all' ? 'selected' : ''}>★ All my lists</option>${lists.map(l => `<option value="${l.id || 'main'}" ${value === (l.id || 'main') ? 'selected' : ''}>★ ${esc(l.name)}</option>`).join('')}</select>`;
}

// ---------- the page ----------
const starOpen = () => starLists().find(l => l.id === starList) || starLists()[0];
function pickList(id){ starList = id; starEdit = ''; render(); }
function editList(what){ starEdit = starEdit === what ? '' : what; render(); $('#star-name')?.focus(); }
function nameList(){
  const name = $('#star-name').value.trim().slice(0, 24), lists = starLists(), making = starEdit === 'new', say = text => { $('#star-say').textContent = text; };
  if (!name) return say('Type a name first.');
  if (lists.some(l => l.name.toLowerCase() === name.toLowerCase() && (making || l.id !== starOpen().id))) return say('You already have a list with this name.');
  if (making){ const id = 'l' + Date.now().toString(36); saveLists(s => s.lists.push({id, name, t:[], tell:true})); starList = id; }
  else { const id = starOpen().id; saveLists(s => { if (id) s.lists.find(l => l.id === id).name = name; else s.name = name; }); }
  starEdit = '';
  render();
}
function dropList(){ const id = starOpen().id; saveLists(s => { s.lists = s.lists.filter(l => l.id !== id); }); for (const p of [scanPick, bestPick, earnPick]) if (p.star === id) delete p.star; starList = starEdit = ''; render(); }
function tellList(on){ const id = starOpen().id; saveLists(s => { if (id) s.lists.find(l => l.id === id).tell = on; else s.tell = on; }); render(); }
function tellBest(on){ saveLists(s => { s.best = on; }); render(); }
function starStage(r, f){
  const k = bestNow(r, f);
  return k ? `<span class="trend ${BEST_NOW[k][1]}" title="${SCAN_TABS[k][1](f)}">${BEST_NOW[k][0]}</span>${r.new?.[f] === k ? ' <i class="is-new">New</i>' : ''}<small>$${f2(scanLevel(r, k, f))}, ${levelWord(r, k, f)}</small>` : '<span class="mute">Nothing now</span>';
}
function starRow(t){
  const r = scanList.rows[t], S = DATA[t], name = r?.n || S?.name || '', off = `<td class="c-off"><button class="star" aria-label="Take ${esc(t)} off this list" title="Take it off this list" onclick="event.stopPropagation();putStar('${starOpen().id}','${t}',false)">★</button></td>`;
  const first = `<td><span class="best-name"><span><button class="link" aria-label="Open ${esc(t)}">${esc(t)}</button><small title="${esc(name)}">${esc(name)}</small></span></span></td>`;
  if (!r) return `<tr data-t="${t}" onclick="go('${S ? t : 'scan:' + t}')">${first}<td class="c-price">${S ? `$${f2(S.c.at(-1))}` : '—'}</td><td class="c-day"><span class="mute">Not in the evening check</span></td><td class="c-week"></td><td class="c-mo"></td><td class="c-rep"></td>${off}</tr>`;
  const n = reportIn(r), E = earnAll?.next?.[t];
  return `<tr data-t="${t}" onclick="openFrom('stars','${t}')">${first}<td class="c-price">$${f2(r.p)}<small class="day ${tone(dailyChange(r))}">${arrow(dailyChange(r))}</small></td>
    <td class="c-day">${starStage(r, 'D')}</td><td class="c-week">${starStage(r, 'W')}</td><td class="c-mo ${tone(r.mo)}">${bigMove(r.mo)}</td>
    <td class="c-rep">${n == null ? '<span class="mute">Not known</span>' : `<b class="${n <= REPORT_SOON ? 'gold' : ''}">${shortDay(r.rep)}</b><small>${n < 1 ? 'today' : n === 1 ? 'tomorrow' : `in ${n} days`}${E?.x != null ? `, ${plusMinus(E.x)}` : ''}</small>`}</td>${off}</tr>`;
}
const STAR_ORDER = ['conf', 'broke', 'near', 'down', 'broken', 'fail', 'sup'];
function starSorted(list){
  const R = scanList.rows, rank = t => !R[t] ? 99 : (R[t].new ? 0 : 20) + (STAR_ORDER.indexOf(bestNow(R[t])) + 8) % 8;
  return [...list].sort((a, b) => rank(a) - rank(b) || a.localeCompare(b));
}
// Add a stock without leaving the page.
function drawStarFound(){
  const el = $('#star-found'), q = starFind.trim(), rows = scanMatches(starFind), list = starOpen();
  el.innerHTML = !q ? '' : rows.length ? rows.map(([t, r]) => `<button onclick="starFind='';putStar('${list.id}','${t}',${!list.t.includes(t)})"><b>${list.t.includes(t) ? '★' : '☆'} ${esc(t)}</b><span>${esc(r.n)}</span><span>$${f2(r.p)}</span></button>`).join('') : '<p class="mute small">Not in the evening check. It has US stocks worth $300 million or more, at $3 or higher.</p>';
}
function starsPage(){
  const top = body => `<div class="col full stocks-page scan-page best-page stars-page"><div class="st-top"><h1>My stars</h1>${stockSwitch('stars')}</div>${body}</div>`, wait = scanWait();
  if (wait) return top(wait);
  if (!earnAll && !earnLoad && window.__scan) loadEarn().then(() => cur === 'stars' && render());
  const lists = starLists(), list = starOpen(), rows = starSorted(list.t), sets = starSets(), fresh = rows.filter(t => scanList.rows[t]?.new).length;
  const box = (on, act, text) => `<label class="tell"><input type="checkbox" role="switch" ${on ? 'checked' : ''} onchange="${act}(this.checked)"><i aria-hidden="true"></i><span>${text}</span></label>`;
  return top(`<div class="st-top star-bar"><div class="sc-chips" role="group" aria-label="Lists">${lists.map(l => `<button class="${l.id === list.id ? 'on' : ''}" aria-pressed="${l.id === list.id}" onclick="pickList('${l.id}')">★ ${esc(l.name)} <span>${l.t.length}</span></button>`).join('')}${lists.length <= MOST_LISTS ? `<button class="${starEdit === 'new' ? 'on' : ''}" aria-expanded="${starEdit === 'new'}" onclick="editList('new')">+ New list</button>` : ''}</div>
      <div class="scan-search"><input class="field sc-find" id="star-find" type="search" autocomplete="off" placeholder="Add a stock, like COST" aria-label="Add a stock to this list" value="${esc(starFind)}" oninput="starFind=this.value;drawStarFound()" onkeydown="if(event.key==='Enter'&&scanMatches(starFind)[0]){const t=scanMatches(starFind)[0][0];starFind='';putStar(starOpen().id,t,true)}"><div id="star-found"></div></div></div>
    ${starEdit === 'new' || starEdit === 'name' ? `<form class="card star-form" onsubmit="event.preventDefault();nameList()"><label for="star-name">${starEdit === 'new' ? 'Name of the new list' : 'New name'}</label><input class="field" id="star-name" maxlength="24" value="${starEdit === 'name' ? esc(list.name) : ''}" placeholder="${starEdit === 'new' ? 'Like Swing or Long term' : ''}"><button class="primary">Save</button><button type="button" onclick="editList('')">Cancel</button><p id="star-say" class="bad" role="alert"></p></form>` : ''}
    ${starEdit === 'drop' ? `<div class="card star-form"><p>Delete the list <b>${esc(list.name)}</b>? Its ${list.t.length} star${list.t.length === 1 ? '' : 's'} go too.</p><button class="primary" onclick="dropList()">Yes, delete it</button><button onclick="editList('')">Keep it</button></div>` : ''}
    <section class="card stock-table easy best-table star-table"><div class="best-head"><h2>${esc(list.name)}</h2><p class="mute small">${rows.length ? `${fresh ? `${fresh} changed at the last close. ` : 'Nothing changed at the last close. '}Close of ${niceDay(scanList.asof)}.` : ''}</p>
        <div class="sc-chips"><button onclick="editList('name')">Rename</button>${list.id ? `<button onclick="editList('drop')">Delete list</button>` : ''}</div></div>
      ${rows.length ? `<table aria-label="${esc(list.name)}"><thead><tr><th>Stock</th><th class="c-price">Price</th><th class="c-day">Days chart</th><th class="c-week">Weeks chart</th><th class="c-mo">1 month</th><th class="c-rep">Next report</th><th class="c-off" aria-label="Take off this list"></th></tr></thead><tbody>${rows.map(starRow).join('')}</tbody></table>` : `<p class="best-none">No stars on this list yet. Type a stock in the box above, or tap ☆ on any stock page.</p>`}</section>
    <div class="card star-tell"><h2>Telegram</h2>${box(list.tell, 'tellList', `Tell me when a stock on <b>${esc(list.name)}</b> changes`)}${box(sets.best !== false, 'tellBest', 'Tell me the best 5 new breakouts of the whole market')}
      <p class="mute small">You get one message after the evening check, about 5 PM New York time. It comes only when there is something to say.</p></div>
    <details class="card fold" id="star-help"><summary>What this means</summary>
      <p><b>A change</b> means a stock came close to breaking out, broke out, got confirmed, failed, or broke its support. The message also names your stars that report on the next trading day. On the last day of the week it names the whole next week.</p>
      <p><b>Not in the evening check</b> means the app has no news for it here, so it brings no message. Funds like SPY are not in it.</p>
      <p><b>New</b> means it happened at the last close. The weeks chart can only change on the last trading day of a week.</p>
      <p><b>The best 5</b> are the breakouts of that day with the most good signs. We have not tested if they make money. It is not a list to buy.</p></details>`);
}

// ---------- the Today page ----------
// What the evening message said, for the last close only.
function starCard(){
  const n = store.get('starNow', null);
  if (noAccount() || !n || n.asof !== barDate('SPY') || !(n.items?.length || n.next?.length)) return '';
  const line = (t, say, tag) => `<button class="row-link" onclick="openFrom('stars','${esc(t)}')"><span><b>★ ${esc(t)}</b><small>${esc(say)}</small></span>${tag}</button>`;
  return `<h2>Your stars</h2><div class="list">${(n.items || []).slice(0, 4).map(x => line(x.t, x.say, `<span class="trend ${BEST_NOW[x.k]?.[1] || ''}">${BEST_NOW[x.k]?.[0] || ''}</span>`)).join('')}${(n.next || []).slice(0, 3).map(x => line(x.t, 'Reports earnings. The price can jump', `<small class="when">${shortDay(x.d)}</small>`)).join('')}</div><p><button class="link" onclick="go('stars')">See all my stars →</button></p>`;
}
