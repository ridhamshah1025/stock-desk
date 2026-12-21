import datetime as dt
import unittest

import pulse
from events import ET

RSS = b"""<?xml version="1.0"?><rss><channel>
<item><title>UBS cuts Nvidia price target to $170 - Reuters</title><link>https://news.google.com/a</link>
<pubDate>Thu, 17 Dec 2026 17:01:00 GMT</pubDate><source url="https://reuters.com">Reuters</source></item>
<item><title>Node.js urges upgrade to 26.15.1 - Reuters</title><link>https://news.google.com/b</link>
<pubDate>Thu, 17 Dec 2026 16:00:00 GMT</pubDate><source url="https://reuters.com">Reuters</source></item>
<item><title>Celebrity wedding photos</title><link>https://x.com/c</link>
<pubDate>Thu, 17 Dec 2026 15:00:00 GMT</pubDate></item>
<item><title>Fed holds rates steady</title><link>http://insecure.com/d</link>
<pubDate>Thu, 17 Dec 2026 15:00:00 GMT</pubDate></item>
<item><title>Broken date</title><link>https://x.com/e</link><pubDate>soon</pubDate></item>
</channel></rss>"""


class Pulse(unittest.TestCase):
    def test_parse_keeps_market_stories_only(self):
        out = pulse.parse_rss(RSS, 'Google News', ['NVDA', 'AAPL'])
        self.assertEqual([x['t'] for x in out], ['UBS cuts Nvidia price target to $170'])  # software "upgrade" dropped
        call = out[0]
        self.assertEqual((call['topic'], call['symbols'], call['src']), ('Analyst', ['NVDA'], 'Reuters'))
        self.assertTrue(call['at'].startswith('2026-12-17T12:01'))  # shown in New York time

    def test_topics(self):
        self.assertEqual(pulse.topic('Powell signals two rate cuts in 2027'), 'Fed & economy')
        self.assertEqual(pulse.topic('Walmart shoppers pull back on holiday spending'), 'Retail & consumer')
        self.assertEqual(pulse.topic('OpenAI signs new data center deal'), 'Tech & AI')
        self.assertIsNone(pulse.topic('Celebrity wedding photos'))
        self.assertEqual(pulse.symbols('Meta and Alphabet lead; AMD slips', ['META', 'GOOGL', 'AMD', 'MU']), ['META', 'GOOGL', 'AMD'])

    def test_merge_dedupes_and_drops_old(self):
        now = dt.datetime(2026, 12, 17, 16, 0, tzinfo=ET)
        at = lambda h: (now - dt.timedelta(hours=h)).isoformat()
        old = [{'t': 'Same story!', 'at': at(3)}, {'t': 'Too old', 'at': at(60)}]
        new = [{'t': 'same story', 'at': at(1)}, {'t': 'Fresh', 'at': at(0.5)}]
        self.assertEqual([x['t'] for x in pulse.merge(old, new, now)], ['Fresh', 'same story'])

    def test_readings_and_format(self):
        obs = [('2026-11-01', 154.9), ('2026-10-01', 153.7)] + [('x', 140.0)] * 11
        self.assertEqual(pulse.fmt(pulse.reading(obs, 'mom')[1], 'pct'), '0.8%')
        self.assertEqual(pulse.fmt(pulse.reading(obs, 'yoy')[1], 'pct'), '10.6%')
        self.assertEqual(pulse.fmt(181000, 'K'), '181K')
        self.assertEqual(pulse.fmt(1191, 'Mth'), '1.19M')
        self.assertEqual(pulse.fmt(pulse.reading([('d', 159500), ('d', 159450)], 'diff')[1], 'Kth'), '50K')

    def test_actuals_only_after_release(self):
        now = dt.datetime(2026, 12, 17, 9, 0, tzinfo=ET)
        econ = [{'d': '2026-12-17', 'time': '08:30', 't': 'Unemployment Claims'},
                {'d': '2026-12-17', 'time': '08:30', 't': 'Philly Fed Manufacturing Index'},
                {'d': '2026-12-18', 'time': '08:30', 't': 'Core PCE Price Index m/m'},
                {'d': '2026-12-17', 'time': '10:00', 't': 'Pending Home Sales m/m'}]
        series = {'ICSA': ('2026-12-17', [('2026-12-12', 181000.0)]),
                  'GACDFSA066MSFRBPHI': ('2026-11-20', [('2026-11-01', 6.3)])}   # not updated yet today
        issues = []
        pulse.actuals(econ, now, 'key', issues, fetch=lambda sid, key: series[sid])
        self.assertEqual(econ[0]['act'], '181K')
        self.assertNotIn('act', econ[1])                    # old reading is not today's result
        self.assertNotIn('act', econ[2])                    # still in the future
        self.assertNotIn('act', econ[3])                    # no free source
        self.assertEqual(issues, [])
        pulse.actuals(econ, now, None, issues)
        self.assertEqual(issues, ['Economy results need the FRED key'])


