"""The 8 and 21-day crosses, the 200-week line, and what options price in for a report."""
import datetime as dt
import unittest

import daily
import earn_trade
import extra
import rules
import watch
from test_options_desk import TODAY, board, stock


def days(n, last=TODAY):
    out = []
    while len(out) < n:
        if last.weekday() < 5:
            out.append(str(last))
        last -= dt.timedelta(days=1)
    return out[::-1]


def prices(c, last=TODAY):
    return {'d': days(len(c), last), 'o': c[:], 'h': [x + 1 for x in c], 'l': [x - 1 for x in c], 'c': c[:], 'v': [1000] * len(c)}


class Averages(unittest.TestCase):
    def test_starts_from_the_simple_average(self):
        self.assertEqual(rules.slow_ema([1, 2, 3, 8], 3), [None, None, 2.0, 5.0])
        self.assertEqual(rules.slow_ema([1, 2], 3), [None, None])

    def test_equal_lines_keep_their_side(self):
        self.assertIs(rules.over([1, 3, 2], [2, 2, 2]), True)
        self.assertIs(rules.over([3, 1, 2], [2, 2, 2]), False)
        self.assertIsNone(rules.over([2, 2], [2, 2]))
        self.assertIsNone(rules.over([None, 1], [2, None]))
        self.assertIs(rules.over([1, 3, 1], [2, 2, 2], -2), True)


class LongLine(unittest.TestCase):
    def test_older_prices_give_the_line_its_history(self):
        c = [100.0] * 1500
        x = prices(c)
        older = [[x[k][i] for k in 'dohlcv'] for i in range(1050)]
        recent = {k: v[1050:] for k, v in x.items()}
        line, weeks = extra.long_line(older, recent)
        self.assertEqual((len(line), line[0], line[-1]), (450, 100.0, 100.0))
        self.assertGreaterEqual(weeks['n'], 300)
        self.assertEqual(len(weeks['rows']), extra.SHOW_WEEKS)
        self.assertIsNone(extra.long_line([], recent)[0][-1])               # 90 weeks alone: no line, no guess
        self.assertLess(extra.long_line([], recent)[1]['n'], 200)

    def test_week_candles(self):
        x = prices([10.0, 12.0, 11.0], dt.date(2026, 12, 16))               # Monday to Wednesday
        b, = extra.week_bars(*(x[k] for k in 'dohlcv'))
        self.assertEqual((b['d'], b['o'], b['h'], b['l'], b['c'], b['v']), ('2026-12-14', 10.0, 13.0, 9.0, 11.0, 3000))


class News(unittest.TestCase):
    def snap(self, e8, c=(100, 100, 100), w=(None, None, None), **kw):
        return {'d': days(3), 'e8': list(e8), 'e21': [50, 50, 50], 'c': list(c), 'w200': list(w), **kw}

    def before(self, k):
        return {'d': days(3)[:k]}

    def text(self, new, old, near=5):
        return ' | '.join(daily.line_news({'AAA': new}, {'AAA': old}, near))

    def test_crosses_only_when_new(self):
        self.assertIn('Above AAA', self.text(self.snap((49, 49, 51)), self.before(2)))
        self.assertIn('Below AAA', self.text(self.snap((51, 49, 48)), self.before(1)))      # a night was missed
        self.assertEqual(self.text(self.snap((51, 49, 48)), self.before(2)), '')            # told yesterday
        self.assertEqual(self.text(self.snap((49, 49, 51)), self.before(3)), '')            # second run, same close
        self.assertEqual(self.text(self.snap((49, 49, 51)), {}), '')                        # new stock

    def test_long_line_news(self):
        flat = (49, 49, 49)
        self.assertIn('AAA is 4.0% above it ($100.00)', self.text(self.snap(flat, (110, 107, 104), (100,) * 3), self.before(2)))
        self.assertEqual(self.text(self.snap(flat, (110, 104, 103), (100,) * 3), self.before(2)), '')
        self.assertIn('AAA closed below it', self.text(self.snap(flat, (110, 104, 99), (100,) * 3), self.before(2)))
        self.assertEqual(self.text(self.snap(flat, (110, 107, 104), (100,) * 3), self.before(2), 3), '')
        self.assertEqual([daily.near_setting(s) for s in ({}, {'nearLine': 3}, {'nearLine': 'x'})], [5, 3, 5])
        self.assertIn('nearLine', watch.KEYS)


class Straddle(unittest.TestCase):
    def quotes(self, days_, call=(4.0, 4.2), put=(3.8, 4.0), k=100.0):
        row = lambda q: [k, q[0], q[1], .4, 900, 50, str(TODAY)]
        return [{'exp': str(TODAY + dt.timedelta(days=days_)), 'days': days_, 'calls': [row(call)], 'puts': [row(put)]}]

    def report(self, n=4, **kw):
        return stock(earn={'next': {'d': str(TODAY + dt.timedelta(days=n)), 'session': 'after'},
                           'rows': [{'day': m} for m in (3.1, -2, None, 1, 5, 9)]}, **kw)

    def test_call_plus_put(self):
        got = earn_trade.straddle(self.report(), self.quotes(7), TODAY)
        self.assertEqual((got['usd'], got['pct'], got['at']), (8.0, 8.0, str(TODAY)))
        self.assertEqual(earn_trade.straddle(self.report(), self.quotes(17), TODAY)['none'], True)       # 12 days after it

    def test_never_guesses(self):
        for q in (self.quotes(7, call=(0, 4.2)), self.quotes(7, put=(None, None)), self.quotes(7, k=120.0), []):
            self.assertIsNone(earn_trade.straddle(self.report(), q, TODAY))
        self.assertIsNone(earn_trade.straddle(self.report(etf=True), self.quotes(7), TODAY))
        self.assertIsNone(earn_trade.straddle(self.report(0), self.quotes(7), TODAY))

    def test_a_night_without_quotes_keeps_the_last_price(self):
        d = self.report()
        old = {'earnNow': daily.earn_price(d, {}, self.quotes(7), TODAY)}
        self.assertEqual(daily.earn_price(d, old, [], TODAY), old['earnNow'])
        self.assertIsNone(daily.earn_price(self.report(6), old, [], TODAY))                              # the date moved

    def test_message(self):
        d = self.report()
        when = d['earn']['next']['d']
        self.assertIn('options move not found · last 3 moves +3.1%, -2.0%, +1.0%', earn_trade.report_line('AAA', d, when))
        d['earnNow'] = earn_trade.straddle(d, self.quotes(7), TODAY)
        self.assertIn('AAA Tue Dec 22 · After close (estimated) · $100.00 · options expect ±$8.00 (±8.0%) by 2026-12-25',
                      earn_trade.report_line('AAA', dict(d, earn=dict(d['earn'], next=dict(d['earn']['next'], estimated=True))), when))
        self.assertIn('another source says', earn_trade.report_line('AAA', d, '2026-12-23'))


if __name__ == '__main__':
    unittest.main()
