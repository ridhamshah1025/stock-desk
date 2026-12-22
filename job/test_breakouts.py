import datetime as dt
import unittest

import extra
import morning
import rules
from daily import digest


def stage(after, top=102.0, level=100.0):
    """Break on bar 0 (close 101, high 102), then the closes in `after`."""
    c = [101.0, *after]
    return rules.stage(lambda x: level, 0, [top] * len(c), c)


class Stages(unittest.TestCase):
    def test_confirm_on_day_14_and_15_not_16(self):
        for n in (14, 15):
            self.assertEqual(stage([101] * (n - 1) + [103])[:3], ('confirmed', None, n))
        self.assertEqual(stage([101] * 15 + [103])[:2], ('failed', rules.NEVER))

    def test_waiting_until_day_15(self):
        self.assertEqual(stage([])[0], 'breakout')
        self.assertEqual(stage([101] * 14)[0], 'breakout')
        self.assertEqual(stage([101] * 15), ('failed', rules.NEVER, None, 15))

    def test_fall_back_before_the_confirm_fails_for_good(self):
        self.assertEqual(stage([101, 99, 103]), ('failed', rules.BACK, None, 2))
        self.assertEqual(stage([101] * 11 + [99.9])[:2], ('failed', rules.BACK))

    def test_fall_back_after_the_confirm(self):
        self.assertEqual(stage([103, *[101] * 6, 99, 103]), ('failed', rules.NOT_HELD, 1, 8))     # 7 days after
        self.assertEqual(stage([103, *[101] * 7, 99, 103])[0], 'confirmed')                       # 8 days after, back above
        self.assertEqual(stage([103, *[101] * 7, 99])[:2], ('failed', rules.NOT_HELD))            # under it now

    def test_falling_line_keeps_its_own_value(self):
        L = {'A': 0, 'a': 110.0, 'slope': -1.0, 'brk': 10, 'touches': 2}
        c = [90.0] * 10 + [101.0, 99.5]                     # line: 100 on bar 10, 99 on bar 11
        h = [x + 1 for x in c]
        self.assertEqual(rules.line_break(L, h, c)['stage'], 'breakout')
        self.assertIsNone(rules.line_break(dict(L, brk=None), h, c))
        self.assertIsNone(rules.line_break(dict(L, stale=True), h, c))


def chart():
    """Two swing highs at 110, two swing lows at 95, then a close at 112."""
    c = [80 + i * 0.4 for i in range(40)]                   # a steady climb has no swings
    for top, low in ((50, 58), (66, 74)):
        while len(c) < top:
            c.append(c[-1] + (109 - c[-1]) / (top - len(c)))
        c.append(109.0)
        while len(c) < low:
            c.append(c[-1] - (c[-1] - 96) / (low - len(c)))
        c.append(96.0)
    while len(c) < 84:
        c.append(c[-1] + (107 - c[-1]) / (84 - len(c)))
    c += [107.0, 112.0]
    return [x + 1 for x in c], [x - 1 for x in c], c


class Flat(unittest.TestCase):
    def breaks(self, more=()):
        h, l, c = chart()
        c = c + list(more)
        h, l = h + [x + 1 for x in more], l + [x - 1 for x in more]
        return rules.flat_breaks(h, l, c, rules.atr14(h, l, c)), len(chart()[2]) - 1

    def test_break_of_a_wall_touched_twice(self):
        rows, k = self.breaks()
        self.assertEqual([(b['kind'], b['stage'], b['i']) for b in rows], [('flat', 'breakout', k)])
        self.assertTrue(110 <= rows[0]['level'] <= 110.5)

    def test_level_is_frozen_after_the_break(self):
        first, k = self.breaks()
        later, _ = self.breaks([114.0, 113.0, 115.0])        # now the old wall is support for zones()
        same = next(b for b in later if b['i'] == k)
        self.assertEqual((same['level'], same['stage']), (first[0]['level'], 'confirmed'))
        self.assertEqual(next(b for b in self.breaks([111.5, 109.0])[0] if b['i'] == k)['why'], rules.BACK)

    def test_newest_live_breakout_wins(self):
        b = lambda kind, stage, i: {'kind': kind, 'stage': stage, 'i': i}
        best = rules.best_break([b('line', 'confirmed', 5), b('flat', 'breakout', 9), b('flat', 'failed', 12), None])
        self.assertEqual((best['kind'], best['i']), ('flat', 9))
        self.assertIsNone(rules.best_break([None, b('flat', 'failed', 1)]))


class Weekly(unittest.TestCase):
    def test_last_trading_day_of_the_week(self):
        self.assertFalse(extra.week_done('2026-12-21'))
        self.assertTrue(extra.week_done('2026-12-18'))
        self.assertTrue(extra.week_done('2026-12-24'))       # Friday 25 December is a holiday

    def test_unfinished_week_is_ignored(self):
        h, l, c = chart()
        W = [{'d': str(dt.date(2025, 1, 6) + dt.timedelta(weeks=i)), 'h': a, 'l': b, 'c': x} for i, (a, b, x) in enumerate(zip(h, l, c))]
        self.assertIsNone(extra.weekly_break(W, False))
        got = extra.weekly_break(W, True)
        self.assertEqual((got['kind'], got['stage'], got['d']), ('flat', 'breakout', W[-1]['d']))


class Words(unittest.TestCase):
    def test_strong_volume_is_one_and_a_half_times_normal(self):
        self.assertTrue(extra.volume(0, [150], [100])['volOk'])
        self.assertFalse(extra.volume(0, [140], [100])['volOk'])
        self.assertEqual(extra.volume(0, [140], [None]), {'vol': None, 'volOk': False})

    def test_late_confirmation_is_still_news(self):
        def saved(days):
            c = [80.0] * 100 + [98.0] + [99.0] * (days - 1) + [102.0]
            return {'status': 'confirmed', 'c': c, 'h': [x + 2 for x in c], 'brk': {'stage': 'confirmed', 'i': 100, 'volOk': True}}
        self.assertTrue(morning.new_confirmation(saved(3)))
        self.assertTrue(morning.new_confirmation(saved(15)))
        self.assertFalse(morning.new_confirmation(saved(16)))

    def test_summary_names_flat_breakouts_and_marks_new_ones(self):
        snap = lambda st, brk=None: {'status': st, 'brk': brk, 'group': 'none', 'co': None, 'clues': [], 'patterns': [], 'd': ['2026-12-21'], 'optSetup': {}}
        live = {'stage': 'breakout', 'kind': 'flat'}
        text = digest({'AAA': snap('below', live), 'BBB': snap('confirmed')}, {'AAA': snap('below', live), 'BBB': snap('below')})
        self.assertIn('Breakout: AAA\n', text + '\n')
        self.assertIn('Confirmed: BBB (new)', text)


if __name__ == '__main__':
    unittest.main()
