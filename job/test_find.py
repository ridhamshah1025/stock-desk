"""The any-stock check: who leaves the list, who never does, and the trading days saved for the calendar."""
import datetime as dt
import os
import shutil
import subprocess
import unittest
from unittest.mock import patch

import daily
from sessions import xc

NOW = dt.datetime(2026, 12, 21, 20, tzinfo=dt.timezone.utc)
at = lambda hours: (NOW - dt.timedelta(hours=hours)).isoformat().replace('+00:00', 'Z')
HERE = os.path.dirname(os.path.abspath(__file__))


class FakeDb:
    def __init__(self, tickers, snaps, state):
        self.tickers, self.snaps, self.state, self.calls = tickers, snaps, state, []

    def __call__(self, path, body=None, prefer=None, method=None):
        self.calls.append((method or ('POST' if body else 'GET'), path, body))
        if method == 'DELETE' and path.startswith('tickers?'):
            self.tickers = [t for t in self.tickers if t != path.split('eq.')[1]]
        elif body:
            return None
        elif path.startswith('tickers?'):
            return [{'ticker': t, 'error': None} for t in self.tickers]
        elif path.startswith('snapshot?'):
            return [{'ticker': t, 'data': {'d': ['2026-12-21']}} for t in self.snaps]
        elif path.startswith('user_state?select=value'):
            return [{'value': r['value']} for r in self.state if r['key'] == 'checkOnly']
        elif path.startswith('user_state?'):
            return self.state


def state(marks, journal=(), uid='me'):
    return [{'user_id': uid, 'key': 'checkOnly', 'value': marks}, {'user_id': uid, 'key': 'journal', 'value': list(journal)}]


class CheckOnly(unittest.TestCase):
    def run_changes(self, db):
        with patch('daily.db', db), patch('daily.dt.datetime', wraps=dt.datetime) as clock:
            clock.now.return_value = NOW
            uid, marks = daily.check_marks()
            return uid, marks, daily.changes(marks)

    def test_leaves_after_one_day(self):
        db = FakeDb(['SPY', 'AAPL', 'SNOW', 'NET'], ['SPY', 'AAPL', 'SNOW', 'NET'], state({'SNOW': at(25), 'NET': at(23)}))
        uid, marks, (want, new, gone, _) = self.run_changes(db)
        self.assertEqual((want, new, gone), (['SPY', 'AAPL', 'NET'], [], ['SNOW']))
        self.assertEqual(set(marks), {'SNOW', 'NET'})                       # both stay out of messages and practice trades
        self.assertFalse([c for c in db.calls if c[0] != 'GET'])            # looking changes nothing

    def test_leaves_even_when_it_never_loaded(self):
        db = FakeDb(['SPY', 'ZZZZ'], ['SPY'], state({'ZZZZ': at(30)}))
        self.assertEqual(self.run_changes(db)[2][:3], (['SPY'], [], ['ZZZZ']))

    def test_never_removed(self):
        for name, marks, journal in [
            ('no mark', {}, []),
            ('SPY', {'SPY': at(99)}, []),
            ('open trade', {'AAPL': at(99)}, [{'t': 'AAPL', 'exit': ''}]),
            ('unreadable time', {'AAPL': 'soon'}, []),
            ('no zone', {'AAPL': '2026-12-01T10:00:00'}, []),
        ]:
            with self.subTest(name):
                db = FakeDb(['SPY', 'AAPL'], ['SPY', 'AAPL'], state(marks, journal))
                self.assertEqual(self.run_changes(db)[2][:3], (['SPY', 'AAPL'], [], []))

    def test_a_closed_trade_does_not_hold_it(self):
        db = FakeDb(['SPY', 'AAPL'], ['SPY', 'AAPL'], state({'AAPL': at(99)}, [{'t': 'AAPL', 'exit': 3.2}]))
        self.assertEqual(self.run_changes(db)[2][2], ['AAPL'])

    def test_two_accounts_touch_nothing(self):
        db = FakeDb(['SPY', 'AAPL'], ['SPY', 'AAPL'], state({'AAPL': at(99)}) + state({'AAPL': at(99)}, uid='other'))
        self.assertEqual(self.run_changes(db)[:2], (None, {}))

    def test_removal_clears_only_its_own_mark(self):
        db = FakeDb(['SPY', 'SNOW', 'NET'], [], state({'SNOW': at(25), 'NET': at(2)}))
        with patch('daily.db', db):
            daily.end_checks('me', ['SNOW'])
        self.assertEqual(db.tickers, ['SPY', 'NET'])
        self.assertEqual([c[2][0]['value'] for c in db.calls if c[2]], [{'NET': at(2)}])


