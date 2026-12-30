import datetime as dt
import unittest
from unittest import mock

import pandas as pd

import reports

DAYS = ['2026-12-21', '2026-12-22', '2026-12-23', '2026-12-24', '2026-12-28', '2026-12-29']
AHEAD = ['2026-12-30', '2026-12-31', '2027-01-04', '2027-01-05', '2027-01-06', '2027-01-07', '2027-01-08', '2027-01-11', '2027-01-12', '2027-01-13']


def row(at, timing='TAS', est=1.0, act=None):
    return {'Event Start Date': pd.Timestamp(at, tz='UTC'), 'Timing': timing, 'EPS Estimate': est, 'Reported EPS': float('nan') if act is None else act}


def e(d, s='a', act=1.0, est=1.0):
    return {'d': d, 's': s, 'est': est, 'act': act}


class Dates(unittest.TestCase):
    def test_the_time_of_a_report(self):
        got = lambda *a, **k: tuple(reports.event(row(*a, **k)).values())
        self.assertEqual(got('2026-10-28 20:05', act=2.0), ('2026-10-28', 'a', 1.0, 2.0))
        self.assertEqual(got('2026-10-13 10:30'), ('2026-10-13', 'b', 1.0, None))
        self.assertEqual(got('2026-10-29 01:30'), ('2026-10-28', 'a', 1.0, None))                  # still the evening before in New York
        self.assertEqual(got('2026-10-29 00:00'), ('2026-10-29', None, 1.0, None))                 # only the day is known
        self.assertEqual(got('2027-01-14 13:30', 'TNS'), ('2027-01-14', None, 1.0, None))
        self.assertEqual(got('2027-01-14 13:30', 'BMO')[:2], ('2027-01-14', 'b'))
        self.assertEqual(got('2027-01-14 21:00', 'AMC', est=float('nan')), ('2027-01-14', 'a', None, None))
        self.assertEqual(got('2026-11-27 18:30')[1], 'a')                                          # the market closed at 1 PM that day

    def test_one_report_is_counted_once(self):
        plan, real, late, nxt = e('2026-08-13', act=None), e('2026-08-14'), e('2026-08-25', act=None), e('2026-11-13')
        self.assertEqual(reports.one_each([nxt, late, real, plan]), [real, nxt])
        self.assertEqual(reports.one_each([plan, late]), [late])                                   # a moved date: the newest wins

    def test_every_page_of_a_busy_day(self):
        frame = lambda n, at: pd.DataFrame([row('2026-10-28 20:05', act=1.0)] * n, index=[f'A{at + i}' for i in range(n)])
        with mock.patch('yfinance.Calendars') as C:
            C().get_earnings_calendar.side_effect = lambda start, end, limit, offset, **k: frame(100 if offset < 200 else 7, offset)
            got = reports.calendar(dt.date(2026, 10, 28), dt.date(2026, 10, 28))
        self.assertEqual(len(got), 207)


class Moves(unittest.TestCase):
    CLOSES = dict(zip(DAYS, [100, 110, 99, 99, 108.9, 98.01]))

    def test_the_day_that_knows_the_report(self):
        m = lambda d, s: reports.move(e(d, s), self.CLOSES, DAYS)
        self.assertEqual(m('2026-12-22', 'b'), 10.0)
        self.assertEqual(m('2026-12-22', 'd'), 10.0)
        self.assertEqual(m('2026-12-22', 'a'), -10.0)
        self.assertEqual(m('2026-12-26', 'b'), 10.0)                # on a Saturday: Monday answers
        self.assertIsNone(m('2026-12-22', None))                    # nobody knows the day
        self.assertIsNone(m('2026-12-29', 'a'))                     # the answer comes tomorrow

    def test_a_missing_day_gives_no_move(self):
        self.assertIsNone(reports.move(e('2026-12-22', 'b'), {k: v for k, v in self.CLOSES.items() if k != '2026-12-21'}, DAYS))

    def test_the_usual_move(self):
        self.assertEqual(reports.usual([{'mv': x} for x in (2, -4, 6, -8, 100)]), 5.0)
        self.assertEqual(reports.usual([{'mv': x} for x in (3, None, -6, 9)]), 6.0)
        self.assertIsNone(reports.usual([{'mv': 2}, {'mv': 3}]))


