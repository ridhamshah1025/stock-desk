import base64
import contextlib
import datetime as dt
import gzip
import io
import json
import os
import unittest
from unittest import mock

import scan


def days(closes, start=0, volume=1000):
    """One row per weekday from Jan 6, 2025: high and low are 1 away from the close."""
    import datetime as dt
    out, d = [], dt.date(2025, 1, 6) + dt.timedelta(days=start)
    for c in closes:
        while d.weekday() > 4:
            d += dt.timedelta(days=1)
        out.append([str(d), c, c + 1, c - 1, c, volume])
        d += dt.timedelta(days=1)
    return out


def wave(n, low=90, high=100, step=10):
    """Up and down between two prices, so both get touched many times."""
    return [low + (high - low) * (1 - abs((i % (2 * step)) / step - 1)) for i in range(n)]


INFO = {'n': 'Test', 'cap': 5000, 'rep': None, 'sec': 'Energy', 'ind': 'Oil'}


class Reading(unittest.TestCase):
    def cols(self, closes):
        return map(list, zip(*days(closes)))

    def test_under_the_ceiling_is_near(self):
        d, o, h, l, c, v = self.cols(wave(209))                     # ends at 98, the ceiling is 101
        x = scan.read(d, h, l, c, v, len(c))
        self.assertNotIn('brk', x)
        self.assertEqual(x['near']['k'], 'flat')
        self.assertGreaterEqual(x['near']['n'], 3)
        self.assertAlmostEqual(x['near']['lv'], 101, delta=.5)

    def test_close_over_the_ceiling_is_a_breakout_then_confirmed(self):
        up = wave(200) + [97, 99, 104]
        d, o, h, l, c, v = self.cols(up)
        b = scan.read(d, h, l, c, v, len(c))['brk']
        self.assertEqual((b['s'], b['d'], b['conf']), ('breakout', d[-1], None))
        d, o, h, l, c, v = self.cols(up + [106])                    # over the breakout day's high, 105
        b = scan.read(d, h, l, c, v, len(c))['brk']
        self.assertEqual((b['s'], b['d'], b['conf']), ('confirmed', d[-2], d[-1]))

    def test_confirmed_leaves_the_list_after_7_days(self):
        up = wave(200) + [97, 99, 104, 106]
        for n, there in ((7, True), (8, False)):
            d, o, h, l, c, v = self.cols(up + [106] * n)
            self.assertEqual('brk' in scan.read(d, h, l, c, v, len(c)), there, n)

    def test_an_open_week_makes_no_breakout(self):
        d, o, h, l, c, v = self.cols(wave(200) + [97, 99, 104])
        self.assertIn('brk', scan.read(d, h, l, c, v, len(c)))
        self.assertNotIn('brk', scan.read(d, h, l, c, v, len(c) - 1))

    def test_fell_back_is_failed(self):
        d, o, h, l, c, v = self.cols(wave(200) + [97, 99, 104, 98])
        x = scan.read(d, h, l, c, v, len(c))
        self.assertNotIn('brk', x)
        self.assertEqual((x['fail']['why'], x['fail']['end']), ('Closed back under the line', d[-1]))

    def test_close_under_the_floor(self):
        d, o, h, l, c, v = self.cols(wave(200) + [90, 86])
        x = scan.read(d, h, l, c, v, len(c))
        self.assertEqual((x['down']['s'], x['down']['d']), ('warning', d[-1]))


