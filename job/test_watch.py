import datetime as dt
import unittest

import watch

TODAY = dt.date(2026, 12, 21)


def board(exp, puts=(), calls=()):
    return {'exp': exp, 'puts': [list(r) for r in puts], 'calls': [list(r) for r in calls]}


class Alerts(unittest.TestCase):
    def setUp(self):
        self.exp = str(TODAY + dt.timedelta(days=30))
        self.q = watch.Quotes({'NVDA': [board(self.exp, puts=[(170, 0.95, 1.05), (165, 0.45, 0.55)])]}, live=False)

    def test_sold_put_half_credit_and_level(self):
        x = {'t': 'NVDA', 'kind': 'put', 'qty': 1, 'entry': 2.0, 'strike': 170, 'expiry': self.exp, 'exit': '',
             'wrongLo': 175}
        found = {k.split(':')[-1]: (u, t) for k, u, t in watch.alerts(x, {'c': [174.0]}, TODAY, self.q)}
        self.assertIn('profit', found)          # buy-back $1.00 vs $2.00 collected
        self.assertTrue(found['level'][0])      # close under the level = urgent

    def test_now_alerts_by_stock(self):
        x = {'id': 'a1', 't': 'NVDA', 'kind': 'put', 'qty': 1, 'entry': 2.0, 'strike': 170, 'expiry': self.exp,
             'exit': '', 'wrongLo': 175}
        shut = dict(x, id='a2', exit=1.0)
        out = watch.now_alerts([x, shut], {'NVDA': {'c': [174.0]}}, TODAY, self.q)
        self.assertEqual(out['asof'], str(TODAY))
        self.assertTrue(out['alerts'] and all(a['t'] == 'NVDA' and a['id'] == 'a1' for a in out['alerts']))
        self.assertEqual(out['marks'], {'a1': {'mark': 1.0, 'on': str(TODAY)}})     # sold put: cost to buy it back

    def test_marks_for_spreads_and_missing_quotes(self):
        q = watch.Quotes({'NVDA': [board(self.exp, puts=[(170, 2.9, 3.1), (165, 0.9, 1.1)])]}, live=False)
        legs = lambda a, b: [{'side': a, 'type': 'P', 'strike': 170, 'exp': self.exp}, {'side': b, 'type': 'P', 'strike': 165, 'exp': self.exp}]
        base = {'t': 'NVDA', 'kind': 'multi', 'qty': 1, 'entry': 1.5, 'exit': ''}
        rows = [dict(base, id='paid', net='debit', legs=legs(1, -1)), dict(base, id='sold', net='credit', legs=legs(-1, 1)),
                {'id': 'gone', 't': 'NVDA', 'kind': 'call', 'qty': 1, 'entry': 2, 'strike': 999, 'expiry': self.exp, 'exit': ''},
                {'id': 'stock', 't': 'NVDA', 'kind': 'shares', 'qty': 5, 'entry': 160, 'exit': ''}]
        marks = watch.now_alerts(rows, {'NVDA': {'c': [168.0]}}, TODAY, q)['marks']
        self.assertEqual({k: v['mark'] for k, v in marks.items()}, {'paid': 2.0, 'sold': 2.0})

    def test_spread_loss_and_roll(self):
        exp = str(TODAY + dt.timedelta(days=10))
        q = watch.Quotes({'NVDA': [board(exp, puts=[(170, 2.9, 3.1), (165, 0.9, 1.1)])]}, live=False)
        x = {'t': 'NVDA', 'kind': 'multi', 'net': 'credit', 'qty': 1, 'entry': 0.8, 'exit': '',
             'legs': [{'side': -1, 'type': 'P', 'strike': 170, 'exp': exp}, {'side': 1, 'type': 'P', 'strike': 165, 'exp': exp}]}
        found = {k.split(':')[-1] for k, u, t in watch.alerts(x, {'c': [169.0]}, TODAY, q)}
        self.assertTrue({'loss', 'roll', 'time'} <= found)

    def test_expiry_week_and_earnings(self):
        exp = str(TODAY + dt.timedelta(days=5))
        x = {'t': 'MU', 'kind': 'call', 'qty': 1, 'entry': 3, 'strike': 100, 'expiry': exp, 'exit': ''}
        snap = {'c': [101], 'earn': {'next': {'d': str(TODAY + dt.timedelta(days=2))}}}
        found = {k.split(':')[-1]: u for k, u, t in watch.alerts(x, snap, TODAY, watch.Quotes(live=False))}
        self.assertTrue(found['expiry'] and found['earnings'])

    def test_repeat_rules(self):
        found = [('a', True, 'x'), ('b', False, 'y')]
        sent = {'a': str(TODAY - dt.timedelta(days=1)), 'b': str(TODAY - dt.timedelta(days=1))}
        self.assertEqual([k for k, _, _ in watch.fresh(found, sent, TODAY)], ['a'])


