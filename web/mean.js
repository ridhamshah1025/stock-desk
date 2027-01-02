// "What it means": every page of the site again, with made-up stocks, arrows and a box that explains each part.
// Opens with ?learn. It never talks to the account: the data is example.json (made by tests/make_example.py), and the clock stands still.
// Only this small file loads on the normal pages. The rest is in mean-page.js and mean-notes.js.
const MEAN_ON = new URLSearchParams(location.search).has('learn');
// The lesson for a page. One stock page looks like every other one, so the lesson shows its example stock.
const meanPage = key => key.startsWith('scan:') ? 'scan:LEMO' : isExplain(key) ? 'explain' : isBest(key) ? 'best' : key.startsWith('learn:') ? 'guide' : DATA[key] ? DATA[key].etf ? 'SPY' : 'LEMO' : key;
function meanOpen(key = meanPage(cur)){
  try { sessionStorage.setItem('meanBack', location.hash || '#home'); } catch { /* The way back is then the Today page. */ }
  location.href = location.pathname + '?learn#' + key;
}
const meanLoad = (tag, set) => new Promise((ok, no) => { const el = Object.assign(document.createElement(tag), set, {onload:ok, onerror:no}); document.head.append(el); });
async function meanStart(start){
  const box = new Map(), theme = (() => { try { return localStorage.getItem('sd4theme'); } catch { return null; } })();
  if (theme) box.set('sd4theme', theme);
  // The real saved settings stay out of the lesson, and the lesson saves nothing.
  const fake = {getItem:k => box.has(k) ? box.get(k) : null, setItem:(k, v) => void box.set(k, String(v)), removeItem:k => void box.delete(k), clear:() => box.clear(), key:i => [...box.keys()][i] ?? null, get length(){ return box.size; }};
  Object.defineProperty(window, 'localStorage', {configurable:true, get:() => fake});
  const get = async () => { const r = await fetch('example.json'); if (!r.ok) throw new Error(r.status); return r.json(); };
  const [X] = await Promise.all([get(), meanLoad('link', {rel:'stylesheet', href:'mean.css'}), meanLoad('script', {src:'mean-notes.js'}), meanLoad('script', {src:'mean-page.js'})]);
  const now = Date.parse(X.now), Real = Date;
  window.Date = class extends Real { constructor(...a){ if (a.length) super(...a); else super(now); } static now(){ return now; } };
  for (const k of Object.keys(MARKET_THEMES)) delete MARKET_THEMES[k];
  Object.assign(MARKET_THEMES, X.themes);
  themeMembers.splice(0, Infinity, ...Object.entries(X.themes).map(([k, v]) => [k, new Set(v.split(' '))]));
  Object.assign(window, {__user:true, __demo:true, __PULSE:X.pulse, __journal:X.journal, __optPlans:X.plans, __private:X.private, __list:Object.keys(X.data).map(ticker => ({ticker, error:null})),
    __scan:async k => structuredClone(X.scan[k] || null), __save:() => {}, __signin:() => {}});
  start(X.data);
  meanReady();
}
