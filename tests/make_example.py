"""Makes web/example.json: the made-up market of the "What it means" pages (web/mean.js).

Every company, price and headline here is invented. The prices go through the same code as the real ones,
so each list and chart follows the real rules. The numbers never change until somebody runs this again:

    ../.venv/bin/python -W ignore tests/make_example.py
"""
import datetime
import json
import math
import random
import sys
import types
from collections import Counter
from pathlib import Path

import exchange_calendars as xc
import pandas as pd
import yfinance  # noqa: F401  (loaded before the clock is set)

APP = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(APP / 'job'))
REAL, CLOSE = datetime.datetime, '2026-12-08'                       # the last close of the example
NOW = REAL(2026, 12, 8, 21, 40, tzinfo=datetime.timezone.utc)      # 16:40 in New York, when the evening job runs


class AnyTime(type):
    def __instancecheck__(cls, x):
        return isinstance(x, REAL)


class Clock(REAL, metaclass=AnyTime):
    @classmethod
    def now(cls, tz=None):
        return NOW.astimezone(tz) if tz else NOW.replace(tzinfo=None)


datetime.datetime = Clock
import analyze  # noqa: E402
import cautions  # noqa: E402
import daily  # noqa: E402
import fetch  # noqa: E402
import planning  # noqa: E402
import put_finder  # noqa: E402
import scan  # noqa: E402
import smc  # noqa: E402
import structure  # noqa: E402
from sessions import close_window  # noqa: E402

CAL = xc.get_calendar('XNYS')
DAYS = [str(x.date()) for x in CAL.sessions_in_range('2017-01-03', CLOSE)]
AHEAD = [str(x.date()) for x in CAL.sessions_window(CLOSE, 11)][1:]
FUNDS = {'SPY': ('SPDR S&P 500 ETF Trust', 680, .00042, .0085, 80e6), 'QQQ': ('Invesco QQQ Trust', 610, .0006, .011, 50e6),
         'DIA': ('SPDR Dow Jones Industrial Average ETF Trust', 470, .00035, .008, 5e6), 'IWM': ('iShares Russell 2000 ETF', 245, .0003, .012, 35e6)}
# ticker: name, sector, kind of business, price now, company value in millions, sales growth, margin
OWN = {
    'LEMO': ('Lemon Lane Drinks', 'Consumer Defensive', 'Beverages', 64, 48000, 12, 22),
    'ROBB': ('Robin Robotics', 'Technology', 'Semiconductors', 142, 210000, 31, 34),
    'SUNL': ('Sunlight Homes', 'Consumer Cyclical', 'Residential Construction', 88, 19000, 6, 14),
    'CLDY': ('Cloudy Software', 'Technology', 'Software', 231, 92000, 19, 24),
    'OCRD': ('Ocean Road Shipping', 'Industrials', 'Marine Shipping', 37, 6100, -8, 6),
    'PLRH': ('Pillar Health', 'Healthcare', 'Drug Manufacturers', 118, 135000, 9, 27),
    'BRDG': ('Bridge Street Bank', 'Financial Services', 'Banks', 73, 88000, 7, 31),
    'GMTN': ('Gamer Town', 'Communication Services', 'Electronic Gaming', 52, 15000, 3, -4)}
SECTORS = {'Technology': 'Software', 'Healthcare': 'Medical Devices', 'Financial Services': 'Banks', 'Consumer Cyclical': 'Restaurants', 'Consumer Defensive': 'Packaged Foods',
           'Industrials': 'Machinery', 'Energy': 'Oil & Gas', 'Utilities': 'Electric Utilities', 'Real Estate': 'REIT', 'Basic Materials': 'Chemicals', 'Communication Services': 'Entertainment'}
FIRST = 'Amber Birch Cedar Daisy Echo Fern Golden Happy Island Jolly Kite Lucky Maple North Olive Pearl Quiet River Silver Tiger Umber Velvet Willow Yellow Zebra'.split()
LAST = {'Technology': 'Data', 'Healthcare': 'Medical', 'Financial Services': 'Finance', 'Consumer Cyclical': 'Shops', 'Consumer Defensive': 'Foods', 'Industrials': 'Tools',
        'Energy': 'Energy', 'Utilities': 'Power', 'Real Estate': 'Property', 'Basic Materials': 'Metals', 'Communication Services': 'Media'}