class Process(unittest.TestCase):
    def trade(self, d, pl, **kw):
        return {'t': 'X', 'kind': 'shares', 'qty': 1, 'entry': 100, 'exit': 100 + pl, 'd': d, 'closedOn': d, **kw}

    def test_streak_pauses(self):
        j = [self.trade('2026-12-14', 5), self.trade('2026-12-16', -1), self.trade('2026-12-17', -1),
             self.trade('2026-12-18', -1, rule='no', mistake='Chased a move')]
        p = watch.process(j, TODAY, {})
        self.assertEqual(p['streak'], 3)
        self.assertIn('3 losses', p['pause'])
        self.assertEqual(p['mistakes'][0][0], 'Chased a move')

    def test_weekly_stop(self):
        j = [self.trade('2026-12-21', -600)]
        self.assertIn('this week', watch.process(j, TODAY, {'account': 10000, 'weeklyStop': 5})['pause'])
        self.assertIsNone(watch.process(j, TODAY, {'account': 100000, 'weeklyStop': 5})['pause'])


class Paper(unittest.TestCase):
    def setup(self, exp):
        legs = [{'type': 'P', 'strike': 170, 'exp': exp, 'bid': 1.9, 'ask': 2.1, 'side': -1},
                {'type': 'P', 'strike': 165, 'exp': exp, 'bid': 0.9, 'ask': 1.1, 'side': 1}]
        return {'verdict': 'Setup ready', 'bucket': 'Up', 'direction': {'wrong': 168}, 'reason': 'r',
                'main': {'name': 'Bull put spread', 'credit': True, 'legs': legs}}

    def test_open_then_profit(self):
        exp = str(TODAY + dt.timedelta(days=38))
        snaps = {'NVDA': {'c': [180], 'optSetup': self.setup(exp)}}
        paper, lines = watch.paper_step({}, snaps, TODAY, watch.Quotes(live=False))
        p = paper['trades'][0]
        self.assertAlmostEqual(p['entry'], 0.8)        # sold at the bid 1.9, bought at the ask 1.1
        self.assertEqual(watch.paper_step(paper, snaps, TODAY, None)[1], [])   # once per close
        later = TODAY + dt.timedelta(days=5)
        q = watch.Quotes({'NVDA': [board(exp, puts=[(170, 0.5, 0.6), (165, 0.25, 0.3)])]}, live=False)
        paper, lines = watch.paper_step(paper, {'NVDA': {'c': [185], 'optSetup': {}}}, later, q)
        p = paper['trades'][0]
        self.assertEqual(p['exitWhy'], 'profit target')    # buy back 0.6 - 0.25 = 0.35 <= 0.40
        self.assertAlmostEqual(p['pnl'], 45)
        self.assertEqual(paper['stats']['n'], 1)

    def test_level_break_closes(self):
        exp = str(TODAY + dt.timedelta(days=38))
        paper, _ = watch.paper_step({}, {'NVDA': {'c': [180], 'optSetup': self.setup(exp)}}, TODAY, watch.Quotes(live=False))
        q = watch.Quotes({'NVDA': [board(exp, puts=[(170, 1.5, 1.6), (165, 0.7, 0.8)])]}, live=False)
        paper, _ = watch.paper_step(paper, {'NVDA': {'c': [167]}}, TODAY + dt.timedelta(days=1), q)
        self.assertEqual(paper['trades'][0]['exitWhy'], 'level broke')


if __name__ == '__main__':
    unittest.main()
