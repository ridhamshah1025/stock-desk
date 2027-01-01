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
        d, o, h, l, c, v = self.cols(up + [106])  # above 105, but less than 1% above it
        self.assertEqual(scan.read(d, h, l, c, v, len(c))['brk']['s'], 'breakout')
        d, o, h, l, c, v = self.cols(up + [106.05])
        b = scan.read(d, h, l, c, v, len(c))['brk']
        self.assertEqual((b['s'], b['d'], b['conf']), ('confirmed', d[-2], d[-1]))

    def test_confirmed_leaves_the_list_after_7_days(self):
        up = wave(200) + [97, 99, 104, 106.05]
        # Thursday confirmation is still visible on Wednesday and expires on Thursday.
        for n, there in ((4, True), (5, False)):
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


    def test_buffer_and_expiry_in_both_directions(self):
        from market_levels import follow
        at = lambda i: 100
        self.assertEqual(follow([100, 101, 98], 102, at, 1, True)[0], 'breakout')
        self.assertEqual(follow([100, 101, 97.99], 102, at, 1, True)[0], 'failed')
        self.assertEqual(follow([100, 101, 104, 97], 102, at, 1, True)[3], 'Confirmed, did not hold')
        self.assertEqual(follow([100, 99, 97.03], 98, at, 1, False)[0], 'warning')
        self.assertEqual(follow([100, 99, 97.02], 98, at, 1, False)[0], 'confirmed')
        self.assertIsNone(follow([100, 99, 97.02, 96], 98, at, 1, False))
        self.assertIsNone(follow([100, 99, 102.01], 98, at, 1, False))

    def test_first_small_cross_is_not_yet_a_break(self):
        d, _, h, l, c, v = self.cols(wave(200) + [97, 99, 101.5, 103])
        self.assertNotIn('brk', scan.read(d, h, l, c, v, len(c) - 1))
        self.assertEqual(scan.read(d, h, l, c, v, len(c))['brk']['d'], d[-1])


    def test_sloped_support_keeps_the_two_test_dates_and_the_original_break(self):
        d, o, h, l, c, v = self.cols([110 + i / 100 for i in range(42)])
        # Two well-separated lows form a line rising by $0.10 per bar.
        l[6], l[26] = 100, 102
        c[39], l[39] = 102, 101
        c[40], l[40] = 101.5, 100.5
        c[41], l[41] = 101, 100
        before = scan.read(d, h, l, c, v, 39)
        self.assertEqual(before['sup']['lo'], 103.2)
        self.assertNotIn('down', before)
        b = scan.read(d, h, l, c, v, 42)['down']
        self.assertEqual((b['first'], b['second'], b['d']), (d[6], d[26], d[39]))
        self.assertEqual((b['at'], b['lv'], b['target']), (103.3, 103.5, 99.99))
        self.assertEqual(b['expires'], str(dt.date.fromisoformat(d[39]) + dt.timedelta(days=15)))

    def test_earlier_pierced_pivot_disqualifies_the_old_ceiling(self):
        from market_levels import tested_lines
        p = [90 + i / 100 for i in range(42)]
        p[6], p[18], p[30] = 110, 108, 102
        found = {(a,b) for a,b,*_ in tested_lines(p, [89]*42, True)}
        self.assertNotIn((6,30), found)
        self.assertIn((6,18), found)

    def test_a_swing_needs_three_finished_bars_on_both_sides(self):
        from market_levels import tested_lines
        p = [90 + i / 100 for i in range(34)]
        p[6], p[30] = 110, 102
        self.assertFalse(list(tested_lines(p[:-1], [89]*33, True)))
        self.assertTrue(list(tested_lines(p, [89]*34, True)))

    def test_weekly_confirmation_uses_sessions_including_short_weeks(self):
        from market_levels import follow
        at = lambda i: 100
        held = [100, 101, 101, 101, 101, 101]
        self.assertEqual(follow(held, 102, at, 1, True, weekly=True,
                                sessions=[5,10,15,20,25,29])[0], 'breakout')
        self.assertIsNone(follow(held, 102, at, 1, True, weekly=True,
                                 sessions=[5,10,15,20,25,30]))
        self.assertEqual(follow(held[:-1]+[104], 102, at, 1, True, weekly=True)[0], 'confirmed')
        self.assertIsNone(follow(held[:-1]+[104,105], 102, at, 1, True, weekly=True))

    def test_breakdown_uses_calendar_days_through_the_deadline(self):
        from market_levels import follow
        def drop(day, close):
            dates = [dt.date(2026, 12, 30), dt.date(2026, 12, 31), dt.date(2027, 1, day)]
            return follow([100, 99, close], 98, lambda i: 100, 1, False, dates)
        self.assertEqual(drop(14, 98)[0], 'warning')
        self.assertEqual(drop(15, 97)[0], 'confirmed')
        self.assertIsNone(drop(15, 98))
        self.assertIsNone(drop(16, 97))
        self.assertIsNone(drop(4, 102.01))

    def test_support_watch_uses_seven_percent_of_support(self):
        for close, watching in [(107, True), (107.01, False)]:
            d, o, h, l, c, v = self.cols([110 + i / 100 for i in range(40)] + [close])
            l[6] = l[26] = 100
            support = scan.read(d, h, l, c, v, len(c))['sup']
            self.assertEqual((support['lv'], support['watch']), (100, watching))

    def test_breakout_timeout_is_not_a_price_reversal(self):
        from market_levels import follow
        at = lambda i: 100
        held = [100, 101] + [101] * 19
        self.assertEqual(follow(held, 102, at, 1, True)[0], 'breakout')
        self.assertEqual(follow(held + [104], 102, at, 1, True)[0], 'confirmed')
        self.assertIsNone(follow(held + [101], 102, at, 1, True))

    def test_watch_since_is_the_first_close_of_this_visit(self):
        d, o, h, l, c, v = self.cols([120 + i / 100 for i in range(60)] + [108, 106, 105])
        l[6] = l[26] = 100
        for i in (60, 61, 62):
            l[i] = c[i] - 1
        support = scan.read(d, h, l, c, v, len(c))['sup']
        self.assertEqual((support['lv'], support['watch'], support['in']), (100, True, d[61]))

    def test_the_candle_after_a_bounce_agrees_or_not(self):
        for later, ok in [([], None), ([104], True), ([102], False), ([99], 'gone')]:
            closes = [112 + i % 2 for i in range(61)] + [103] + later
            d, o, h, l, c, v = self.cols(closes)
            l[6] = l[26] = 100
            o[61], h[61], l[61], c[61] = 102.6, 103.2, 100.2, 103
            x = scan.read(d, h, l, c, v, len(c), opens=o).get('sup', {})
            self.assertEqual(x.get('bounce', {}).get('ok', 'gone'), ok, later)

    def test_watch_and_failed_breakout_are_mutually_exclusive(self):
        d, _, h, l, c, v = self.cols(wave(200) + [97, 99, 104, 98])
        x = scan.read(d, h, l, c, v, len(c))
        self.assertIn('fail', x)
        self.assertNotIn('near', x)