THEMES = {'AI Chips': 'Technology', 'Cybersecurity': 'Technology', 'Homebuilders': 'Consumer Cyclical', 'Gold & Silver Miners': 'Basic Materials', 'Solar': 'Energy', 'Fintech': 'Financial Services', 'Airlines': 'Industrials', 'Weight Loss Drugs': 'Healthcare'}


def walk(seed, price, drift, vol, volume, days=DAYS, market=None):
    """A random price path that ends at `price`, with calm and wild times and a few trends."""
    r, c, slope, left, x = random.Random(seed), [], 0, 0, 0.0
    for i in range(len(days)):
        if not left:
            slope, left = r.gauss(drift, vol * .17), r.randint(25, 110)
        left -= 1
        x += slope + r.gauss(0, vol) + (market[i] * .6 if market else 0)
        c.append(x)
    c = [price * math.exp(v - c[-1]) for v in c]
    rows, was = [], c[0]
    for d, x in zip(days, c):
        o = was * math.exp(r.gauss(0, vol * .35))
        hi, lo = max(o, x) * (1 + abs(r.gauss(0, vol * .4))), min(o, x) * (1 - abs(r.gauss(0, vol * .4)))
        rows.append([d, *(round(v, 2) for v in (o, hi, lo, x)), int(volume * math.exp(r.gauss(0, .25)) * (1 + 6 * abs(x / was - 1) / vol / 6))])
        was = x
    return rows


def weeks_of(rows):
    return [[b['d'], *(b[k] for k in 'ohlcv')] for b in scan.week_bars(*map(list, zip(*rows)))]


# ---------- option prices ----------
def option_price(s, k, t, iv, call, rate=.04):
    d1 = (math.log(s / k) + (rate + iv * iv / 2) * t) / (iv * math.sqrt(t))
    d2 = d1 - iv * math.sqrt(t)
    n = lambda v: (1 + math.erf(v / math.sqrt(2))) / 2
    c = s * n(d1) - k * math.exp(-rate * t) * n(d2)
    return c if call else c - s + k * math.exp(-rate * t)


class Chain:
    """Answers like yfinance, with option prices from a formula."""
    def __init__(self, ticker, spot, iv, stamp):
        self.ticker, self.spot, self.iv, self.stamp = ticker, spot, iv, stamp
        self.step = next(s for s in (1, 2.5, 5, 10) if spot / s < 75 or s == 10)
        day = datetime.date(2026, 12, 9)
        fridays = [day + datetime.timedelta(days=i) for i in range(900) if (day + datetime.timedelta(days=i)).weekday() == 4]
        self.options = tuple(str(f) for i, f in enumerate(fridays) if i < 10 or 15 <= f.day <= 21 and (f - day).days < 800)

    def option_chain(self, e):
        t, rows = (datetime.date.fromisoformat(e) - NOW.date()).days / 365, {True: [], False: []}
        low, high = (round(self.spot * x / self.step) for x in (.6, 1.4))
        for call in rows:
            for i in range(low, high + 1):
                k = i * self.step
                iv = self.iv * (1 + .25 * max(0, 1 - k / self.spot))
                p = max(option_price(self.spot, k, t, iv, call), .02)
                half = max(.01, p * .01)
                near = math.exp(-abs(k / self.spot - 1) * 9)
                rows[call].append({'contractSymbol': f'{self.ticker}{e[2:].replace("-", "")}{"C" if call else "P"}{round(k * 1000):08d}', 'strike': float(k), 'bid': round(p - half, 2), 'ask': round(p + half, 2), 'lastPrice': round(p, 2),
                                   'impliedVolatility': iv, 'openInterest': int(4000 * near) + 150, 'volume': int(900 * near) + 20, 'lastTradeDate': pd.Timestamp(f'{CLOSE} 20:55', tz='UTC'), 'contractSize': 'REGULAR', 'currency': 'USD'})
        return types.SimpleNamespace(calls=pd.DataFrame(rows[True]), puts=pd.DataFrame(rows[False]), underlying={'regularMarketTime': self.stamp, 'regularMarketPrice': self.spot})