class Options(unittest.TestCase):
    def test_a_call_plus_a_put_at_the_price(self):
        board = {'2027-01-08': {100: {'C': (4.9, 5.1), 'P': (2.9, 3.1)}, 102: {'C': (3.9, 4.1), 'P': (3.9, 4.1)}}, '2027-01-15': {102: {'C': (9, 9), 'P': (9, 9)}}}
        self.assertEqual(reports.expected(board, 101), ('2027-01-08', 7.8))

    def test_bad_prices_are_not_used(self):
        wide = {100: {'C': (1, 6), 'P': (1, 6)}}
        self.assertIsNone(reports.expected({'2027-01-08': wide}, 100))
        self.assertIsNone(reports.expected({'2027-01-08': {100: {'C': (0, 6), 'P': (5, 6)}, 105: {'C': (5, 6)}}}, 100))
        self.assertIsNone(reports.expected({'2027-01-08': {100: {'C': (30, 30.2), 'P': (2, 2.1)}}}, 100))      # not near the price any more
        self.assertIsNone(reports.expected({}, 100))
        self.assertEqual(reports.expected({'2027-01-08': wide, '2027-01-15': {100: {'C': (5, 5), 'P': (5, 5)}}}, 100), ('2027-01-15', 10.0))


class Build(unittest.TestCase):
    def run_it(self, found, old=None, options=None, dv=50, **more):
        rows = {'A': {'p': 98.0, 'dv': dv, 'rep': None, **more}}
        day = {'A': [[d, c, c, c, c, 1] for d, c in zip(DAYS, [100, 110, 99, 99, 108.9, 98.01])]}
        asked = []

        def answer(t, spot, first, last, pace):
            asked.append((first, last))
            return options or {}
        page, each = reports.build(rows, day, DAYS, DAYS[-1], AHEAD, None, old, lambda a, b: {'A': found} if found else {}, answer)
        return page, each, asked

    def test_a_report_that_comes_and_one_that_was(self):
        past = [e('2026-03-01', act=1), e('2026-06-01', act=1), e('2026-12-22', 'a', act=2)]
        page, each, asked = self.run_it(past + [e('2027-01-13', 'a', None)])
        self.assertEqual((page['done']['A']['mv'], page['done']['A']['act'], page['next']['A']['d']), (-10.0, 2, '2027-01-13'))
        self.assertEqual((each['A']['past'][0]['d'], each['A']['next']['s'], asked), ('2026-12-22', 'a', []))      # too far away for option prices

    def test_the_first_expiry_that_knows_the_report(self):
        for d, s, first in (('2027-01-05', 'b', '2027-01-05'), ('2027-01-05', 'a', '2027-01-06'), ('2027-01-05', None, '2027-01-06'),
                            ('2026-12-29', 'a', '2026-12-30'), ('2027-01-02', 'b', '2027-01-04')):
            self.assertEqual(self.run_it([e(d, s, None)])[2][0][0], first, (d, s))

    def test_hard_to_trade_stocks_are_not_asked(self):
        self.assertEqual(self.run_it([e('2027-01-05', 'b', None)], dv=2)[2], [])

    def test_a_night_without_option_prices_keeps_the_last_one_with_its_day(self):
        old = {'next': {'A': {'d': '2027-01-05', 's': 'b', 'x': 6.5, 'xe': '2027-01-08', 'xd': '2026-12-28'}}}
        page = self.run_it([e('2027-01-05', 'b', None)], old)[0]
        self.assertEqual((page['next']['A']['x'], page['next']['A']['xd']), (6.5, '2026-12-28'))
        self.assertNotIn('x', self.run_it([e('2027-01-06', 'b', None)], old)[0]['next']['A'])      # the date moved: the old price means nothing
        good = {'2027-01-08': {98: {'C': (4, 4), 'P': (4, 4)}}}
        page, each, _ = self.run_it([e('2027-01-05', 'b', None)], old, good)
        self.assertEqual((page['next']['A']['x'], page['next']['A']['xd'], each['A']['x']), (8.2, DAYS[-1], 8.2))

    def test_after_the_report_the_expected_move_stays_next_to_the_real_one(self):
        old = {'next': {'A': {'d': '2026-12-28', 's': 'b', 'x': 6.5, 'xe': '2026-12-31', 'xd': '2026-12-24'}}}
        page, _, _ = self.run_it([e('2026-12-28', 'b', 2)], old)
        self.assertEqual((page['done']['A']['mv'], page['done']['A']['x']), (10.0, 6.5))
        again, _, _ = self.run_it([e('2026-12-28', 'b', 2)], page)
        self.assertEqual(again['done']['A']['x'], 6.5)

    def test_a_far_report_comes_from_the_stock_finder(self):
        page, each, _ = self.run_it([], rep='2027-02-10', rs='a', sure=True)
        self.assertEqual((page['next'], each['A']['next']), ({}, {'d': '2027-02-10', 's': 'a', 'est': None, 'sure': True}))
        self.assertEqual(self.run_it([], rep='2026-11-10')[1], {})

    def test_a_plan_that_never_came_is_left_out(self):
        page, each, _ = self.run_it([e('2026-12-23', 'b', None)])
        self.assertEqual((page['next'], page['done'], each), ({}, {}, {}))


if __name__ == '__main__':
    unittest.main()
