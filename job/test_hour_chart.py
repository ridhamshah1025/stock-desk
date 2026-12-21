import datetime as dt
import unittest

import hour_chart as hc
import options_desk as od
from test_options_desk import TODAY, board, stock


def rows(last=99.8, days=12):
    """Price swinging between about $96 and $100 on the 1-hour chart, 7 candles a day."""
    out, k = [], 0
    for day in range(days):
        date = TODAY - dt.timedelta(days=days - day)
        for hour in range(7):
            mid = 96 + 4 * abs((k % 14) - 7) / 7          # 100 -> 96 -> 100 every 14 candles
            out.append([f'{date} {9 + hour}:30', mid, mid + 0.2, mid - 0.2, mid])
            k += 1
    out[-1][1:5] = [last, last + 0.1, last - 0.1, last]
    return out


class HourChartTest(unittest.TestCase):
    def test_bars_keep_two_weeks(self):
        h1 = hc.bars(rows())
        self.assertEqual(len(h1['c']), 70)                  # 10 sessions x 7 candles
        self.assertIsNone(hc.bars(rows()[:14]))             # too little to read

    def test_levels_and_entry_tip(self):
        h1 = hc.bars(rows(99.0))
        lv = hc.levels(h1)
        self.assertAlmostEqual(lv['sup'][0], 95.8, places=1)
        self.assertGreaterEqual(lv['supN'], 2)
        self.assertIn('Better entry on a dip to 1-hour support $95.80', hc.tip('Up', lv, 99.0))
        self.assertIn('a good spot to enter', hc.tip('Up', lv, 96.0))
        self.assertIn('a good spot to enter', hc.tip('Down', lv, 99.9))
        self.assertIsNone(hc.tip("Don't know", lv, 99.0))

    def test_daily_level_wins(self):
        d = {'h1': hc.bars(rows(99.0)), 'atr': 5.0}
        t = hc.timing(d, 'Up', None, {'lo': 100.5, 'hi': 101})
        self.assertIn('daily level wins', t['tip'])
        self.assertIsNone(hc.timing(d, 'Up', None, {'lo': 130, 'hi': 131})['clash'])
        self.assertIsNone(hc.timing({'h1': None}, 'Up', None, None))

    def test_setup_carries_the_entry_tip(self):
        d = stock(h1=hc.bars(rows(99.0)))
        out = od.build(d, board(), TODAY)
        self.assertEqual(out['timing']['bucket'], 'Up')
        out = od.build(stock(), board(), TODAY)             # no hourly data: the setup still builds
        self.assertIsNone(out['timing'])


if __name__ == '__main__':
    unittest.main()
