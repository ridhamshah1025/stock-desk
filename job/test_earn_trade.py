"""Earnings trades: timing, the priced-in move against the last reports, limited loss, half size."""
import copy
import datetime as dt
import unittest

import earn_trade as et
import options_desk as od
import planning
import pulse
import watch
from test_options_desk import TODAY, board, price, stock

REPORT = '2026-12-23'                      # Wednesday; TODAY is Friday 18 Dec


def near(iv=0.6, days=7, oi=2000):
    side = {}
    for key, call in (('calls', True), ('puts', False)):
        side[key] = []
        for k in range(75, 126):
            p = price(100, k, days, iv, call)
            if p >= 0.03:
                side[key].append([float(k), round(max(p - 0.02, 0.01), 2), round(p + 0.02, 2), iv, oi, 100, str(TODAY)])
    return {'exp': str(TODAY + dt.timedelta(days=days)), 'days': days, **side}


def reporter(moves, session='after', up=True, **kw):
    d = stock(up=up, sector='Tech', **kw)
    d['earn'] = {'next': {'d': REPORT, 'session': session, 'estimated': False},
                 'rows': [{'d': f'2026-{m:02d}-01', 'day': v} for m, v in zip((9, 6, 3, 1), moves)]}
    return d


class Earnings(unittest.TestCase):
    def plan(self, d, room=2000, quotes=None):
        quotes = quotes or [near()]
        return et.plan(d, quotes + board(), TODAY, room, od.build(d, quotes + board(), TODAY))

    def test_times(self):
        self.assertEqual(et.times({'d': REPORT, 'session': 'after'}), ('2026-12-23', '2026-12-24'))
        self.assertEqual(et.times({'d': REPORT, 'session': 'before'}), ('2026-12-22', '2026-12-23'))
        self.assertEqual(et.times({'d': '2026-12-25', 'session': None}), ('2026-12-24', '2026-12-28'))

    def test_small_mover_sells_outside_the_move(self):
        p = self.plan(reporter([2, -3, 1, -4]))
        m = p['main']
        self.assertEqual((p['verdict'], p['kind'], m['name']), ('Earnings setup', 'small', 'Earnings · Iron condor'))
        sold = sorted(q['strike'] for q in m['legs'] if q['side'] < 0)
        self.assertTrue(sold[0] <= 100 - p['move'] and sold[1] >= 100 + p['move'])
        self.assertLessEqual(m['maxLoss'] * m['size'], 1000)               # half of the $2,000 room
        self.assertEqual(p['exitOn'], '2026-12-24')
        self.assertIn('Out on the morning of 2026-12-24', et.digest_line('ABC', p))

    def test_big_mover_buys_both_sides_but_not_at_the_last_minute(self):
        d = reporter([15, -12, 18, -20])
        p = self.plan(d)
        self.assertEqual((p['kind'], p['main']['name'], p['main']['maxProfit']), ('big', 'Earnings · Long strangle', None))
        self.assertEqual(len(p['main']['be']), 2)
        d['earn']['next']['d'] = '2026-12-21'                              # Monday after the close: Monday is the last day
        self.assertEqual(self.plan(d)['verdict'], 'Wait')

    def test_no_edge_uses_direction_or_waits(self):
        p = self.plan(reporter([2, -15, 3, -14]))
        self.assertEqual(p['main']['name'], 'Earnings · Bull call spread')
        self.assertEqual(p['main']['maxLoss'], round(p['main']['net'] * 100))
        flat = reporter([2, -15, 3, -14], weekly={'momentum': 'down', 'zones': []})
        p = self.plan(flat)
        self.assertEqual((p['verdict'], p['main']), ('Wait', None))
        self.assertIn('wait until after the report', p['why'])

    def test_waits_without_a_sure_date_quotes_or_money(self):
        d = reporter([2, -3, 1, -4])
        d['earn']['next']['estimated'] = True
        self.assertEqual(self.plan(d)['checks'][0]['ok'], False)
        self.assertEqual(self.plan(reporter([2, -3, 1, -4]), quotes=[near(oi=5)])['verdict'], 'Wait')
        self.assertEqual(self.plan(reporter([2, -3, 1, -4]), room=0)['verdict'], 'Wait')
        self.assertEqual(self.plan(reporter([2, -3]))['verdict'], 'Wait')         # too few past reports
        far = reporter([2, -3, 1, -4])
        far['earn']['next']['d'] = '2027-02-01'
        self.assertIsNone(self.plan(far))

    def test_normal_setups_still_avoid_the_report(self):
        d = reporter([2, -3, 1, -4], planAt='x', annualIV={'rank': 60, 'asOf': str(TODAY)})
        raw = {'options': {'board': [near()] + board()}}
        public, own = planning.prepare('ABC', d, raw, TODAY, {'ABC': d}, {'optSettings': {'account': 100000}})
        self.assertNotEqual(own['verdict'], 'Setup ready')
        self.assertEqual(own['earnPlan']['verdict'], 'Earnings setup')
        d['optSetup'] = own
        smaller = planning.prepare('ABC', d, None, TODAY, {'ABC': d}, {'optSettings': {'account': 100}})[1]
        self.assertEqual((smaller['earnPlan']['main']['size'], smaller['earnPlan']['verdict']), (0, 'Wait'))

    def test_paper_opens_once_and_leaves_after_the_report(self):
        d = reporter([2, -3, 1, -4])
        plan = self.plan(d)
        snaps = {'ABC': {'c': [100], 'd': [str(TODAY)], 'optSetup': {'earnPlan': plan}}}
        paper, _ = watch.paper_step({}, snaps, TODAY, watch.Quotes(live=False))
        self.assertEqual([p['name'] for p in paper['trades']], ['Earnings · Iron condor'])
        monday = dt.date(2026, 12, 21)
        again = copy.deepcopy(snaps)
        again['ABC']['optSetup']['earnPlan']['asof'] = str(monday)
        after = near(iv=0.2)                                              # IV drops after the report; far options have no bid
        for side, call in (('calls', True), ('puts', False)):
            have = {r[0] for r in after[side]}
            after[side] += [[float(k), 0, 0.02, 0.2, 2000, 100, str(TODAY)] for k in range(75, 126) if k not in have]
        quotes = watch.Quotes({'ABC': [after]}, live=False)
        paper, _ = watch.paper_step(paper, again, monday, quotes)
        self.assertEqual((len(paper['trades']), paper['stats']['n']), (1, 0))
        paper, lines = watch.paper_step(paper, {'ABC': {'c': [101], 'd': ['2026-12-24']}}, dt.date(2026, 12, 24), quotes)
        self.assertEqual(paper['trades'][0]['exitWhy'], 'after the report')
        self.assertGreater(paper['trades'][0]['pnl'], 0)

    def test_message_is_not_repeated_every_night(self):
        p = self.plan(reporter([2, -3, 1, -4]))
        new = {'ABC': {'optSetup': {'earnPlan': dict(p, asof='2026-12-21')}}}
        self.assertEqual(len(od.earnings_lines(new, {}, '2026-12-21')), 1)
        self.assertEqual(len(od.earnings_lines(new, {'ABC': {'optSetup': {'earnPlan': p}}}, '2026-12-21')), 0)
        self.assertEqual(len(od.earnings_lines(new, {'ABC': {'optSetup': {'earnPlan': p}}}, '2026-12-22')), 1)   # last night

    def test_journal_says_close_after_the_report(self):
        x = dict(id='1', t='ABC', kind='multi', net='credit', strategy='Iron condor', entry=1, qty=1, exit='',
                 legs=self.plan(reporter([2, -3, 1, -4]))['main']['legs'], event={'report': REPORT, 'exitOn': '2026-12-24'})
        found = {k.split(':')[-1]: u for k, u, _ in watch.alerts(x, {'c': [100]}, dt.date(2026, 12, 24), watch.Quotes(live=False))}
        self.assertTrue(found['event'])


class Ideas(unittest.TestCase):
    def test_only_large_stocks_outside_the_list(self):
        now = dt.datetime(2026, 12, 21, 12, 0, tzinfo=dt.timezone(dt.timedelta(hours=-5)))
        row = lambda t, **k: dict(dict(symbol=t, quoteType='EQUITY', exchange='NMS', marketCap=5e10, regularMarketPrice=100,
                                       regularMarketChangePercent=6, regularMarketVolume=3e6, averageDailyVolume3Month=1e6), **k)
        rows = [row('AAA'), row('MINE'), row('TINY', marketCap=1e9), row('CALM', regularMarketChangePercent=1, regularMarketVolume=1e6), row('BAD^', )]
        got = pulse.ideas(['MINE'], now, None, [], screen=lambda name: rows)
        self.assertEqual([r['t'] for r in got['rows']], ['AAA'])
        self.assertEqual(got['rows'][0]['why'], ['up 6% today', 'volume 3.0× normal'])
        self.assertIs(pulse.ideas([], now, got, [], screen=None), got)         # refreshed at most once an hour


if __name__ == '__main__':
    unittest.main()
