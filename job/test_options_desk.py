import datetime as dt
import math
import unittest

import options_desk as od

TODAY = dt.date(2026, 12, 18)


def price(spot, k, days, iv, call):
    t = days / 365
    d1 = (math.log(spot / k) + (od.RATE + iv * iv / 2) * t) / (iv * math.sqrt(t))
    d2 = d1 - iv * math.sqrt(t)
    if call:
        return spot * od.ncdf(d1) - k * math.exp(-od.RATE * t) * od.ncdf(d2)
    return k * math.exp(-od.RATE * t) * od.ncdf(-d2) - spot * od.ncdf(-d1)


def board(spot=100, iv=0.35, oi=2000):
    out = []
    for days in (38, 75):
        exp = str(TODAY + dt.timedelta(days=days))
        side = {}
        for key, call in (('calls', True), ('puts', False)):
            side[key] = []
            for k in range(70, 131):
                p = price(spot, k, days, iv, call)
                if p < 0.05:
                    continue
                side[key].append([float(k), round(p * 0.98, 2), round(p * 1.02, 2), iv, oi, 100, str(TODAY)])
        out.append({'exp': exp, 'days': days, **side})
    return out


def stock(up=True, **kw):
    n = 300
    c = [80 + 20 * i / n if up else 120 - 20 * i / n for i in range(n)]
    c[-1] = 100.0
    d = {'d': [str(TODAY - dt.timedelta(days=n - 1 - i)) for i in range(n)], 'c': c,
         'h': [x * 1.01 for x in c], 'l': [x * 0.99 for x in c], 'v': [1e6] * n, 'vavg': [1e6] * n,
         'e8': [x + (0.5 if up else -0.5) for x in c], 'e21': c, 'e200': [90 if up else 110] * n, 'atr': 2.0,
         'weekly': {'momentum': 'up' if up else 'down', 'zones': []},
         'zones': [{'lo': 93, 'hi': 95, 'kind': 'S'}, {'lo': 106, 'hi': 108, 'kind': 'R'}],
         'pos52': 0.95 if up else 0.05, 'perf3': 12 if up else -12, 'spy3': 2,
         'market': [{'k': 'SPY', 't': 'Up'}, {'k': 'QQQ', 't': 'Up'}, {'k': 'XLK', 't': 'Up' if up else 'Down'}],
         'annualIV': {'rank': 60}, 'earn': {'next': {'d': str(TODAY + dt.timedelta(days=80))}, 'rows': []},
         'co': {}, 'divs': [], 'news': []}
    d.update(kw)
    return d


class DirectionTest(unittest.TestCase):
    def test_up_down_unknown(self):
        self.assertEqual(od.direction(stock())['bucket'], 'Up')
        self.assertEqual(od.direction(stock())['wrong'], 93)          # support zone below price proves it wrong
        self.assertEqual(od.direction(stock(up=False))['bucket'], 'Down')
        self.assertEqual(od.direction(stock(knife=True))['bucket'], "Don't know")
        mixed = stock(weekly={'momentum': 'down', 'zones': []})
        self.assertEqual(od.direction(mixed)['bucket'], 'Range')               # trends disagree, 40 calm days
        wide = dict(mixed, h=mixed['h'][:-10] + [130] * 10)
        self.assertEqual(od.direction(wide)['bucket'], "Don't know")

    def test_own_view_replaces_the_app(self):
        d = stock()
        info = od.own_view(d, od.direction(d), 'Down')
        self.assertEqual((info['bucket'], info['app'], info['wrong']), ('Down', 'Up', 108))   # resistance top
        self.assertEqual(od.build(d, board(), TODAY, view="Don't know")['verdict'], 'Skip')
        self.assertEqual(od.build(d, board(), TODAY, view='Down')['bucket'], 'Down')
        self.assertEqual(od.build(d, board(), TODAY, view='nonsense')['bucket'], 'Up')

    def test_reason_needs_three_facts_for(self):
        fs = od.facts(stock(), TODAY)
        ok, sentence, pro, con = od.reason('Up', od.direction(stock()), fs, 60)
        self.assertTrue(ok)
        self.assertGreaterEqual(len(pro), 3)
        self.assertTrue(sentence.startswith('Up: Weekly and daily trend up'))


    def test_candles_patterns_rsi_feed_the_reason(self):
        n = 300
        low = stock()['l'][:]
        low[n - 2] = 95.5                                               # yesterday's hammer dipped to support
        d = stock(l=low, rsi=[55] * n,
                  candles=[{'i': n - 2, 'k': 'Hammer', 'd': 1}],
                  patterns=[{'name': 'Double bottom', 'bias': 'bull', 'status': 'broke out', 'level': 97.0, 'note': ''},
                            {'name': 'Rising wedge', 'bias': 'bear', 'status': 'forming', 'level': 99.0, 'note': 'Break = close below 99'}])
        fs = {f['t']: f['lean'] for f in od.facts(d, TODAY)}
        self.assertEqual(fs['Hammer at support $95.00 (1 day ago)'], 1)
        self.assertEqual(fs['Double bottom broke out (level $97.00)'], 1)
        self.assertEqual(fs['Rising wedge forming: Break = close below 99'], 0)
        self.assertEqual(fs['RSI 55 (above 50)'], 1)
        hot = {f['t']: f['lean'] for f in od.facts(stock(rsi=[75] * n, candles=[{'i': n - 1, 'k': 'Shooting star', 'd': -1}]), TODAY)}
        self.assertEqual(hot['RSI 75: stretched up, wait for a pullback instead of chasing'], 0)
        self.assertEqual(hot['Shooting star (today), not at a level'], 0)

    def test_bond_fund_skips_the_stock_market_check(self):
        d = stock(market=[{'k': 'SPY', 't': 'Down'}, {'k': 'QQQ', 't': 'Down'}])
        chk = lambda x: next(c for c in od.build(x, board(), TODAY)['checks'] if c['k'] == 'Market and sector')
        self.assertFalse(chk(d)['ok'])
        self.assertTrue(chk(dict(d, t='TLT'))['ok'])


