// Load the data for everyone. Signing in adds saved notes and the stock list.
(async () => {
  const $ = id => document.getElementById(id);
  const show = msg => { $('main').textContent = msg; };
  const retry = msg => {
    show('');
    const text = document.createElement('p'), button = document.createElement('button');
    text.textContent = msg;
    text.setAttribute('role','alert');
    button.textContent = 'Try again';
    button.className = 'primary';
    button.onclick = () => location.reload();
    $('main').append(text,button);
  };
  window.__save = () => {};
  window.__user = false;
  window.__list = [];

  const start = data => {
    window.__PULSE = window.__PULSE || data._pulse || null;   // news, analyst calls, hourly prices (job/pulse.py)
    delete data._pulse;
    if (window.applyLiveEarn) applyLiveEarn(data, window.__PULSE);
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

  show('Loading…');
  let sb, session, snap;
  try {
    const { createClient } = await import('https://cdn.jsdelivr.net/npm/@supabase/supabase-js@2/+esm');
    sb = createClient(window.CFG.url, window.CFG.key);
    const auth = await sb.auth.getSession();
    if (auth.error) throw auth.error;
    session = auth.data.session;
    snap = await sb.from('snapshot').select('ticker,data');
    if (snap.error) throw snap.error;
  } catch {
    return retry('Could not load Stock Desk. Check your connection and try again.');
  }
  if (!snap.data.some(r => r.ticker === 'SPY')) return show('No data yet. Run the daily-data job once on GitHub.');
  window.__PULSE = snap.data.find(r => r.ticker === '_pulse')?.data || null;
  let rows = snap.data.filter(r => r.ticker !== '_pulse');

  // Never hydrate account trades into the browser's shared journal cache.
  const owner = session?.user.id;
  sb.auth.onAuthStateChange((event, current) => {
    if (owner && current?.user.id !== owner) {
      window.__journal = [];
      window.__optPlans = {};
      window.__private = {};
      Object.keys(localStorage).filter(k => k.startsWith('sd4:') && k !== 'sd4:journal')
        .forEach(k => localStorage.removeItem(k));
      show('Account changed. Reloading…');
      location.reload();
    }
  });
  if (session) {
    window.__user = true;
    const list = await sb.from('tickers').select('ticker,error').order('created_at');
    if (!list.error && list.data.length) {
      window.__list = list.data;
      rows = rows.filter(r => list.data.some(t => t.ticker === r.ticker));
    }
    const mine = await sb.from('user_state').select('key,value').eq('user_id',owner);
    if (mine.error) return retry('Could not load your saved notes. Please try again.');
    window.__journal = [];
    window.__optPlans = {};
    window.__private = {};
    for (const r of mine.data) {
      if (r.key === 'journal') window.__journal = r.value;
      else if (r.key === 'optPlans') window.__optPlans = r.value || {};
      else if (/^(optSettings|acc|risk|paper|scanPrefs|dirView|watchNow|watchSent|priceAlerts|levelSent|earlyList|goal:.*)$/.test(r.key)) window.__private[r.key]=r.value;
      else localStorage.setItem('sd4:' + r.key, JSON.stringify(r.value));
    }
    window.__writeJournal = async value => {
      const { error } = await sb.from('user_state').upsert({
        user_id: owner, key: 'journal', value, updated_at: new Date().toISOString()
      }, { onConflict: 'user_id,key' });
      if (error) throw error;
    };
    const timers = {};
    window.__save = (key, value) => {
      clearTimeout(timers[key]);
      timers[key] = setTimeout(async () => {
        const { error } = await sb.from('user_state').upsert({ key, value, updated_at: new Date().toISOString() }, { onConflict: 'user_id,key' });
        if (error) alert('Not saved: ' + error.message);
      }, 800);
    };
    window.__add = async ticker => {
      const { error } = await sb.from('tickers').insert({ ticker });
      if (error) return error.code === '23505' ? ticker + ' is already on your list.' : error.message;
      window.__list.push({ ticker, error: null });
    };
    window.__remove = async ticker => {
      const { error } = await sb.from('tickers').delete().eq('ticker', ticker);
      if (error) return error.message;
      window.__list = window.__list.filter(t => t.ticker !== ticker);
    };
    $('out').hidden = false;
    $('out').onclick = async () => {
      if (window.__journalBusy) return alert('Wait for your journal to finish saving.');
      const { error } = await sb.auth.signOut();
      if (error) alert('Could not sign out. Please try again.');
    };
  } else {
    $('in').hidden = false;
  }

  let opener;
  const background = document.querySelectorAll('header,.wrap');
  const open = () => {
    opener = document.activeElement;
    background.forEach(el=>el.inert = true);
    $('login').hidden = false;
    $('em').focus();
  };
  const close = () => {
    if ($('login').hidden) return;
    $('login').hidden = true;
    $('pw').value = '';
    $('pw').type = 'password';
    $('peek').textContent = 'Show';
    $('lerr').textContent = '';
    background.forEach(el=>el.inert = false);
    (opener?.isConnected && opener !== document.body ? opener : $('in')).focus({preventScroll:true});
  };
  window.__signin = open;
  $('in').onclick = open;
  $('lx').onclick = close;
  $('login').onclick = e => { if (e.target === $('login')) close(); };
  document.addEventListener('keydown', e => { if (e.key === 'Escape') close(); });
  window.addEventListener('popstate',close);
  $('peek').onclick = () => {
    const reveal = $('pw').type === 'password';
    $('pw').type = reveal ? 'text' : 'password';
    $('peek').textContent = reveal ? 'Hide' : 'Show';
  };
  $('lf').onsubmit = async e => {
    e.preventDefault();
    $('lerr').textContent = 'Signing in…';
    const { error } = await sb.auth.signInWithPassword({ email: $('em').value, password: $('pw').value });
    if (error) $('lerr').textContent = error.message === 'Invalid login credentials' ? 'Wrong email or password.' : error.message;
    else location.reload();
  };

  const order = window.__list.map(t => t.ticker);
  if (order.length) rows.sort((a, b) => order.indexOf(a.ticker) - order.indexOf(b.ticker));
  start(Object.fromEntries(rows.map(r => [r.ticker, r.data])));

  // The 15-minute job (pulse) saves prices, IV, news and earnings: pick them up without a reload.
  setInterval(async () => {
    if (document.hidden) return;
    const r = await sb.from('snapshot').select('data').eq('ticker', '_pulse').maybeSingle();
    const p = r.data?.data;
    if (!p || p.at === window.__PULSE?.at) return;
    window.__PULSE = p;
    if (window.applyLiveEarn) applyLiveEarn(window.__DATA, p);
    const typing = ['INPUT', 'TEXTAREA', 'SELECT'].includes(document.activeElement?.tagName);
    if (!typing && typeof cur !== 'undefined' && ['home', 'stocks', 'calendar', 'setups'].includes(cur)) render();
  }, 5 * 60 * 1000);
})();