class Rows(unittest.TestCase):
    def test_moves_of_a_week_a_month_and_a_year(self):
        d, c = ['2025-12-26', '2025-12-30', '2026-11-27', '2026-12-22', '2026-12-29'], [66, 90, 110, 120, 132]
        self.assertEqual(scan.moved(d, c), {'wk': 10.0, 'mo': 20.0, 'yr': 100.0})
        self.assertEqual(scan.moved(d[2:], c[2:]), {'wk': 10.0, 'mo': 20.0, 'yr': None})        # younger than a year

    def test_moves_from_the_last_day_of_a_short_month(self):
        self.assertEqual([str(x) for x in scan.starts(dt.date(2028, 3, 31)).values()], ['2028-03-24', '2028-02-29', '2027-03-31'])
        self.assertEqual([str(x) for x in scan.starts(dt.date(2027, 1, 4)).values()], ['2026-12-28', '2026-12-04', '2026-01-04'])
        self.assertEqual(str(scan.starts(dt.date(2028, 2, 29))['yr']), '2027-02-28')

    def test_no_year_for_a_stock_nobody_traded_then(self):
        day = days([10] * 300)
        d, c = [r[0] for r in day], [r[4] for r in day]
        self.assertEqual(scan.moved(d, c, [1_000_000] * 300)['yr'], 0)
        self.assertIsNone(scan.moved(d, c, [1_000] * 100 + [1_000_000] * 200)['yr'])

    def test_a_row_and_its_chart(self):
        day = days(wave(300))
        t, row, chart = scan.one(('TST', INFO, day, day[::5], 5.0))
        self.assertEqual((t, row['p'], row['n']), ('TST', round(day[-1][4], 2), 'Test'))
        json.dumps(row, allow_nan=False)
        back = json.loads(gzip.decompress(base64.b64decode(chart['D'])))
        self.assertEqual(len(back), scan.DAYS)
        self.assertEqual(back[-1][:6], [int(day[-1][0].replace('-', '')), *(round(x, 2) for x in day[-1][1:5]), 1])
        self.assertIsNotNone(back[-1][6])                           # the 200-day line has a value

    def test_too_new_for_levels_still_has_a_chart(self):
        t, row, chart = scan.one(('NEW', INFO, days(wave(60)), [], 5.0))
        self.assertEqual((row['D'], row['W'], row['big'], row['m3']), ({}, {}, None, None))
        self.assertEqual(scan.one(('NEW', INFO, days(wave(10)), [], 5.0)), ('NEW', None, None))

    def test_highest_close(self):
        up = list(range(100, 200))
        self.assertEqual(scan.one(('A', INFO, days(up), [], 0))[1]['top'], 99)          # never higher before
        self.assertEqual(scan.one(('A', INFO, days(up + [250, 199.5]), [], 0))[1]['top'], 0)

    def test_signs(self):
        r = {'up': True, 'big': 4, 'wup': False, 'm3': 9, 'top': 60, 'D': {'brk': {'vol': 1.5}, 'near': {'n': 2}}}
        self.assertEqual(scan.signs(r, 5), ['trend', 'spy', 'vol', 'top'])
        self.assertEqual(scan.signs({'up': False, 'big': None, 'wup': None, 'm3': None, 'top': 0, 'D': {}}, 5), [])


