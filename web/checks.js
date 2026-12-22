// Changes to the stock list, for the signed-in owner. "Check only" stocks carry a mark in user_state (checkOnly = {ticker: time});
// the evening and hourly job take them off the list after one day (job/daily.py old_checks).
// Order matters: a stock is marked only after this page added it itself, and a mark is cleared before a stock is kept,
// so a stock you want to keep is never removed by mistake.
function listActions(sb, owner, win){
  const row = value => ({ user_id: owner, key: 'checkOnly', value, updated_at: new Date().toISOString() });
  const change = async edit => {
    // Read the saved marks first: another device may have changed them.
    const now = await sb.from('user_state').select('value').eq('user_id', owner).eq('key', 'checkOnly').maybeSingle();
    if (now.error) return now.error.message;
    const marks = {...(now.data?.value || {})}, before = JSON.stringify(marks);
    edit(marks);
    if (JSON.stringify(marks) !== before) {
      const { error } = await sb.from('user_state').upsert(row(marks), { onConflict: 'user_id,key' });
      if (error) return error.message;
    }
    win.__private.checkOnly = marks;
  };
  const keep = t => change(m => { delete m[t]; });
  const remove = async t => {
    const { error } = await sb.from('tickers').delete().eq('ticker', t);
    if (error) return error.message;
    win.__list = win.__list.filter(r => r.ticker !== t);
    await keep(t);
  };
  const insert = async t => {
    const { error } = await sb.from('tickers').insert({ ticker: t });
    if (error) return error.code === '23505' ? t + ' is already on your list.' : error.message;
    win.__list.push({ ticker: t, error: null });
  };
  const add = async t => await keep(t) || await insert(t);
  const check = async t => {
    if (win.__list.some(r => r.ticker === t)) return t + ' is already on your list.';
    const failed = await insert(t);
    if (failed) return failed;
    const unmarked = await change(m => { m[t] = new Date().toISOString(); });
    if (unmarked) { await remove(t); return 'Not started: ' + unmarked; }
  };
  return { add, remove, check, keep };
}
// Settings wait 0.8 seconds, so typing does not send every letter. With now = true (a star) the save starts at once,
// one after the other, so two quick taps cannot land in the wrong order.
function accountSaver(sb, warn){
  const timers = {};
  let queue = Promise.resolve();
  const put = async (key, value) => {
    const { error } = await sb.from('user_state').upsert({ key, value, updated_at: new Date().toISOString() }, { onConflict: 'user_id,key' });
    if (error) warn('Not saved: ' + error.message);
  };
  return (key, value, now) => {
    clearTimeout(timers[key]);
    if (now) queue = queue.then(() => put(key, value));
    else timers[key] = setTimeout(() => put(key, value), 800);
  };
}
// The browser finishes a small save even when the page closes right after the tap. It allows this only for small requests.
const sendSmallSaves = (url, o = {}) =>
  fetch(url, o.method === 'POST' && String(url).includes('/user_state') && (o.body || '').length < 4000 ? { ...o, keepalive: true } : o);
if (typeof module !== 'undefined') module.exports = { listActions, accountSaver, sendSmallSaves };