# ---------- one company ----------
def company(name, sector, kind, cap, growth, margin):
    sales, years, quarters = cap * 1e6 / 6, ['2022-12-31', '2023-12-31', '2024-12-31', '2025-12-31'], ['2025-09-30', '2025-12-31', '2026-03-31', '2026-06-30', '2026-09-30']
    g, block = 1 + growth / 100, {}
    at = {d: sales / g ** (4 - i) for i, d in enumerate(years)} | {d: sales / 4 / g * (g ** (i / 4)) for i, d in enumerate(quarters)}
    for kind_, when in (('a', years), ('q', quarters)):
        take = lambda part: {d: round(at[d] * part, -5) for d in when}
        block[f'income_{kind_}'] = {'Total Revenue': take(1), 'Cost Of Revenue': take(.55 if margin > 0 else .8), 'Gross Profit': take(.45 if margin > 0 else .2), 'Operating Income': take(margin / 100), 'Net Income': take(margin * .78 / 100), 'Interest Expense': take(.008)}
        block[f'cash_{kind_}'] = {'Operating Cash Flow': take(margin * .95 / 100 if margin > 0 else -.02), 'Capital Expenditure': take(-.05), 'Stock Based Compensation': take(.03)}
        block[f'bal_{kind_}'] = {'Cash And Cash Equivalents': take(.6), 'Total Debt': take(.9), 'Accounts Receivable': take(.4), 'Inventory': take(.3), 'Ordinary Shares Number': {d: 1e9 * (1 - .01 * i) for i, d in enumerate(when)}}
    return block