class Loading(unittest.TestCase):
    def test_all_pages_of_all_stocks(self):
        bar = lambda day: {'t': day + 'T05:00:00Z', 'o': 1, 'h': 2, 'l': .5, 'c': 1.5, 'v': 10}
        pages = {None: {'bars': {'A': [bar('2026-12-28')]}, 'next_page_token': 'x'}, 'x': {'bars': {'A': [bar('2026-12-29')], 'B': [bar('2026-12-29')]}, 'next_page_token': None}}
        asked = []

        def answer(req, timeout):
            from urllib.parse import parse_qs, urlparse
            q = parse_qs(urlparse(req.full_url).query)
            asked.append(q)
            r = mock.MagicMock()
            r.__enter__.return_value = r
            r.headers, r.read.return_value = {}, json.dumps(pages[q.get('page_token', [None])[0]]).encode()
            return r
        with mock.patch.object(scan, 'urlopen', answer), mock.patch.dict(os.environ, {'APCA_API_KEY_ID': 'a', 'APCA_API_SECRET_KEY': 'b'}), mock.patch.object(scan.Pace, 'wait'):
            got = scan.prices(['A', 'B'], '1Day', '2026-01-01', '2026-12-29T22:00:00Z', scan.Pace())
        self.assertEqual({t: [r[0] for r in rows] for t, rows in got.items()}, {'A': ['2026-12-28', '2026-12-29'], 'B': ['2026-12-29']})
        self.assertEqual((asked[0]['adjustment'], asked[0]['feed']), (['split,spin-off'], ['sip']))

    def filled(self, alpaca, yahoo):
        """What is left of a stock after a look at the second source."""
        import pandas as pd
        names = ('Open', 'High', 'Low', 'Close', 'Volume')
        got = pd.concat({'A': pd.DataFrame([r[1:] for r in yahoo], [pd.Timestamp(r[0]) for r in yahoo], names)}, axis=1)
        day, week = {'A': alpaca}, {'A': []}
        with mock.patch('yfinance.download', return_value=got) as ask:
            n = scan.fill(day, week, alpaca[-1][0])
        return n, day['A'], ask.called

    def test_a_jump_nobody_earned_comes_from_yahoo(self):
        swap, right = days([50] * 200 + [100] * 100), days([100] * 300)      # 2 old shares became 1 new share
        self.assertEqual(self.filled(swap, right)[:2], (1, right))
        self.assertEqual(self.filled(right, swap), (0, right, False))        # no jump, nobody is asked

    def test_a_real_jump_stays(self):
        news = days([50] * 200 + [100] * 100)
        self.assertEqual(self.filled(news, news)[:2], (0, news))
        self.assertEqual(self.filled(news, days([5] * 200 + [100] * 100))[:2], (0, news))       # Yahoo is the wrong one here

    def test_an_older_company_with_the_same_ticker_is_cut_off(self):
        old, new = days([.04] * 30), days([20] * 50, start=300)
        self.assertEqual(scan.newest(old + new), new)
        self.assertEqual(scan.newest(new), new)
        weeks = [r for r in old + new if dt.date.fromisoformat(r[0]).weekday() == 0]
        day, week = scan.clean({'A': old + new}, {'A': weeks})
        self.assertEqual((day['A'], week['A'][0][0] >= new[0][0]), (new, True))

    def test_the_newest_week_knows_nothing_about_today(self):
        day = {'A': [['2026-12-28', 10, 12, 9, 11, 5], ['2026-12-29', 11, 13, 10, 12, 6]], 'B': [['2026-12-24', 1, 1, 1, 1, 1]]}
        old = ['2026-12-21', 8, 9, 7, 8, 9]
        week = {'A': [old, ['2026-12-28', 10, 99, 1, 50, 999]], 'B': [old, ['2026-12-28', 1, 2, 1, 2, 3]], 'C': []}
        scan.last_week(day, week)
        self.assertEqual(week, {'A': [old, ['2026-12-28', 10, 13, 9, 12, 11]], 'B': [old], 'C': []})

    def test_new_shares_start_a_new_history(self):
        old, new = days([26] * 60), days([7] * 40, start=84)
        self.assertEqual(old[-1][0] < new[0][0], True)
        self.assertEqual(scan.same_shares(old + new), new)                   # normal trading: the shares were exchanged
        news = [new[0][:5] + [30_000], *new[1:]]
        self.assertEqual(scan.same_shares(old + news), old + news)           # 30 times the trading: real news, all prices stay

    def test_the_pace_keeps_calls_apart(self):
        waits, clock = [], [100.0]
        with mock.patch.object(scan.time, 'monotonic', lambda: clock[0]), mock.patch.object(scan.time, 'sleep', waits.append):
            p = scan.Pace()
            for _ in range(3):
                p.wait()
        self.assertEqual([round(w, 3) for w in waits], [0, round(60 / 190, 3), round(120 / 190, 3)])

    def test_a_stock_yahoo_forgets_stays_for_two_weeks(self):
        line = lambda n, cap=500, **k: {'n': n, 'cap': cap, 'rep': None, 'sec': 'Energy', 'ind': 'Oil', **k}
        last = {'AAA': line('A', p=9.0), 'BBB': line('B', p=9.0, miss='2026-12-20'), 'CCC': line('C', p=9.0, miss='2026-12-10'), 'DDD': line('D', p=2.5), 'AIRTP': line('F', p=9.0), 'EEE': line('E', p=9.0)}
        got = scan.steady({'EEE': line('E', None)}, last, dt.date(2026, 12, 30))
        self.assertEqual({t: x.get('miss') for t, x in got.items()}, {'EEE': None, 'AAA': '2026-12-30', 'BBB': '2026-12-20'})
        self.assertEqual((got['EEE']['cap'], got['AAA']['ind'], 'p' in got['AAA']), (500, 'Oil', False))

    def test_a_bond_of_a_listed_company_is_left_out(self):
        line = lambda n, cap: {'n': n, 'cap': cap, 'rep': None, 'sec': None, 'ind': None}
        got = scan.steady({'NAVI': line('Navient', 900), 'JSM': line('Navient', None), 'KOF': line('Coca-Cola FEMSA', None)}, {}, dt.date(2026, 12, 30))
        self.assertEqual(sorted(got), ['KOF', 'NAVI'])

    def test_preferred_shares_are_not_asked_for(self):
        quote = lambda t: {'symbol': t, 'quoteType': 'EQUITY', 'longName': t, 'marketCap': 5e8}
        names = ['AGNC', 'AGNCM', 'VLYPP', 'GOOGL', 'CMCSA', 'FWONK', 'BRK-B', 'BAC-PL']
        with mock.patch('yfinance.screen', return_value={'total': 8, 'quotes': [quote(t) for t in names]}):
            got = scan.stock_list({t: ('Energy', 'Oil') for t in ('AGNC', 'GOOGL', 'CMCSA', 'FWONK', 'BRK.B')})
        self.assertEqual(sorted(got), ['AGNC', 'BRK.B', 'CMCSA', 'FWONK', 'GOOGL'])

    def test_a_saved_close_is_not_scanned_again(self):
        with mock.patch('sessions.completed_session', return_value='2026-12-29'), mock.patch('daily.db', return_value=[{'data': {'asof': '2026-12-29'}}]) as db, \
                mock.patch.object(scan, 'stock_list') as ask, mock.patch.object(scan.sys, 'argv', ['scan.py', '--auto']), contextlib.redirect_stdout(io.StringIO()):
            scan.main()
        ask.assert_not_called()
        self.assertEqual(db.call_count, 1)

    def test_charts_are_saved_before_the_list(self):
        calls = []
        with mock.patch('daily.db', side_effect=lambda path, body=None, prefer=None, method=None: calls.append((path, body, method))):
            scan.save({'A': {}}, {f'T{i}': {'D': '', 'W': ''} for i in range(201)}, {'asof': '2026-12-29'})
        self.assertEqual([len(b) if b else None for _, b, _ in calls], [200, 1, 1, None])
        self.assertEqual((calls[2][1][0]['ticker'], calls[2][1][0]['data']['asof'], calls[3][2]), ('_list', '2026-12-29', 'DELETE'))
        self.assertIn('not.in.(_list,_earn)', calls[3][0])                  # the two lists never get old