class TradingDays(unittest.TestCase):
    def test_holidays_and_weekends_are_left_out(self):
        days = daily.around(xc.get_calendar('XNYS'), '2026-12-21')
        self.assertNotIn('2026-12-25', days)
        self.assertNotIn('2026-12-26', days)
        self.assertEqual(sorted(set(days)), days)
        ahead = [d for d in days if d >= '2026-12-22']
        self.assertEqual(ahead[:5], ['2026-12-22', '2026-12-23', '2026-12-24', '2026-12-28', '2026-12-29'])
        self.assertGreaterEqual(len([d for d in days if d < '2026-12-21']), 10)


JS = """
const { listActions } = require(process.argv[1]);
const saved = { marks: {OLD: '2026-12-01T00:00:00Z'}, list: ['SPY'], fail: null };
const table = name => {
  const q = { op: 'select' };
  const run = () => {
    if (saved.fail === name + ':' + q.op) return { error: { message: 'offline' } };
    if (name === 'user_state' && q.op === 'select') return { data: { value: {...saved.marks} } };
    if (name === 'user_state') { saved.marks = q.row.value; return {}; }
    if (q.op === 'insert') { if (saved.list.includes(q.row.ticker)) return { error: { code: '23505' } }; saved.list.push(q.row.ticker); return {}; }
    if (q.op === 'delete') { saved.list = saved.list.filter(t => t !== q.t); return {}; }
  };
  const chain = { select: () => chain, eq: (k, v) => { q.t = v; return chain; }, maybeSingle: async () => run(),
    upsert: async row => { q.op = 'upsert'; q.row = row; return run(); }, insert: async row => { q.op = 'insert'; q.row = row; return run(); },
    delete: () => { q.op = 'delete'; return chain; }, then: (ok, bad) => Promise.resolve(run()).then(ok, bad) };
  return chain;
};
(async () => {
  const win = { __list: [{ticker: 'SPY'}], __private: {} }, A = listActions({ from: table }, 'me', win), out = [];
  const log = async (name, p) => out.push([name, await p || 'ok', [...saved.list], Object.keys(saved.marks).sort(), win.__list.map(r => r.ticker)]);
  await log('check', A.check('SNOW'));
  await log('check again', A.check('SNOW'));
  await log('keep', A.keep('SNOW'));
  await log('check 2', A.check('NET'));
  await log('add a checked stock', A.add('NET'));
  await log('add with an old mark', A.add('OLD'));
  saved.fail = 'user_state:upsert';
  await log('mark cannot be saved', A.check('DDOG'));
  saved.fail = 'user_state:select';
  await log('marks cannot be read', A.add('CRWD'));
  saved.fail = null;
  await log('check 3', A.check('HOOD'));
  await log('remove', A.remove('HOOD'));
  saved.list.push('ELSE');
  await log('added on another device', A.check('ELSE'));
  console.log(JSON.stringify(out));
})();
"""

