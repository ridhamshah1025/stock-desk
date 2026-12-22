"""Failed breakouts, sector ranking, the saved expected move and the "New" mark."""
import datetime as dt
import unittest

import awareness
import daily
import earn_trade
import rules
from sessions import xc
from test_breakouts import chart
from test_options_desk import TODAY, board, stock


class Failed(unittest.TestCase):
    def failed(self, *after):
        h, l, c = chart()
        c = c + list(after)
        h, l = h + [x + 1 for x in after], l + [x - 1 for x in after]
        k = len(chart()[2]) - 1
        return [(b['kind'], b['why'], b['end'] - k) for b in rules.failed_breaks(h, l, c, rules.atr14(h, l, c)) if b['i'] == k]

    def test_each_reason(self):
        self.assertEqual(self.failed(111.5), [])                                              # still waiting
        self.assertEqual(self.failed(111.5, 109.0), [('flat', rules.BACK, 2)])
        self.assertEqual(self.failed(114.0, 112.0, 109.0), [('flat', rules.NOT_HELD, 3)])
        self.assertEqual(self.failed(*[111.5] * 15), [('flat', rules.NEVER, 15)])

    def test_gone_after_fifteen_days(self):
        self.assertEqual(self.failed(109.0, *[108.0] * 14), [('flat', rules.BACK, 1)])
        self.assertEqual(self.failed(109.0, *[108.0] * 15), [])

    def test_newest_failure_first(self):
        h, l, c = chart()
        rows = rules.failed_breaks(h + [110.5] * 3, l + [107.5] * 3, c + [109.0] * 3, rules.atr14(h + [110.5] * 3, l + [107.5] * 3, c + [109.0] * 3))
        self.assertEqual([b['end'] for b in rows], sorted((b['end'] for b in rows), reverse=True))


class Sectors(unittest.TestCase):
    day = '2026-12-21'

    def closes(self, **last):
        days = [str(x.date()) for x in xc.get_calendar('XNYS').sessions_window(self.day, -21)]
        base = {s: {d: 100.0 for d in days} for s in ['SPY', *awareness.SECTORS]}
        for s, v in last.items():
            base[s][days[-1]] = v
        return base

    def test_ranked_by_five_days_against_spy(self):
        got = awareness.sector_moves(self.day, lambda syms: self.closes(SPY=102, XLE=105, XLK=101))
        self.assertEqual((got['asof'], got['spy'], len(got['rows'])), (self.day, 2.0, 11))
        self.assertEqual((got['rows'][0]['k'], got['rows'][0]['vs']), ('XLE', 3.0))
        self.assertEqual([r['vs'] for r in got['rows'][1:]], [-1.0] + [-2.0] * 9)

    def test_no_ranking_with_a_missing_close(self):
        short = self.closes()
        del short['XLU'][self.day]
        self.assertIsNone(awareness.sector_moves(self.day, lambda syms: short))
        gone = self.closes()
        del gone['XLB']
        self.assertIsNone(awareness.sector_moves(self.day, lambda syms: gone))


class ExpectedMove(unittest.TestCase):
    def setUp(self):
        self.b = [dict(board()[0], exp=str(TODAY + dt.timedelta(days=14)), days=14)]

    def report(self, n, **kw):
        return stock(earn={'next': {'d': str(TODAY + dt.timedelta(days=n)), 'session': 'after'}, 'rows': []}, **kw)

    def test_saved_only_before_the_report(self):
        day, pct = earn_trade.expected_move(self.report(5), self.b, TODAY)
        self.assertEqual((day, pct), (str(TODAY + dt.timedelta(days=5)), 6.9))      # 35% a year for 14 days
        for n in (0, 11):
            self.assertIsNone(earn_trade.expected_move(self.report(n), self.b, TODAY))
        self.assertIsNone(earn_trade.expected_move(self.report(5, etf=True), self.b, TODAY))
        self.assertIsNone(earn_trade.expected_move(self.report(5), [], TODAY))

    def test_last_value_before_the_report_stays(self):
        day = str(TODAY + dt.timedelta(days=5))
        kept = daily.earn_moves(self.report(5), {'earnMoves': {'2026-09-01': 4.4, day: 9.9}}, self.b, TODAY)
        self.assertEqual(kept, {'2026-09-01': 4.4, day: 6.9})
        self.assertEqual(daily.earn_moves(self.report(0), {'earnMoves': kept}, self.b, TODAY), kept)
        many = {f'20{y}-01-01': 1.0 for y in range(10, 25)}
        self.assertEqual(len(daily.earn_moves(stock(), {'earnMoves': many}, [], TODAY)), 8)

    def test_the_earnings_plan_still_uses_the_same_number(self):
        past = [{'day': m} for m in (3, 12, 3, 12)]
        d = stock(earn={'next': {'d': str(TODAY + dt.timedelta(days=5)), 'session': 'after'}, 'rows': past})
        self.assertEqual(earn_trade.plan(d, self.b, TODAY, 1000, {'bucket': 'Up', 'checks': []})['priced'], 6.9)


class NewMark(unittest.TestCase):
    def snap(self, day, stage, **kw):
        return {'d': [day], 'status': 'below', 'brk': stage and {'stage': stage}, **kw}

    def test_compared_with_the_close_before(self):
        now = self.snap('2026-12-21', 'breakout')
        self.assertEqual(daily.last_stage(now, self.snap('2026-12-18', None)), 'below')
        self.assertEqual(daily.last_stage(now, self.snap('2026-12-18', 'breakout')), 'breakout')

    def test_a_second_run_keeps_the_answer(self):
        again = self.snap('2026-12-21', 'breakout', wasStage='below')
        self.assertEqual(daily.last_stage(self.snap('2026-12-21', 'breakout'), again), 'below')

    def test_old_saves_are_not_compared(self):
        self.assertIsNone(daily.last_stage(self.snap('2026-12-21', 'breakout'), {'d': ['2026-12-18'], 'status': 'below'}))
        self.assertIsNone(daily.last_stage(self.snap('2026-12-21', 'breakout'), {}))


if __name__ == '__main__':
    unittest.main()