def raw(t, rows, seed):
    fund, r, last = t in FUNDS, random.Random(seed), rows[-1][4]
    name, *rest = FUNDS[t] if fund else OWN[t]
    stamp = int(REAL(2026, 12, 8, 21, 0, 2, tzinfo=datetime.timezone.utc).timestamp())
    info = {'longName': name, 'quoteType': 'ETF' if fund else 'EQUITY', 'currency': 'USD', 'regularMarketPrice': last, 'regularMarketTime': stamp, 'postMarketPrice': round(last * 1.002, 2), 'postMarketTime': stamp + 1500}
    y = {'ticker': t, 'fetched': f'{CLOSE} 16:35', 'daily': rows[-1258:], 'older': rows[:-1258], 'info': info, 'news': [], 'updown': [], 'earn_dates': []}
    iv = .17 if fund else r.uniform(.28, .42)
    report = None
    if not fund:
        sector, kind, _, cap, growth, margin = rest
        y |= company(name, sector, kind, cap, growth, margin)
        profit = sum(y['income_q']['Net Income'][d] for d in list(y['income_q']['Net Income'])[-4:])
        shares = cap * 1e6 / last
        eps = profit / shares
        info |= {'sector': sector, 'industry': kind, 'marketCap': cap * 1e6, 'enterpriseValue': cap * 1.05e6, 'sharesOutstanding': shares, 'trailingEps': round(eps, 2), 'forwardEps': round(eps * (1 + growth / 100), 2),
                 'trailingPE': last / eps if eps > 0 else None, 'forwardPE': last / eps / (1 + growth / 100) if eps > 0 else None, 'trailingPegRatio': 1.6, 'priceToSalesTrailing12Months': cap * 1e6 / sum(list(y['income_q']['Total Revenue'].values())[-4:]), 'enterpriseToEbitda': 15.2,
                 'debtToEquity': 62.0, 'currentRatio': 1.6, 'dividendYield': .8 if margin > 20 else 0, 'targetMeanPrice': round(last * 1.11), 'targetLowPrice': round(last * .82), 'targetHighPrice': round(last * 1.34), 'numberOfAnalystOpinions': 24, 'recommendationKey': 'buy'}
        q = eps / 4
        report = {'ROBB': '2026-12-14', 'OCRD': '2026-12-16'}.get(t, '2027-02-%02d' % r.randint(2, 20))
        info |= {'earningsTimestamp' + k: int(pd.Timestamp(report + ' 16:05', tz='America/New_York').timestamp()) for k in ('Start', 'End')}
        y['earn_dates'] = [{'date': report + ' 16:05', 'EPS Estimate': round(q * 1.04, 2), 'Reported EPS': None, 'Surprise(%)': None}]
        for i, d in enumerate(('2026-10-28', '2026-07-29', '2026-04-29', '2026-01-28', '2025-10-29', '2025-07-30', '2025-04-30', '2025-01-29')):
            s = round(r.uniform(-6, 9), 1)
            y['earn_dates'].append({'date': d + ' 16:05', 'EPS Estimate': round(q * .97 ** i, 2), 'Reported EPS': round(q * .97 ** i * (1 + s / 100), 2), 'Surprise(%)': s})
        y['earn_est'] = {k: {'avg': round(q * f, 2), 'yearAgoEps': round(q * f / (1 + growth / 100), 2), 'growth': growth / 100, 'numberOfAnalysts': 20} for k, f in (('0q', 1.04), ('+1q', 1.07), ('0y', 4.1), ('+1y', 4.5))}
        y['rev_est'] = {k: {'avg': cap * 1e6 / 6 * f, 'growth': growth / 100} for k, f in (('0q', .26), ('+1q', .27), ('0y', 1.02), ('+1y', 1.1))}
        y['rec_summary'] = {'0': {'strongBuy': 6, 'buy': 11, 'hold': 6, 'sell': 1, 'strongSell': 0}}
        y['updown'] = [{'date': d, 'Firm': firm, 'ToGrade': to, 'FromGrade': was, 'Action': act, 'priceTargetAction': 'Raises' if act == 'up' else 'Maintains', 'currentPriceTarget': round(last * f), 'priorPriceTarget': round(last * .95)}
                       for d, firm, to, was, act, f in (('2026-12-04', 'Example Bank', 'Buy', 'Hold', 'up', 1.15), ('2026-11-12', 'Sample Research', 'Hold', 'Hold', 'main', 1.02))]
        y['news'] = [{'t': f'{name} opens a second office', 'src': 'Example News', 'at': '2026-12-08T18:20:00Z', 'url': 'https://example.com/news'}, {'t': f'Three questions people ask about {name}', 'src': 'Example News', 'at': '2026-12-07T14:05:00Z', 'url': 'https://example.com/news'}]
    y['options'] = fetch.options(Chain(t, last, iv, stamp), last, report if report and report <= '2026-12-18' else None)
    hours, r2 = [], random.Random(seed + 1)
    for d, o, hi, lo, c, v in rows[-25:]:
        for i, clock in enumerate(('09:30', '10:30', '11:30', '12:30', '13:30', '14:30', '15:30')):
            a, b = (o + (c - o) * k / 7 for k in (i, i + 1))
            wide = (hi - lo) * .12
            hours.append([f'{d} {clock}', round(a, 2), round(max(a, b) + r2.random() * wide, 2), round(min(a, b) - r2.random() * wide, 2), round(b, 2), v // 7])
    y['hourly'] = hours
    return y, iv


def built(t, rows, seed, spy, market):
    y, iv = raw(t, rows, seed)
    d = analyze.build(t, y, daily.bars(y), spy, None)
    d['closeWindow'] = close_window(d, y['info'])
    d['structure'] = structure.snapshot(d, y['info'])
    d['smc'] = smc.snapshot(daily.bars(y), d['structure'], None, None)
    d['putFinder'] = put_finder.snapshot(t, d, y, None, Clock.now(fetch.ET))
    d['market'] = [{'k': k, 't': v} for k, v in market.items()] + ([] if t in FUNDS else [{'k': fetch.SECTOR[d['sector']], 't': 'Down' if t in ('SUNL', 'OCRD') else 'Up'}])
    d['ivSavedAt'] = Clock.now(fetch.ET).isoformat(timespec='minutes')
    d['iv90History'] = {x: round(iv * 100 * (1 + math.sin(i) / 20), 1) for i, x in enumerate(d['d'][-9:])}
    r = random.Random(seed + 2)
    d['annualIV'] = {'asOf': CLOSE, 'rank': round(r.uniform(12, 70), 1), 'percentile': round(r.uniform(15, 75), 1), 'count': 251, 'total': 251, 'start': DAYS[-251]}
    d['h1'] = planning.completed_bars(y.get('hourly'), CLOSE)
    d['mood'], d['exDiv'], d['peers'] = {'events': [], 'vix': {'v': 17.4, 'avg': 18.1, 'chg5': -4}}, None, []
    d['wasStage'] = None
    d['earnMoves'] = daily.earn_moves(d, {}, (y.get('options') or {}).get('board'), datetime.date.fromisoformat(CLOSE))
    d['earnNow'] = daily.earn_price(d, {}, (y.get('options') or {}).get('board'), datetime.date.fromisoformat(CLOSE))
    d['planAt'] = NOW.isoformat()
    d['optSetup'], mine = planning.prepare(t, d, y, datetime.date.fromisoformat(CLOSE), {}, {})
    return d, mine


def kind_of(d):
    x = d['optSetup']
    return (d['brk'] or {}).get('stage') or ('knife' if d['knife'] else d['status']), x.get('verdict') or ('Setup ready' if x.get('main') and not x.get('early') else 'Early' if x.get('early') else 'Wait'), x.get('bucket')


# Every company gets the first price path that shows what it has to show.
WANT = {'LEMO': lambda k, d: k[0] == 'confirmed' and k[1] == 'Setup ready', 'ROBB': lambda k, d: k[0] == 'breakout', 'SUNL': lambda k, d: k[0] == 'setting_up', 'CLDY': lambda k, d: k[2] == 'Up' and k[0] not in ('confirmed', 'breakout'),
        'OCRD': lambda k, d: k[0] == 'knife', 'PLRH': lambda k, d: k[0] == 'below', 'BRDG': lambda k, d: k[0] in ('confirmed', 'failed', 'old_break'), 'GMTN': lambda k, d: d['supBreak'] and k[0] != 'knife'}


def news(at, *rows):
    return [{'t': t, 'src': 'Example News', 'url': 'https://example.com/news', 'at': f'{CLOSE if h > 12 else "2026-12-09"}T{h:02d}:{m:02d}:00-05:00'} for t, h, m in rows]


def main():
    spy_raw = walk(3, FUNDS['SPY'][1], *FUNDS['SPY'][2:])
    moves = [0] + [math.log(b[4] / a[4]) for a, b in zip(spy_raw, spy_raw[1:])]
    paths = {'SPY': spy_raw}
    for i, t in enumerate(('QQQ', 'DIA', 'IWM')):
        paths[t] = walk(20 + i, *FUNDS[t][1:], market=moves)
    x = lambda rows: dict(zip('dohlcv', map(list, zip(*rows[-1258:]))))
    spy = x(spy_raw)
    market = {k: daily.trend([r[4] for r in paths[k]]) for k in ('SPY', 'QQQ')}
    data, plans = {}, {}
    for t in FUNDS:
        data[t], plans[t] = built(t, paths[t], 7, spy, market)
    for n, (t, want) in enumerate(WANT.items()):
        for seed in range(1000 * (n + 1), 1000 * (n + 1) + 400):
            rows = walk(seed, OWN[t][3], .0004, .014 if t != 'OCRD' else .019, 9e7 / OWN[t][3] * 3)
            d, mine = built(t, rows, seed, spy, market)
            if want(kind_of(d), d):
                data[t], plans[t], paths[t] = d, mine, rows
                print(t, seed, kind_of(d))
                break
        else:
            raise SystemExit(f'No path for {t}')
    # ---------- the whole example market ----------
    real = {r['symbol'] for r in json.loads(Path(sys.argv[1]).read_text())} if len(sys.argv) > 1 else set()
    stocks, day, week, rnd = {}, {}, {}, random.Random(5)
    for t, (name, sector, kind, _, cap, *_) in OWN.items():
        stocks[t] = {'n': name, 'cap': cap, 'rep': data[t]['co']['next'], 'rs': 'a', 'sec': sector, 'ind': kind, 'ix': '5N', 'business': {'asof': CLOSE, 'checks': [True, True, rnd.random() > .3, rnd.random() > .3]}}
        day[t] = paths[t][-530:]
        week[t] = weeks_of(paths[t][-1258:])
    i = 0
    for first in FIRST:
        for sector, word in LAST.items():
            i += 1
            if (i * 7) % 3 or len(stocks) >= 200:
                continue
            t = (first[:2] + word[:2]).upper()
            if t in stocks or t in real or t in OWN:
                t = (first[:3] + word[0] + 'X').upper()
            if t in stocks or t in real:
                continue
            price, vol = round(rnd.uniform(14, 260), 2), rnd.uniform(.012, .024)
            rows = walk(50000 + i, price, .0003, vol, rnd.uniform(60e6, 900e6) / price)
            stocks[t] = {'n': f'{first} {word}', 'cap': round(math.exp(rnd.uniform(8, 12.3))), 'rep': '2027-02-10', 'rs': 'b', 'sec': sector, 'ind': SECTORS[sector], 'ix': '5' if rnd.random() < .75 else '6', 'business': {'asof': CLOSE, 'checks': [rnd.random() > .25 for _ in range(4)]}}
            day[t], week[t] = rows[-530:], weeks_of(rows[-1258:])
    for t in FUNDS:
        day[t] = paths[t][-530:]
    rows, charts = scan.scan(stocks, day, week, day['SPY'])
    # Keep a small market in which every stage has a few stocks.
    def stages(r, f):
        b = r[f].get('brk') or {}
        s, down = r[f].get('sup') or {}, r[f].get('down') or {}
        return [k for k, ok in (('near', 'near' in r[f]), ('broke', b.get('s') == 'breakout'), ('conf', b.get('s') == 'confirmed'), ('fail', 'fail' in r[f]), ('sup', s.get('watch')), ('down', down and not down.get('conf')), ('broken', down.get('conf'))) if ok]
    count, keep = Counter(), list(OWN)
    for t in OWN:
        count.update(f + s for f in 'DW' for s in stages(rows[t], f))
    for limit in (4, 7):
        for t, r in rows.items():
            have = [f + s for f in 'DW' for s in stages(r, f)]
            if t not in keep and any(count[s] < limit for s in have):
                keep.append(t)
                count.update(have)
    by = Counter(rows[t]['sec'] for t in keep)
    for t, r in rows.items():
        if t not in keep and by[r['sec']] < 6:
            keep.append(t)
            by[r['sec']] += 1
    rows, charts = {t: rows[t] for t in keep}, {t: charts[t] for t in keep}
    print(len(rows), 'stocks', dict(count), dict(by))
    last = day['SPY'][-2][0]
    for t, r in rows.items():
        new = {f: s[0] for f in 'DW' if (s := [k for k in ('conf', 'broke') if (r[f].get('brk') or {}).get({'conf': 'conf', 'broke': 'd'}[k]) == CLOSE])}
        if new:
            r['new'] = new
        r['did'] = None
    # ---------- reports ----------
    nxt, done, back = {}, {}, [str(x.date()) for x in CAL.sessions_window(CLOSE, -5)]
    for j, t in enumerate(['ROBB', 'OCRD', *[t for t in keep if t not in OWN and rows[t]['cap'] >= 1000][:14]]):
        d = AHEAD[j % 6] if t not in ('ROBB', 'OCRD') else data[t]['co']['next']
        est = round(rnd.uniform(.3, 4), 2)
        past = [round(rnd.uniform(-9, 9), 1) for _ in range(4)]
        nxt[t] = {'d': d, 's': 'ba'[j % 2], 'est': est, 'sure': True, 'u': round(sum(map(abs, past)) / 4, 1), 'last': past, 'x': round(rnd.uniform(3.5, 9), 1), 'xd': CLOSE}
        rows[t]['rep'] = d
        charts[t]['E'] = {'next': nxt[t], 'past': [{'d': q, 's': 'a', 'est': est, 'act': round(est * (1 + v / 100), 2), 'mv': v} for q, v in zip(('2026-10-28', '2026-07-29', '2026-04-29', '2026-01-28'), past)], 'u': nxt[t]['u']}
    for j, t in enumerate([t for t in keep if t not in OWN and t not in nxt][:8]):
        est = round(rnd.uniform(.3, 4), 2)
        act = round(est * (1.08 if j % 3 else .9), 2)
        d = back[-1 - j % 4]
        done[t] = {'d': d, 's': 'b', 'est': est, 'act': act, 'mv': rows[t]['day'] if d == CLOSE else round(rnd.uniform(-8, 8), 1), 'u': round(rnd.uniform(3, 7), 1)}
        rows[t]['did'] = d
        charts[t]['E'] = {'past': [done[t] | {'mv': done[t]['mv']}], 'u': done[t]['u']}
    for r in rows.values():
        if r.get('did') is None:
            r.pop('did', None)
    for t in keep:
        charts[t]['about'] = f"{stocks[t]['n']} is a made-up company for this lesson. It sells {stocks[t]['ind'].lower()}."
    ses = [r[0] for r in day['SPY']]
    bases, sc = scan.period_bases(ses), [r[4] for r in day['SPY']]
    head = {'asof': CLOSE, 'periodFrom': bases, 'weekClose': bases['wtd'], 'since': last, 'at': NOW.isoformat(), 'from': {k: str(v) for k, v in scan.starts(datetime.date.fromisoformat(CLOSE)).items()},
            'spy': {**scan.moved(ses, sc), 'period': scan.period_moves(ses, sc, bases)}, 'bias': scan.market_bias(day, rows)}
    live = {'asof': CLOSE, 'day': '2026-12-09', 'at': '2026-12-09T11:15-05:00', 'p': {}}
    for t, r in rows.items():
        m = round(rnd.gauss(.2, 1.1), 2)
        live['p'][t] = [round(r['p'] * (1 + m / 100), 2), m]
    themes = {name: [t for t in keep if rows[t]['sec'] == sector][k::2][:5] for k, (name, sector) in ((0, x) for x in THEMES.items())}
    themes = {name: ' '.join(t) for name, t in themes.items() if len(t) >= 3}
    # ---------- news, dates and the prices of today ----------
    econ = [dict(d=d, time=h, t=t, impact=i, fc=f, prev=p, why='') for d, h, t, i, f, p in (
        ('2026-12-08', '08:30', 'Trade Balance', 'Low', '-60.1B', '-59.6B'), ('2026-12-09', '08:30', 'Consumer Price Index m/m', 'High', '0.2%', '0.3%'), ('2026-12-09', '14:00', 'Federal Budget Balance', 'Low', '-210B', '-187B'),
        ('2026-12-10', '08:30', 'Initial Claims', 'Medium', '220K', '218K'), ('2026-12-10', '08:30', 'Producer Price Index m/m', 'High', '0.2%', '0.1%'), ('2026-12-11', '10:00', 'Consumer Sentiment', 'Medium', '71.0', '70.4'), ('2026-12-15', '08:30', 'Retail Sales m/m', 'High', '0.3%', '0.2%'))]
    quotes = {}
    for t, d in data.items():
        m = live['p'][t][1] if t in live['p'] else round(rnd.gauss(.2, .5), 2)
        p, iv = round(d['c'][-1] * (1 + m / 100), 2), list(d['iv90History'].values())[-1]
        quotes[t] = {'p': p, 'pct': m, 'at': '2026-12-09T11:15-05:00', 'state': 'REGULAR', 'iv90': iv, 'iv90At': '2026-12-09T11:15-05:00', 'iv90Exp': '2027-03-19', 'ivL': round(iv * .96, 1), 'ivLAt': '2026-12-09T11:15-05:00', 'ivLExp': '2027-12-17'}
    etf = {'XLK': 1.1, 'XLC': .6, 'XLY': .4, 'XLP': -.2, 'XLV': .3, 'XLF': .8, 'XLI': .5, 'XLE': -.9, 'XLU': -.4, 'XLRE': -.1, 'XLB': .2}
    pulse = {'at': '2026-12-09T11:15-05:00', 'earn': {}, 'econ': econ, 'econAt': '2026-12-09T11:15-05:00', 'blsAt': None, 'calls': [dict(n, topic='Analyst', symbols=['ROBB']) for n in news('', ('A bank now says buy for Robin Robotics', 9, 10))],
             'extra': [{'d': '2026-12-11', 't': 'Speech - Governor Example', 'time': '12:00', 'impact': 'Medium', 'source': 'Fed'}], 'ideas': {'at': '2026-12-09T11:15-05:00', 'rows': []}, 'issues': [], 'official': {}, 'econCached': False, 'calendarGaps': [],
             'items': [dict(n, topic='Market', symbols=s) for n, s in zip(news('', ('Stocks open a little higher before the price report', 9, 40), ('Lemon Lane Drinks sells more in summer towns', 8, 30), ('Ocean Road Shipping falls again', 15, 20)), ([], ['LEMO'], ['OCRD']))],
             'hourly': {k: [[f'{d}T{h}-05:00', round(data[k]['c'][-5 + n], 2)] for n, d in enumerate(ses[-5:]) for h in ('09:30', '12:30', '15:30')] for k in ('SPY', 'QQQ')}, 'quotes': quotes,
             'context': {'day': '2026-12-09', 'values': {**{k: {'v': 100 + 5 * i, 'pct': v} for i, (k, v) in enumerate(etf.items())}, '^VIX': {'v': 17.4, 'pct': -2.1}, '^TNX': {'v': 4.21, 'pct': .4}}, 'sectors': sorted(([v, n] for v, n in zip(etf.values(), ('Technology', 'Communication', 'Consumer', 'Staples', 'Health care', 'Financials', 'Industrials', 'Energy', 'Utilities', 'Real estate', 'Materials'))), reverse=True), 'complete': True},
             'desk': {'ai': news('', ('A small AI model now runs on a phone', 10, 50), ('Hospitals test AI to read X-rays', 9, 5), ('A new AI chip uses less power', 8, 0)), 'tech': news('', ('A phone maker shows a new screen', 10, 20), ('A city gets faster internet', 9, 15), ('A browser update fixes old bugs', 7, 40)),
                      'world': news('', ('Two countries sign a trade deal', 10, 35), ('Rain helps farms after a dry year', 8, 45), ('A central bank keeps its rate', 7, 10))}}
    data['SPY'] |= {'econ': econ, 'econAt': '2026-12-08T16:43-05:00', 'sessions': daily.around(CAL, CLOSE), 'sectors': {'spy': .6, 'asof': CLOSE, 'rows': [{'k': k, 'name': n, 'p5': v * 2, 'vs': round(v * 2 - .6, 2), 'p20': round(v * 3, 2)} for (k, v), n in zip(etf.items(), ('Technology', 'Communication', 'Consumer', 'Staples', 'Health care', 'Financials', 'Industrials', 'Energy', 'Utilities', 'Real estate', 'Materials'))]}, 'brief': {'at': '2026-12-08T16:43-05:00', 'since': '2026-12-08T16:00-05:00', 'mode': 'evening', 'items': [], 'issues': [], 'quotes': {}}}
    # ---------- pretend trades and stars ----------
    px = lambda t: data[t]['c'][-1]
    trade = lambda **k: dict({'exit': '', 'note': '', 'target': '', 'stop': ''}, **k)
    journal = [trade(d='2026-11-24', t='LEMO', kind='shares', qty=10, entry=round(px('LEMO') * .95, 2), stop=str(round(px('LEMO') * .91, 2)), target=str(round(px('LEMO') * 1.12, 2)), note='It closed above its line twice.'),
               trade(d='2026-12-02', t='ROBB', kind='call', qty=1, entry=7.4, stop='3.7', strike=round(px('ROBB') / 5) * 5, expiry='2027-03-19', mark=8.1, markDay=CLOSE),
               trade(d='2026-10-20', t='PLRH', kind='shares', qty=5, entry=round(px('PLRH') * .93, 2), exit=str(round(px('PLRH') * .99, 2)), exitDay='2026-11-10'),
               trade(d='2026-10-27', t='GMTN', kind='shares', qty=8, entry=round(px('GMTN') * 1.06, 2), exit=str(round(px('GMTN') * 1.01, 2)), exitDay='2026-11-05')]
    extra = [t for t in keep if t not in OWN][:4]
    out = {'now': '2026-12-09T16:30:00Z', 'data': data, 'pulse': pulse, 'journal': journal, 'plans': plans, 'private': {'stars': ['LEMO', 'ROBB', 'OCRD', *extra], 'starSets': {}}, 'themes': themes,
           'scan': {'_list': {**head, 'rows': rows}, '_earn': {'asof': CLOSE, 'ahead': AHEAD, 'back': back, 'next': nxt, 'done': done, 'asked': len(nxt)}, '_live': live, **charts}}
    text = json.dumps(out, separators=(',', ':'), default=str)
    (APP / 'web' / 'example.json').write_text(text)
    print(round(len(text) / 1e6, 2), 'MB', {t: kind_of(d) for t, d in data.items()})


if __name__ == '__main__':
    main()