class Rows(unittest.TestCase):
    def test_additional_members_need_an_equity_and_a_current_close(self):
        self.assertTrue({'NIO', 'PENG', 'SOUN'} <= scan.theme_names())
        want = '2026-12-30'
        current = [[want, 1, 2, 1, 2, 2500]]
        prices = {'A': current, 'B': [['2026-12-29', 1, 2, 1, 2, 2500]], 'C': current}
        quotes = {'A': dict(quoteType='EQUITY', marketCap=256000000, longName='Small',
                            revenueGrowth=.25, netIncomeToCommon=0, freeCashflow=-10),
                  'C': dict(quoteType='ETF')}
        with mock.patch('yfinance.Ticker', side_effect=lambda t: mock.Mock(info=quotes[t])) as quote:
            extra = scan.theme_stocks(set(prices), prices, want, {})
        self.assertEqual(quote.call_count, 2)
        self.assertEqual(set(extra), {'A'})
        self.assertTrue(extra['A']['themeOnly'])
        self.assertEqual(extra['A']['cap'], 256)
        self.assertEqual(extra['A']['business']['checks'], [True, False, None, False])

    def test_older_theme_metadata_never_carries_over_signals(self):
        want = '2026-12-30'
        old = {'A': dict(INFO, themeOnly=True, new={'D':'conf'}, D={'brk':{}}, p=1.24)}
        with mock.patch('yfinance.Ticker', side_effect=TimeoutError):
            info = scan.theme_stocks({'A'}, {'A': [[want, 2, 2, 2, 2, 500]]}, want, old)
        self.assertEqual(info, {'A': dict(INFO, themeOnly=True)})

    def test_calendar_periods_use_the_previous_market_close(self):
        d = ['2025-12-30', '2025-12-31', '2026-11-30', '2026-12-24', '2026-12-29', '2026-12-30']
        c = [292.63, 285.41, 600, 625, 700, 698.22]
        bases = scan.period_bases(d)
        self.assertEqual(bases, dict(day=d[4], wtd=d[3], mtd=d[2], ytd=d[1]))
        self.assertAlmostEqual(scan.period_moves(d, c, bases)['ytd'], 144.6, delta=.05)
        self.assertEqual(scan.moved(d, c)['yr'], 138.6)
        self.assertIsNone(scan.period_moves(d[2:], c[2:], bases)['ytd'])
        self.assertIsNone(scan.period_moves(d[:3] + d[4:], c[:3] + c[4:], bases)['wtd'])
        self.assertEqual(set(scan.period_bases(['2026-12-31', '2027-01-04']).values()), {'2026-12-31'})

    def test_only_index_members_can_override_the_shell_label(self):
        shell = {'ind': 'Shell Companies'}
        self.assertFalse(scan.listed_company('TEST', shell, {}))
        self.assertTrue(scan.listed_company('TEST', shell, {'TEST': '5N'}))

    def test_company_checks_preserve_unknowns_and_do_not_refresh_every_close(self):
        stocks = {'A': {}, 'B': {}, 'C': {}}
        query = mock.Mock(side_effect=lambda op, f: {'A'} if op == 'gt' else {'B'})
        today = dt.date(2026, 12, 30)
        scan.company_checks(stocks, {}, today, query)
        self.assertEqual(stocks['A']['business']['checks'], [True] * 4)
        self.assertEqual(stocks['B']['business']['checks'], [False] * 4)
        self.assertNotIn('business', stocks['C'])
        saved = {'A': {}}
        scan.company_checks(saved, stocks, today, query)
        self.assertEqual(saved['A'], stocks['A'])
        self.assertEqual(query.call_count, 8)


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

    def test_weekly_prices_and_chart_use_the_same_closed_week(self):
        day = days(wave(252))  # Tuesday, with the current week still open
        weeks = day[::5]
        weeks[-1][4] = 800
        for bars in (weeks, weeks[:-1]):
            _, row, chart = scan.one(('TEST', INFO, day, bars, 0))
            back = json.loads(gzip.decompress(base64.b64decode(chart['W'])))
            self.assertEqual(back[-1][0], int(weeks[-2][0].replace('-', '')))
            self.assertEqual(row['wp'], weeks[-2][4])
            self.assertEqual(back[-1][4], row['wp'])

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

    def test_list_timeout_retries_the_same_snapshot(self):
        batch = [{'ticker': '_list', 'data': {'rows': {'T': {}}}, 'updated_at': 'stamp'}]
        error = scan.HTTPError('test', 500, 'timeout', {}, None)
        db = mock.Mock(side_effect=[error, [{'ticker': '_list'}]])
        with mock.patch.object(scan.time, 'sleep') as sleep:
            scan.save_batch(db, batch)
        sleep.assert_called_once_with(5)
        self.assertEqual(db.call_count, 2)
        db.assert_called_with('scan?ticker=eq._list&select=ticker',
                              {'data': batch[0]['data'], 'updated_at': 'stamp'},
                              'return=representation', method='PATCH')

    def test_missing_list_after_timeout_is_inserted(self):
        batch = [{'ticker': '_list', 'data': {}, 'updated_at': 'stamp'}]
        db = mock.Mock(side_effect=[TimeoutError(), [], None])
        with mock.patch.object(scan.time, 'sleep'):
            scan.save_batch(db, batch)
        self.assertEqual(db.call_count, 3)
        self.assertEqual(db.call_args_list[0], db.call_args_list[-1])

    def test_failed_chart_stops_before_publishing_or_cleanup(self):
        for error, attempts in [(scan.HTTPError('test', 403, 'denied', {}, None), 1), (TimeoutError(), 4)]:
            with mock.patch('daily.db', side_effect=error) as db, mock.patch.object(scan.time, 'sleep'):
                with self.assertRaises(type(error)):
                    scan.save({}, {'T': {}}, {})
            self.assertEqual(db.call_count, attempts)
            self.assertTrue(all(call.args[1][0]['ticker'] == 'T' for call in db.call_args_list))

    def test_charts_are_saved_before_the_list(self):
        calls = []
        with mock.patch('daily.db', side_effect=lambda path, body=None, prefer=None, method=None: calls.append((path, body, method))):
            scan.save({'A': {}}, {f'T{i}': {'D': '', 'W': ''} for i in range(201)}, {'asof': '2026-12-29'})
        self.assertEqual([len(b) if b else None for _, b, _ in calls], [200, 1, 1, 1, None])
        self.assertEqual((calls[2][1][0]['ticker'], calls[2][1][0]['data']['asof'], calls[4][2]), ('_list', '2026-12-29', 'DELETE'))
        self.assertEqual(calls[3][1][0]['ticker'], '_live')
        self.assertIn('not.in.(_list,_earn,_about,_live)', calls[4][0])                  # the two lists never get old