if __name__ == '__main__':
    unittest.main()


class EarningsNowTest(unittest.TestCase):
    def test_pick_report(self):
        rows = [('2026-12-17 16:00', 38.44, 39.93, 3.87), ('2026-09-30 16:00', 31.82, 33.42, 5.03)]
        self.assertEqual(pulse.pick_report(rows, '2026-12-17'), (38.44, 39.93, 3.87))
        self.assertEqual(pulse.pick_report([('2026-12-17 16:00', 38.44, float('nan'), float('nan'))], '2026-12-17'), (38.44, None, None))
        self.assertIsNone(pulse.pick_report(rows, '2026-12-18'))


class QuotesTest(unittest.TestCase):
    def test_extended(self):
        I = {'preMarketPrice': 101, 'preMarketChangePercent': 1.0, 'postMarketPrice': 99, 'postMarketChangePercent': -1.0}
        self.assertEqual(pulse.extended({**I, 'marketState': 'PRE'})['kind'], 'pre-market')
        self.assertEqual(pulse.extended({**I, 'marketState': 'POST'})['pct'], -1.0)
        self.assertEqual(pulse.extended({**I, 'marketState': 'CLOSED'})['kind'], 'after hours')
        self.assertIsNone(pulse.extended({**I, 'marketState': 'REGULAR'}))

    def test_pick_expiries(self):
        import datetime as dt
        exps = ['2026-12-17', '2026-12-18', '2026-12-24', '2027-02-19', '2027-03-19', '2027-06-17', '2027-12-17', '2028-12-15']
        self.assertEqual(pulse.pick_expiries(exps, dt.date(2026, 12, 17)), ('2027-03-19', '2027-12-17'))
        self.assertEqual(pulse.pick_expiries(['2026-12-18'], dt.date(2026, 12, 17)), (None, None))

class CheckerQuoteTests(unittest.TestCase):
    def test_nearest_and_reject_crossed(self):
        from types import SimpleNamespace
        import pandas as pd
        rows = pd.DataFrame({'strike':[95,100], 'bid':[2,3], 'ask':[3,4], 'impliedVolatility':[.4,.3]})
        chain = SimpleNamespace(calls=rows, puts=rows.assign(ask=[3,2]))
        result = pulse.checker_quotes(chain, 101, '2027-03-19', dt.datetime(2026,12,18,16,tzinfo=ET))
        self.assertEqual(result['call'], {'strike':100,'ask':4,'iv':30})
        self.assertNotIn('put', result)

    def test_skew_needs_two_comparable_markets(self):
        from types import SimpleNamespace
        import pandas as pd
        rows = pd.DataFrame({'strike':[95,100,105], 'bid':[3.,3.,3.], 'ask':[3.1,3.1,3.1], 'impliedVolatility':[.4,.3,.28]})
        now = dt.datetime(2026,12,18,16,tzinfo=ET)
        q = pulse.checker_quotes(SimpleNamespace(calls=rows,puts=rows),100,'2027-03-19',now)
        self.assertEqual(q['skew']['put']['iv'],40)
        self.assertEqual(q['skew']['call']['iv'],28)
        rows.loc[0,'bid']=.1
        self.assertNotIn('skew',pulse.checker_quotes(SimpleNamespace(calls=rows,puts=rows),100,'2027-03-19',now))
