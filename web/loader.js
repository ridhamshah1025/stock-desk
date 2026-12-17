// Sign in, load the data and your saved notes, then start the page.
(async () => {
  const $ = id => document.getElementById(id);
  const show = msg => { $('main').textContent = msg; };
  window.__save = () => {};

  const start = data => {
    window.__DATA = data;
    const s = document.createElement('script');
    s.textContent = $('app').textContent;
    document.body.appendChild(s);
  };

  // No Supabase yet: preview with the local data.json (made by job/daily.py --from).
  if (!window.CFG.url) {
    try { start(await (await fetch('data.json')).json()); }
    catch (e) { show('Not set up yet: fill in config.js.'); }
    return;
  }

  const { createClient } = await import('https://cdn.jsdelivr.net/npm/@supabase/supabase-js@2/+esm');
  const sb = createClient(window.CFG.url, window.CFG.key);

  async function load() {
    $('login').hidden = true;
    show('Loading…');
    const snap = await sb.from('snapshot').select('ticker,data');
    if (snap.error) return show('Could not load data: ' + snap.error.message);
    if (!snap.data.some(r => r.ticker === 'SPY')) return show('No data yet. Run the daily-data job once on GitHub.');
    const mine = await sb.from('user_state').select('key,value');
    if (mine.error) return show('Could not load your notes: ' + mine.error.message);
    for (const r of mine.data) localStorage.setItem('sd4:' + r.key, JSON.stringify(r.value));

    const timers = {};
    window.__save = (key, value) => {
      clearTimeout(timers[key]);
      timers[key] = setTimeout(async () => {
        const { error } = await sb.from('user_state').upsert({ key, value, updated_at: new Date().toISOString() }, { onConflict: 'user_id,key' });
        if (error) alert('Not saved: ' + error.message);
      }, 800);
    };

    start(Object.fromEntries(snap.data.map(r => [r.ticker, r.data])));
    $('out').hidden = false;
    $('out').onclick = async () => {
      await sb.auth.signOut();
      Object.keys(localStorage).filter(k => k.startsWith('sd4:')).forEach(k => localStorage.removeItem(k));
      location.reload();
    };
  }

  $('lf').onsubmit = async e => {
    e.preventDefault();
    $('lerr').textContent = '…';
    const { error } = await sb.auth.signInWithPassword({ email: $('em').value, password: $('pw').value });
    if (error) $('lerr').textContent = error.message; else load();
  };

  const { data: { session } } = await sb.auth.getSession();
  if (session) load(); else $('login').hidden = false;
})();