class ContractTest(unittest.TestCase):
    def test_strategy_map(self):
        names = [{'name': n} for n in ('Bull put spread', 'Bull call spread', 'Bear call spread', 'Bear put spread')]
        self.assertEqual(od.pick('Up', 60, names)[1], 'Bull put spread')
        self.assertEqual(od.pick('Up', 20, names)[1], 'Bull call spread')
        self.assertEqual(od.pick('Down', 60, names)[1], 'Bear call spread')
        self.assertEqual(od.pick('Down', 30, names)[1], 'Bear put spread')
        self.assertIsNone(od.pick('Range', 30, names)[1])

    def test_expiry_dodges_earnings(self):
        b = board()
        self.assertEqual(od.expiry(b, od.SELL, None)['days'], 38)
        report = str(TODAY + dt.timedelta(days=40))
        self.assertTrue(od.expiry(b, od.BUY, report).get('earnings'))   # no buy expiry before it: flagged
        self.assertEqual(od.expiry(b, od.SELL, str(TODAY + dt.timedelta(days=70)))['days'], 38)  # report after it

    def test_bull_put_spread_under_support_and_sized(self):
        x = od.build(stock(), board(), TODAY, account=10000, risk=0.02)
        m = x['main']
        self.assertEqual(m['name'], 'Bull put spread')
        short = next(q for q in m['legs'] if q['side'] < 0)
        self.assertLessEqual(short['strike'], 93)
        self.assertTrue(0.15 <= abs(short['delta']) <= 0.30)
        width = abs(m['legs'][0]['strike'] - m['legs'][1]['strike'])
        self.assertEqual(m['maxLoss'], round((width - m['net']) * 100))
        self.assertLessEqual(m['maxLoss'], 200)
        self.assertEqual(m['size'], 200 // m['maxLoss'])
        self.assertEqual(x['verdict'], 'Setup ready')
        self.assertEqual(m['exits']['time'], f"Close by {dt.date.fromisoformat(m['exp']) - dt.timedelta(days=21)} (21 days left)")

    def test_wait_and_skip(self):
        soon = stock(earn={'next': {'d': str(TODAY + dt.timedelta(days=10))}, 'rows': []})
        self.assertEqual(od.build(soon, board(), TODAY)['verdict'], 'Wait')       # report before every expiry
        thin = od.build(stock(), board(oi=50), TODAY)
        self.assertEqual(thin['verdict'], 'Skip')                                 # too few open contracts
        self.assertEqual(od.build(stock(knife=True), board(), TODAY)['verdict'], 'Skip')

    def test_choices_are_labelled(self):
        x = od.build(stock(annualIV={'rank': 20}), board(), TODAY)
        self.assertEqual(x['main']['name'], 'Bull call spread')
        tags = [t for c in x['choices'] for t in c.get('tags', [])]
        self.assertEqual(sorted(set(tags)), ['Best chance', 'Biggest upside', 'Smallest loss'])


if __name__ == '__main__':
    unittest.main()