class About(unittest.TestCase):
    def test_short_text_ends_after_a_sentence(self):
        text = 'Acme Inc. makes tools. ' + 'It sells them in many shops around the world. ' * 20
        got = scan.short_text(text)
        self.assertTrue(got.startswith('Acme Inc. makes tools. It sells'))
        self.assertTrue(got.endswith('.') and len(got) <= scan.ABOUT)
        self.assertEqual(scan.short_text(None), '')

    def test_biggest_first_keeps_old_texts_and_stops_when_yahoo_does(self):
        rows = {'A': {'cap': 1}, 'B': {'cap': 9}, 'C': {'cap': 5}}
        asked = []
        got = scan.learn_about(rows, {'A': 'Old.', 'GONE': 'x'}, lambda t: asked.append(t) or f'{t} does things.')
        self.assertEqual((asked, got), (['B', 'C'], {'A': 'Old.', 'B': 'B does things.', 'C': 'C does things.'}))
        asked.clear()
        scan.learn_about({f'T{i}': {'cap': i} for i in range(50)}, {}, lambda t: asked.append(t))
        self.assertEqual(len(asked), 10)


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

    def test_failed_index_does_not_prevent_other_lists_from_updating(self):
        def fetch(page):
            if 'NASDAQ' in page:
                raise OSError
            return {'CCC'} if '500' in page else {'AAA'}
        with mock.patch.object(scan, 'index_page', side_effect=fetch), contextlib.redirect_stdout(io.StringIO()):
            marks = scan.index_marks({'AAA': {'ix': '5N'}}, dt.date(2026, 12, 30), refresh=True)
        self.assertEqual(marks, {'AAA': '46N', 'CCC': '5'})

    def test_support_confirmation_remains_visible_during_a_breakout(self):
        row = {'D': {'brk': {'s': 'breakout', 'd': '2026-12-30'},
                     'down': {'s': 'confirmed', 'd': '2026-12-28', 'conf': '2026-12-30'}}, 'W': {}}
        scan.mark_new({'ABC': row}, {'asof': '2026-12-29'}, '2026-12-30')
        self.assertEqual(row['new'], {'D': 'broke'})
        self.assertEqual(row['D']['freshSupport'], 'broken')


if __name__ == '__main__':
    unittest.main()
