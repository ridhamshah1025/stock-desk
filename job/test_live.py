import datetime as dt
import json
import unittest
from unittest import mock
from urllib.error import HTTPError

import live
import pulse
import scan
from events import ET

DAY = '2026-12-30'
NOW = dt.datetime(2026, 12, 30, 11, 0, tzinfo=ET)


def snap(p=110.0, was=100.0, day=DAY):
    return {'dailyBar': {'t': day + 'T05:00:00Z', 'c': p}, 'prevDailyBar': {'c': was}}


class Live(unittest.TestCase):
    def go(self, listed, saved, found, now=NOW, fetch=None, later=None):
        """`listed` is the day of the list, `later` its day when the prices are about to be written."""
        wrote, asked, days = [], [], [listed, later or listed]

        def db(path, body=None, prefer=None, method=None):
            if body is not None:
                return wrote.append(body[0])
            if 'asof:data->>asof' in path:
                return [{'asof': days.pop(0)}] if listed else []
            if path.endswith('_list'):
                return [{'data': {'asof': listed, 'rows': {'NEW': {'p': 1}}}}]
            return [{'data': saved}] if saved else []
        said = live.refresh(db, now, fetch=fetch or (lambda names: asked.append(names) or {t: found[t] for t in names if t in found}))
        return said, wrote, asked

    def test_price_of_today_only(self):
        self.assertEqual(live.price(snap(), DAY), [110.0, 10.0])
        for bad in (snap(day='2026-12-29'), snap(p=300), None, {}):        # not traded today, new shares for old ones
            self.assertIsNone(live.price(bad, DAY))

    def test_hours(self):
        for h, m, ok in ((9, 30, False), (9, 46, True), (16, 45, True), (16, 55, False), (4, 0, False)):
            self.assertEqual(live.is_time(NOW.replace(hour=h, minute=m)), ok)
        self.assertFalse(live.is_time(dt.datetime(2027, 1, 1, 11, tzinfo=ET)))                      # a holiday
        self.assertFalse(live.is_time(dt.datetime(2026, 12, 24, 14, 30, tzinfo=ET)))                # closes at 1 PM

    def test_names_come_from_the_evening_scan(self):
        said, wrote, asked = self.go('2026-12-29', {'asof': '2026-12-29', 'p': {'AAA': [1, 2], 'BRK.B': [3, 4], 'x&y': None}}, {'AAA': snap(), 'BRK.B': snap(90)})
        self.assertEqual(asked, [['AAA', 'BRK.B']])
        self.assertEqual(wrote[0]['data'], {'asof': '2026-12-29', 'day': DAY, 'at': '2026-12-30T10:45-05:00', 'closed': False, 'p': {'AAA': [110.0, 10.0], 'BRK.B': [90, -10.0]}})
        self.assertNotIn('AAA', said)

    def test_names_of_an_older_list_are_replaced(self):
        for saved in (None, {'asof': '2026-12-28', 'p': {'OLD': [1, 1]}}):
            wrote = self.go('2026-12-29', saved, {'NEW': snap(), 'OLD': snap()})[1]
            self.assertEqual((wrote[0]['data']['asof'], wrote[0]['data']['p']), ('2026-12-29', {'NEW': [110.0, 10.0]}))

    def test_the_evening_scan_wins(self):
        names = {'asof': '2026-12-29', 'p': {'NEW': None}}
        self.assertEqual(self.go(DAY, names, {'NEW': snap()})[1:], ([], []))                         # saved before
        self.assertEqual(self.go('2026-12-29', names, {'NEW': snap()}, later=DAY)[1], [])           # saved while the prices came in
        self.assertEqual(self.go(None, None, {})[1], [])

    def test_the_last_prices_of_the_day_are_marked(self):
        names = {'asof': '2026-12-23', 'p': {'NEW': None}}
        early = self.go('2026-12-23', names, {'NEW': snap(day='2026-12-24')}, now=dt.datetime(2026, 12, 24, 13, 30, tzinfo=ET))[1][0]['data']
        self.assertEqual((early['at'], early['closed']), ('2026-12-24T13:00-05:00', True))

    def test_one_bad_name_does_not_stop_the_others(self):
        def fetch(names):
            if 'BAD' in names:
                raise HTTPError('u', 400, 'bad', {}, None)
            return dict.fromkeys(names, snap())
        p = self.go('2026-12-29', {'asof': '2026-12-29', 'p': dict.fromkeys(['AAA', 'BAD', 'CCC', 'DDD', 'EEE'])}, {}, fetch=fetch)[1][0]['data']['p']
        self.assertEqual([t for t, v in p.items() if not v], ['BAD'])

        def down(names):
            raise HTTPError('u', 403, 'no', {}, None)
        with self.assertRaises(HTTPError):
            self.go('2026-12-29', {'asof': '2026-12-29', 'p': {'AAA': None}}, {}, fetch=down)

    def test_most_prices_must_be_there(self):
        self.assertEqual(self.go('2026-12-29', {'asof': '2026-12-29', 'p': dict.fromkeys('ABCD')}, {'A': snap()})[1], [])

    def test_evening_row(self):
        self.assertEqual(live.closes({'A': {'p': 5, 'day': 1.5}}, DAY), {'asof': DAY, 'day': DAY, 'at': None, 'p': {'A': [5, 1.5]}})