class New(unittest.TestCase):
    BRK = lambda self, d, conf=None: {'brk': {'s': 'confirmed' if conf else 'breakout', 'd': d, 'conf': conf}}
    NEAR = {'near': {'lv': 1}}

    def marks(self, now, before, asof='2026-12-28', want='2026-12-29', **more):
        row = {'D': {}, 'W': {}, **now}
        last = scan.mark_new({'A': row}, {'asof': asof, 'rows': {'A': {'D': {}, 'W': {}, **before}}, **more}, want)
        return row.get('new'), row.get('seen'), last

    def test_a_breakout_of_today_is_new_and_an_old_one_is_not(self):
        self.assertEqual(self.marks({'D': self.BRK('2026-12-29')}, {}), ({'D': 'broke'}, None, '2026-12-28'))
        self.assertEqual(self.marks({'D': self.BRK('2026-12-28')}, {}), (None, None, '2026-12-28'))
        self.assertEqual(self.marks({'D': self.BRK('2026-12-23', '2026-12-29')}, {})[0], {'D': 'conf'})
        self.assertEqual(self.marks({'D': {'fail': {'end': '2026-12-29'}}}, {})[0], {'D': 'fail'})
        self.assertEqual(self.marks({'D': {'down': {'d': '2026-12-29'}}}, {})[0], {'D': 'down'})
        self.assertIsNone(self.marks({'D': {'sup': {'atrs': 0}}}, {})[0])

    def test_a_missed_evening_is_caught_up(self):
        self.assertEqual(self.marks({'D': self.BRK('2026-12-24')}, {}, asof='2026-12-23')[0], {'D': 'broke'})

    def test_near_is_news_only_after_a_week_away(self):
        self.assertEqual(self.marks({'D': self.NEAR}, {})[0], {'D': 'near'})
        self.assertIsNone(self.marks({'D': self.NEAR}, {'D': self.NEAR})[0])                       # it was there yesterday
        self.assertEqual(self.marks({}, {'D': self.NEAR})[1], {'D': '2026-12-28'})                 # it left today
        self.assertIsNone(self.marks({'D': self.NEAR}, {'seen': {'D': '2026-12-22'}})[0])
        self.assertEqual(self.marks({'D': self.NEAR}, {'seen': {'D': '2026-12-21'}})[0], {'D': 'near'})

    def test_a_second_scan_of_the_same_close_says_the_same(self):
        same = dict(asof='2026-12-29', since='2026-12-28')
        self.assertEqual(self.marks({'D': self.BRK('2026-12-29')}, {}, **same), ({'D': 'broke'}, None, '2026-12-28'))
        self.assertEqual(self.marks({'D': self.NEAR}, {'D': self.NEAR, 'new': {'D': 'near'}}, **same)[0], {'D': 'near'})
        self.assertIsNone(self.marks({'D': self.NEAR}, {'D': self.NEAR}, **same)[0])
        self.assertEqual(self.marks({'D': self.BRK('2026-12-29')}, {}, asof='2026-12-29'), (None, None, None))      # nothing to compare with

    def test_weeks_are_news_once_on_their_last_day(self):
        week = {'W': self.BRK('2026-12-21')}                                                       # that week ended on Dec 24
        self.assertEqual(self.marks(week, {}, asof='2026-12-23', want='2026-12-24')[0], {'W': 'broke'})
        self.assertIsNone(self.marks(week, {}, asof='2026-12-24', want='2026-12-28')[0])

    def test_the_report_day_and_its_time(self):
        at = lambda *x: int(dt.datetime(*x, tzinfo=scan.ET).timestamp())
        self.assertEqual(scan.report_day(at(2027, 1, 14, 8, 30), False), {'rep': '2027-01-14', 'rs': 'b', 'sure': True})
        self.assertEqual(scan.report_day(at(2027, 1, 28, 16, 0), True), {'rep': '2027-01-28', 'rs': 'a'})
        self.assertEqual(scan.report_day(int(dt.datetime(2027, 1, 28, tzinfo=dt.timezone.utc).timestamp()), None), {'rep': '2027-01-28'})
        self.assertEqual(scan.report_day(None, None), {'rep': None})

    def test_index_lists_are_asked_once_a_week(self):
        rows = {'AAA': {'ix': '5N'}, 'BBB': {}}
        with mock.patch.object(scan, 'index_page', side_effect=lambda page: {'AAA', 'CCC'} if '500' in page else {'AAA'}) as ask, contextlib.redirect_stdout(io.StringIO()):
            self.assertEqual(scan.index_marks(rows, dt.date(2026, 12, 30)), {'AAA': '5N'})
            ask.assert_not_called()
            self.assertEqual(scan.index_marks(rows, dt.date(2027, 1, 1)), {'AAA': '546N', 'CCC': '5'})
            ask.side_effect = OSError
            self.assertEqual(scan.index_marks(rows, dt.date(2027, 1, 1)), {'AAA': '5N'})           # no answer: the last lists stay


if __name__ == '__main__':
    unittest.main()
