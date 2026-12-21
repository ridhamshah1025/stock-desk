"""Warnings, live price levels, the timer guard and the market facts behind them."""
import datetime as dt
import os
import subprocess
import sys
import unittest
from unittest.mock import patch

import cautions
import daily
import options_desk as od
import watch
from test_options_desk import TODAY, board, stock


class Cautions(unittest.TestCase):
    def keys(self, x):
        return [w['k'] for w in x['warn']]

    def test_quiet_market_has_no_warning(self):
        d = stock(zones=[{'lo': 93, 'hi': 95, 'kind': 'S'}, {'lo': 120, 'hi': 122, 'kind': 'R'}])
        self.assertEqual(self.keys(od.build(d, board(), TODAY)), [])

    def test_event_vix_dividend_week(self):
        mood = cautions.market_mood(
            {'econ': [{'d': '2026-12-21', 't': 'Core CPI m/m'}, {'d': '2026-12-21', 't': 'CPI y/y'},
                      {'d': '2026-12-30', 't': 'Non-Farm Employment Change'}, {'d': '2026-12-21', 't': 'Housing Starts'}]},
            [15] * 60 + [15, 15, 15, 15, 15, 27], ['2026-12-21', '2026-12-22', '2026-12-23'])
        self.assertEqual(mood['events'], [{'d': '2026-12-21', 't': 'Inflation (CPI)'}])
        self.assertEqual(mood['vix']['chg5'], 80)
        d = stock(up=False, mood=mood, exDiv=str(TODAY + dt.timedelta(days=10)))
        x = od.build(d, board(), TODAY)
        self.assertEqual(x['main']['name'], 'Bear call spread')
        self.assertEqual(self.keys(x), ['event', 'vix', 'dividend'])
        self.assertEqual(x['verdict'], 'Setup ready')            # warnings never change the checks
        wk = dt.date.fromisoformat(x['main']['exp']).isocalendar()[:2]
        self.assertIn('week', self.keys(od.build(d, board(), TODAY, ctx={'weeks': {wk: 2}})))
        self.assertIn('Watch out: Inflation', od.digest_lines({'ABC': {'optSetup': x}})[0])

    def test_reward_and_stretch(self):
        d = stock(annualIV={'rank': 20}, stretch={'now': 18, 'p90': 12})    # wall $108, wrong level $93, price $100
        x = od.build(d, board(), TODAY)
        self.assertEqual(self.keys(x), ['stretch', 'reward'])
        self.assertIn('1.1×', x['warn'][1]['txt'])

    def test_new_facts(self):
        d = stock(peers=[{'t': 'XYZ', 'd': '2026-12-22'}], zones=[{'lo': 89, 'hi': 91, 'n': 6}, {'lo': 106, 'hi': 108, 'n': 2}])
        got = [f['t'] for f in od.facts(d, TODAY)]
        self.assertTrue(any(t.startswith('200-day average is rising') for t in got))
        self.assertTrue(any('stronger wall' in t for t in got))
        self.assertTrue(any('tested 6 times' in t for t in got))
        self.assertTrue(any('XYZ (same sector) reports 2026-12-22' in t for t in got))

    def test_peers_and_dividend_date(self):
        snaps = {'A': {'sector': 'Tech'}, 'B': {'sector': 'Tech', 'earn': {'next': {'d': '2026-12-22'}, 'rows': []}},
                 'C': {'sector': 'Tech', 'earn': {'next': None, 'rows': [{'d': '2026-12-17', 'day': -8.0}]}},
                 'D': {'sector': 'Energy', 'earn': {'next': {'d': '2026-12-22'}}}}
        self.assertEqual([p['t'] for p in cautions.peers('A', snaps, TODAY)], ['C', 'B'])
        self.assertEqual(cautions.ex_dividend({'exDividendDate': 1798156800}, TODAY), '2026-12-25')
        self.assertIsNone(cautions.ex_dividend({'exDividendDate': 1}, TODAY))
        self.assertIsNone(cautions.ex_dividend({}, TODAY))


class LiveLevels(unittest.TestCase):
    now = dt.datetime(2026, 12, 21, 12, 0, tzinfo=dt.timezone(dt.timedelta(hours=-5)))

    def state(self):
        put = dict(id='a', t='ABC', kind='multi', net='credit', strategy='Bull put spread', entry=1, qty=1, exit='', wrongLo=95, goal=110,
                   legs=[dict(side=-1, type='P', strike=95, exp='2027-01-15'), dict(side=1, type='P', strike=90, exp='2027-01-15')])
        return {'journal': [put], 'priceAlerts': [{'t': 'XYZ', 'p': 50, 'dir': 'below', 'on': '2026-12-20'}]}

    def hits(self, abc, xyz):
        return [k.split(':')[-1].split('|')[0] for k, _, _ in watch.level_hits(self.state(), {'ABC': {'p': abc}, 'XYZ': {'p': xyz}}, TODAY)]

    def test_levels(self):
        self.assertEqual(self.hits(100, 51), [])
        self.assertEqual(self.hits(94, 49), ['live-lo', 'price'])
        self.assertEqual(self.hits(111, 51), ['live-goal'])

    def test_sent_once_and_only_with_live_quotes(self):
        saved, sent, st = {}, [], self.state()
        def save(db, uid, k, v):
            saved[k] = v; st[k] = v
        q = {'ABC': {'p': 94, 'state': 'REGULAR', 'at': '2026-12-21T11:59-05:00'}, 'XYZ': {'p': 49, 'state': 'REGULAR', 'at': '2026-12-21T09:31-05:00'}}
        with patch('watch.owner_rows', return_value=('u', st)), patch('watch.save', save), patch('daily.telegram', sent.append):
            self.assertEqual(watch.live_levels(None, q, self.now), 1)       # XYZ quote is too old
            self.assertEqual(watch.live_levels(None, q, self.now), 0)       # same day: no repeat
            self.assertEqual(watch.live_levels(None, q, self.now.replace(hour=17)), 0)
        self.assertEqual(len(sent), 1)
        self.assertIn('under your wrong level $95.00', sent[0])


class Timer(unittest.TestCase):
    def test_hourly_check_needs_no_packages(self):
        """The workflow runs daily.py --check before pip install."""
        here = os.path.dirname(os.path.abspath(__file__))
        code = f"import sys; sys.path.insert(0, {here!r}); import daily"
        run = subprocess.run([sys.executable, '-I', '-S', '-c', code], capture_output=True, text=True)
        self.assertEqual(run.returncode, 0, run.stderr[-300:])

    def test_skip_only_when_everything_is_saved(self):
        good = {'d': [str(TODAY)], 'optSetup': {'asof': str(TODAY)}, 'annualIV': {'asOf': str(TODAY)}}
        old = {'SPY': dict(good, digestOn=str(TODAY)), 'ABC': good}
        self.assertTrue(daily.already_saved(old, ['SPY', 'ABC'], TODAY))
        for bad in (dict(old, ABC=dict(good, d=['2026-12-17'])), dict(old, SPY=good), dict(old, ABC=dict(good, annualIV=None)), {}):
            self.assertFalse(daily.already_saved(bad, ['SPY', 'ABC'], TODAY))


if __name__ == '__main__':
    unittest.main()