SAVE_JS = """
const { accountSaver, sendSmallSaves } = require(process.argv[1]);
const rows = [], warnings = [], out = {}, wait = ms => new Promise(r => setTimeout(r, ms));
let slow = 0, fail = false;
const sb = { from: () => ({ upsert: async row => {
  const ms = slow; slow = 0; await wait(ms);
  if (fail) { fail = false; return { error: { message: 'offline' } }; }
  rows.push([row.key, row.value]); return {};
} }) };
(async () => {
  const save = accountSaver(sb, m => warnings.push(m));
  save('stars', ['AMZN'], true); await wait(20); out['at once'] = [...rows];
  rows.length = 0; slow = 60; save('stars', ['AMZN'], true); save('stars', [], true); await wait(150); out['order'] = [...rows];
  save('acc', 100); save('acc', 200); await wait(20); out['typing waits'] = rows.length;
  await wait(900); out['typing saved once'] = rows.length === 3 && rows[2];
  fail = true; save('stars', ['QQQ'], true); save('stars', ['SPY'], true); await wait(50);
  out['warnings'] = warnings; out['after a failure'] = rows.at(-1);
  const sent = []; global.fetch = (u, o) => sent.push(!!o.keepalive);
  const state = 'https://x.test/rest/v1/user_state?on_conflict=user_id%2Ckey';
  sendSmallSaves(state, { method: 'POST', body: '{}' });
  sendSmallSaves(state, { method: 'POST', body: 'x'.repeat(5000) });
  sendSmallSaves(state, { method: 'GET' });
  sendSmallSaves('https://x.test/auth/v1/token', { method: 'POST', body: '{}' });
  out['keepalive'] = sent;
  console.log(JSON.stringify(out));
})();
"""


@unittest.skipUnless(shutil.which('node'), 'node is not installed')
class SiteActions(unittest.TestCase):
    def test_a_wanted_stock_is_never_marked(self):
        import json
        run = subprocess.run(['node', '-e', JS, os.path.join(HERE, '..', 'web', 'checks.js')], capture_output=True, text=True, timeout=30)
        self.assertEqual(run.returncode, 0, run.stderr)
        got = {name: rest for name, *rest in json.loads(run.stdout)}
        self.assertEqual(got['check'], ['ok', ['SPY', 'SNOW'], ['OLD', 'SNOW'], ['SPY', 'SNOW']])
        self.assertEqual(got['check again'][0], 'SNOW is already on your list.')
        self.assertEqual(got['keep'][:3], ['ok', ['SPY', 'SNOW'], ['OLD']])
        self.assertEqual(got['add a checked stock'], ['NET is already on your list.', ['SPY', 'SNOW', 'NET'], ['OLD'], ['SPY', 'SNOW', 'NET']])
        self.assertEqual(got['add with an old mark'][:3], ['ok', ['SPY', 'SNOW', 'NET', 'OLD'], []])
        self.assertEqual(got['mark cannot be saved'][:2], ['Not started: offline', ['SPY', 'SNOW', 'NET', 'OLD']])
        self.assertEqual(got['marks cannot be read'][:2], ['offline', ['SPY', 'SNOW', 'NET', 'OLD']])
        self.assertEqual(got['remove'][1:3], [['SPY', 'SNOW', 'NET', 'OLD'], []])
        self.assertEqual(got['added on another device'][0], 'ELSE is already on your list.')
        self.assertEqual(got['added on another device'][2], [])

    def test_a_star_saves_at_once_and_in_order(self):
        import json
        run = subprocess.run(['node', '-e', SAVE_JS, os.path.join(HERE, '..', 'web', 'checks.js')], capture_output=True, text=True, timeout=30)
        self.assertEqual(run.returncode, 0, run.stderr)
        got = json.loads(run.stdout)
        self.assertEqual(got['at once'], [['stars', ['AMZN']]])
        self.assertEqual(got['order'], [['stars', ['AMZN']], ['stars', []]])
        self.assertEqual(got['typing waits'], 2)
        self.assertEqual(got['typing saved once'], ['acc', 200])
        self.assertEqual(got['warnings'], ['Not saved: offline'])
        self.assertEqual(got['after a failure'], ['stars', ['SPY']])
        self.assertEqual(got['keepalive'], [True, False, False, False])


if __name__ == '__main__':
    unittest.main()