class Bias(unittest.TestCase):
    def test_five_checks(self):
        bars = lambda c: [[0, 0, 0, 0, x] for x in c]
        up, down, mid = bars(range(1, 251)), bars(range(250, 0, -1)), bars([*range(1, 200), *range(400, 350, -1), 210])
        rows = lambda n: {str(i): {'big': 1 if i < n else -1, 'up': i < n, 'period': {'day': 1 if i < n else -1}} for i in range(100)}
        got = scan.market_bias({'SPY': up, 'QQQ': up, 'IWM': down}, {**rows(60), 'T': {'themeOnly': True, 'big': -1, 'up': False}})
        self.assertEqual((got['word'], got['up'], got['down'], got['rose'], got['fell']), ('up', 4, 1, 60, 40))
        self.assertEqual(got['checks'][2], [-1, 'Small companies are under the 50-day and 200-day lines'])
        self.assertEqual(got['checks'][3], [1, '60% of all stocks are over their 200-day line'])
        self.assertEqual(scan.market_bias({'SPY': down, 'QQQ': down, 'IWM': down}, rows(50))['word'], 'down')
        got = scan.market_bias({'SPY': up, 'QQQ': mid}, rows(50))
        self.assertEqual((got['word'], got['checks'][1][0], len(got['checks'])), ('mixed', 0, 4))


class Desk(unittest.TestCase):
    def test_boxes(self):
        now = dt.datetime(2026, 12, 30, 12, tzinfo=ET)
        story = lambda t, src='': f'<item><title>{t}</title><link>https://x.test/{abs(hash(t))}</link><pubDate>Wed, 30 Dec 2026 10:00:00 GMT</pubDate>{f"<source>{src}</source>" if src else ""}</item>'
        feeds = {'bbci.co.uk/news/technology': story('OpenAI opens an office') + story('New phone law') + story('3 stocks to buy now'),
                 'bbci.co.uk/news/world': ''.join(story(f'World story {i}') for i in range(6)),
                 'news.google': story('Anthropic grows - Reuters', 'Reuters') + story('AI blog - Nobody', 'Nobody')}

        def load(url):
            hit = next((v for k, v in feeds.items() if k in url), None)
            if hit is None:
                raise OSError
            return f'<rss><channel>{hit}</channel></rss>'.encode()
        issues = []
        got = pulse.desk_news(now, {'tech': [{'t': 'old'}]}, issues, load)
        self.assertEqual({k: sorted(x['t'] for x in v) for k, v in got.items()}, {
            'ai': ['Anthropic grows', 'OpenAI opens an office'], 'tech': ['New phone law'], 'world': ['World story 0', 'World story 1', 'World story 2']})
        self.assertTrue(issues)

        def down(url):
            raise OSError
        self.assertEqual(pulse.desk_news(now, {'tech': [{'t': 'old'}]}, [], down), {'ai': [], 'tech': [{'t': 'old'}], 'world': []})
        json.dumps(got)

    def test_a_surprise_keeps_the_last_news(self):
        with mock.patch('pulse.desk_news', side_effect=KeyError), mock.patch('sys.stderr'):
            self.assertEqual(pulse.desk_safe(None, {'ai': [1]}, []), {'ai': [1]})


if __name__ == '__main__':
    unittest.main()
