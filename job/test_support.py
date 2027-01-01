import datetime as dt
import unittest
from unittest.mock import patch

import cautions
import put_finder
import rules
import selection
import watch
import tell
from daily import digest

TODAY = dt.date(2026, 12, 21)
BREAK = {'stage': 'warning', 'level': 95.0, 'top': 96.0, 'heavy': True, 'date': '2026-12-18', 'conf': None}


def chart(*after):
    """Two swing highs at 110 and two swing lows at 95, then a fall to 98 and the closes in `after`."""
    c = [80 + i * 0.4 for i in range(40)]
    for top, low in ((50, 58), (66, 74)):
        while len(c) < top:
            c.append(c[-1] + (109 - c[-1]) / (top - len(c)))
        c.append(109.0)
        while len(c) < low:
            c.append(c[-1] - (c[-1] - 96) / (low - len(c)))
        c.append(96.0)
    c += [102.0, 106.0, 105.0, 103.0, 101.0, 99.0, 98.0, *after]
    return [x + 1 for x in c], [x - 1 for x in c], c


def found(*after, heavy=None):
    h, l, c = chart(*after)
    v = [100.0] * len(c)
    if heavy:
        v[len(chart()[2])] = heavy
    return rules.support_break(h, l, c, v, [100.0] * len(c), rules.atr14(h, l, c))


def level():
    h, l, c = chart()
    return next(z for z in rules.zones(h, l, c, rules.atr14(h, l, c)) if z['kind'] == 'S' and z['lo'] < 96 < 98)


class Rule(unittest.TestCase):
    def setUp(self):
        self.lo, self.hi = level()['lo'], level()['hi']
        self.day = len(chart()[2])                               # the bar of the break

    def test_needs_a_close_one_percent_under_the_zone(self):
        self.assertIsNone(found(self.lo * 0.99 + 0.01))
        b = found(self.lo * 0.99 - 0.01)
        self.assertEqual((b['stage'], b['level'], b['i'], b['conf']), ('warning', self.lo, self.day, None))
        self.assertIsNone(found())

    def test_confirmed_by_a_close_under_that_days_low(self):
        low = 93.0 - 1                                           # the low of the break day
        self.assertEqual(found(93.0, low * 0.99 + 0.01)['stage'], 'warning')
        b = found(93.0, 93.5, low * 0.99 - 0.01)
        self.assertEqual((b['stage'], b['conf']), ('confirmed', self.day + 2))

    def test_back_above_the_zone_clears_it(self):
        self.assertIsNotNone(found(93.0, self.hi))               # inside the zone is not enough
        self.assertIsNone(found(93.0, self.hi + 0.1))
        self.assertIsNone(found(93.0, 90.0, self.hi + 0.1))      # also after the confirm

    def test_fifteen_days_to_confirm(self):
        wait = [93.5] * 13
        self.assertEqual(found(93.0, *wait, 93.5)['stage'], 'warning')            # day 14
        self.assertEqual(found(93.0, *wait, 93.5, 90.0)['stage'], 'confirmed')    # day 15
        self.assertIsNone(found(93.0, *wait, 93.5, 93.5))                         # day 15 without a confirm
        late = found(93.0, *wait, 93.5, 93.5, 90.0)                               # day 16 is too late for the old break
        self.assertNotEqual((late or {}).get('i'), self.day)

    def test_heavy_volume_is_a_stronger_mark(self):
        self.assertTrue(found(93.0, heavy=150)['heavy'])
        self.assertFalse(found(93.0, heavy=149)['heavy'])


class NoSoldPuts(unittest.TestCase):
    strong = {'co': {'q': [{'yoy': 20}], 'om': 30, 'fcf': 5, 'ocf': 9, 'ni': 8}, 'flags': [{'ok': True}]}

    def test_strong_companies_and_funds_are_blocked(self):
        for d in (self.strong, {'etf': True}):
            self.assertTrue(selection.good_to_own(dict(d, supBreak=None)))
            for stage in ('warning', 'confirmed'):
                self.assertFalse(selection.good_to_own(dict(d, supBreak=dict(BREAK, stage=stage))))

    def test_put_finder_skips_it(self):
        s = {'d': ['2026-12-18'] * 30, 'c': [100] * 30, 'structure': {}, 'knife': False, 'supBreak': BREAK, 'status': 'below',
             'zones': [{'kind': 'S', 'lo': 90}], 'weekly': {'zones': []}}
        self.assertEqual(put_finder.context(s), (None, 'Recent breakdown or sharp decline'))


class Words(unittest.TestCase):
    def trade(self, **kw):
        return dict({'id': 'a', 't': 'NVDA', 'kind': 'shares', 'qty': 1, 'entry': 100, 'exit': ''}, **kw)

    def spread(self, side, kind, a, b, **kw):
        exp = str(TODAY + dt.timedelta(days=40))
        return self.trade(kind='multi', net='credit' if side < 0 else 'debit', entry=1,
                          legs=[{'side': side, 'type': kind, 'strike': a, 'exp': exp}, {'side': -side, 'type': kind, 'strike': b, 'exp': exp}], **kw)

    def test_only_trades_that_need_the_stock_up(self):
        for x in (self.trade(), self.trade(kind='put', strike=90), self.trade(kind='call', strike=120), self.trade(kind='cc', strike=120),
                  self.spread(-1, 'P', 95, 90), self.spread(1, 'C', 100, 110)):
            self.assertTrue(watch.needs_up(x, 97), x)
        for x in (self.trade(kind='longput', strike=90), self.spread(-1, 'C', 105, 110), self.spread(1, 'P', 100, 90), self.trade(kind='multi', wrongHi=110)):
            self.assertFalse(watch.needs_up(x, 97), x)

    def test_told_once_and_again_when_confirmed(self):
        def told(sent, b, when):
            rows = watch.fresh(watch.open_alerts([self.trade()], {'NVDA': {'c': [93], 'supBreak': b}}, when, watch.Quotes(live=False)), sent, when)
            sent.update({k: str(when) for k, _, _ in rows})
            return [t for k, _, t in rows if ':support-' in k]
        sent = {}
        first = told(sent, BREAK, TODAY)
        self.assertIn('closed under its support $95.00 with heavy volume (warning', first[0])
        self.assertEqual(told(sent, BREAK, TODAY + dt.timedelta(days=1)), [])
        self.assertEqual(told({}, BREAK, TODAY + dt.timedelta(days=5)), [])       # an old break is not news
        self.assertIn('(confirmed)', told(sent, dict(BREAK, stage='confirmed', conf='2026-12-28'), TODAY + dt.timedelta(days=7))[0])

    def test_warning_on_up_ideas_only(self):
        d = {'c': [93.0], 'supBreak': BREAK, 'etf': True}
        with patch.object(cautions, 'reward_risk', return_value=None):
            keys = lambda side: [w['k'] for w in cautions.warnings(d, None, {'bucket': side}, {}, TODAY)]
            self.assertEqual((keys('Up'), keys('Range'), keys('Down')), (['support'], ['support'], []))

    def test_evening_summary_names_it_on_the_day(self):
        snap = lambda b: {'status': 'below', 'group': 'none', 'co': None, 'clues': [], 'patterns': [], 'd': ['2026-12-21'], 'optSetup': {}, 'supBreak': b}
        self.assertIn('Closed under support today\n• AAA closed under $95.00\nNo sold puts', tell.plain(digest({'AAA': snap(dict(BREAK, date='2026-12-21'))}, {})))
        self.assertNotIn('Closed under support', digest({'AAA': snap(BREAK), 'BBB': snap(None)}, {}))


if __name__ == '__main__':
    unittest.main()
