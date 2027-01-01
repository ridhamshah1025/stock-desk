"""Evening US market scan. The market screens use market_levels, separate from the personal backtests.

Cloud:  python scan.py            (needs SUPABASE_URL, SUPABASE_SECRET_KEY and the two Alpaca keys)
        python scan.py --auto     (skips a close that is already saved)
Local:  python scan.py --to DIR   (writes list.json and one chart per stock there, saves nothing online)

Saved in the table `scan`: one row "_list" with a short line per stock, one row "_earn" with the reports of these weeks
(reports.py), and one row per stock with its chart and its last reports.
"""
import base64
import bisect
import calendar
import datetime as dt
import gzip
import json
import math
import os
import re
import statistics
import sys
import threading
import time
from concurrent.futures import ThreadPoolExecutor
from multiprocessing import Pool
from pathlib import Path
from urllib.error import HTTPError, URLError
from urllib.parse import urlencode
from urllib.request import Request, urlopen

import live
import reports
from analyze import divergence, rsi14
from earnings import release_window
from events import ET
from extra import week_bars, week_done
from market_levels import market_read as read
from rules import STRONG_VOLUME, ema, slow_ema

MIN_CAP, MIN_PRICE = 300_000_000, 3     # smaller or cheaper stocks are left out: hard to trade, easy to push around
MIN_BARS, MIN_WEEKS = 120, 40           # fewer than this: too new for levels, the chart still works
DAYS, WEEKS = 250, 200                  # candles the page gets
NEW_HIGH = 60                           # the highest close in this many trading days, about 3 months
PER_CALL, CALLS_A_MINUTE = 100, 190     # Alpaca's free plan allows 200 calls a minute
JUMP = 1.6                              # a price that is 1.6 times the last close or more (or the other way): ask a second source
HOLE = 30                               # no trade for this many days: the prices before it belong to an older company
QUIET = 4                               # a big jump with less than 4 times the normal trading was not made by news
THIN = 500_000                          # fewer dollars traded a day than this: nobody could really buy it at that price
AGAIN = 7                               # days a stock must be away from its level before "close to breaking out" is news again


# ---------- which stocks ----------
# No preferred shares, units or warrants. Five letters with M to P at the end is Nasdaq's sign for a preferred share.
COMMON = re.compile(r'(?![A-Z]{4}[M-P]$)[A-Z]{1,5}(\.[A-C])?')


INDEXES = {'5': 'List_of_S%26P_500_companies', '4': 'List_of_S%26P_400_companies', '6': 'List_of_S%26P_600_companies', 'N': 'List_of_NASDAQ-100_companies'}


def index_page(page):
    """The tickers in one of Wikipedia's lists of index members."""
    import io
    import pandas as pd
    with urlopen(Request('https://en.wikipedia.org/wiki/' + page, headers={'User-Agent': 'stock-list-reader/1.0'}), timeout=30) as f:
        raw = f.read()
    columns = [table[c] for table in pd.read_html(io.BytesIO(raw)) for c in table.columns if str(c) in ('Symbol', 'Ticker', 'Ticker symbol')]
    got = {str(t).strip().replace('-', '.') for t in max(columns, key=len, default=[])}
    if len(got) < 95:
        raise ValueError(f'{page}: only {len(got)} names')
    return got


def index_marks(rows, today, refresh=False):
    """{ticker: its indexes}, like "5N" for the S&P 500 and the Nasdaq 100. Asked once a week. Without an answer the last one stays."""
    old = {t: r['ix'] for t, r in rows.items() if r.get('ix')}
    if old and not refresh and not week_done(str(today)):
        return old
    out = {}
    with ThreadPoolExecutor(4) as ex:
        pending = {k: ex.submit(index_page, page) for k, page in INDEXES.items()}
        for k, job in pending.items():
            try:
                names = job.result()
            except Exception as e:
                print('Index list unavailable', k, type(e).__name__, flush=True)
                names = {t for t, codes in old.items() if k in codes}
            for t in names:
                out[t] = out.get(t, '') + k
    return out


# Each pair of screens distinguishes a failed check from a missing financial statement.
COMPANY_FIELDS = ('totalrevenues1yrgrowth', 'netincomeis', 'cashfromoperations', 'leveredfreecashflow')


def company_checks(stocks, old, today, query):
    """Market-wide business checks. Refresh weekly, keep the last dated set on a provider error."""
    previous = {t: r['business'] for t, r in old.items() if r.get('business')}
    for t in stocks.keys() & previous.keys():
        stocks[t]['business'] = previous[t]
    if sum(x.get('asof', '') > str(today - dt.timedelta(days=7)) for x in previous.values()) >= .95 * len(stocks):
        return
    try:
        pairs = []
        for field in COMPANY_FIELDS:
            pos, neg = (query(op, field + '.lasttwelvemonths') for op in ('gt', 'lte'))
            if not pos or not neg:
                raise ValueError('Empty screen')
            pairs.append((pos, neg))
        for t, info in stocks.items():
            checks = [None if (t in pos) == (t in neg) else t in pos for pos, neg in pairs]
            if any(x is not None for x in checks):
                info['business'] = {'asof': str(today), 'checks': checks}
    except Exception as e:
        print('Company checks unavailable', type(e).__name__, flush=True)


def listed_company(t, info, marks):
    # Yahoo can keep a stale shell classification after an operating company changes hands.
    return info['ind'] != 'Shell Companies' or '5' in marks.get(t, '')


def stock_list(old=None, previous=None, today=None, marks=None):
    """{ticker: name, size, sector, group, next report} from Yahoo's stock finder. The groups (145 questions) are asked once
    a week; on other days only the numbers are new and the group comes from the last list."""
    import yfinance as yf
    from yfinance import EquityQuery as Q
    base = [Q('eq', ['region', 'us']), Q('is-in', ['exchange', 'NMS', 'NYQ', 'NGM', 'NCM', 'ASE', 'BTS']),
            Q('gte', ['intradaymarketcap', MIN_CAP]), Q('gte', ['intradayprice', MIN_PRICE])]

    def page(at, *more):
        for retry in range(4):
            try:
                return yf.screen(Q('and', base + list(more)), offset=at, size=250, sortField='intradaymarketcap', sortAsc=False)
            except Exception:
                if retry == 3:
                    raise
                time.sleep(5 * (retry + 1))

    def ask(*more):
        first = page(0, *more)
        with ThreadPoolExecutor(3) as ex:
            rest = list(ex.map(lambda at: page(at, *more), range(250, first['total'], 250)))
        return [q for r in (first, *rest) for q in r['quotes']]

    stocks = {}
    for q in ask():
        t = q['symbol']
        if q.get('quoteType') != 'EQUITY' or not COMMON.fullmatch(t.replace('-', '.')):
            continue
        at = q.get('earningsTimestampStart') or q.get('earningsTimestamp')
        stocks[t.replace('-', '.')] = {'n': q.get('longName') or q.get('shortName') or t, 'cap': round(q['marketCap'] / 1e6) if q.get('marketCap') else None,
                                       **report_day(at, q.get('isEarningsDateEstimate'))}
    old = old or {}
    known = sum(t in old for t in stocks)
    if known < .97 * len(stocks) or (today or dt.date.today()).weekday() == 4 or any(t not in old and '5' in (marks or {}).get(t, '') for t in stocks):
        old, pairs = {}, [(s, g) for s, gs in Q('eq', ['region', 'us']).valid_values['industry'].items() for g in sorted(gs)]
        with ThreadPoolExecutor(3) as ex:
            for (s, g), rows in zip(pairs, ex.map(lambda p: ask(Q('eq', ['industry', p[1]])), pairs)):
                old.update({q['symbol'].replace('-', '.'): (s, g) for q in rows})
    for t, x in stocks.items():
        x['sec'], x['ind'] = old.get(t) or (None, None)
    if today:
        def symbols(op, field):
            return {q['symbol'].replace('-', '.') for q in ask(Q(op, [field, 0]))}
        company_checks(stocks, previous or {}, today, symbols)
    return {t: x for t, x in stocks.items() if listed_company(t, x, marks or {})}


def report_day(at, guess):
    """The next report: its day, before or after the trading day, and if the company confirmed it."""
    if not at:
        return {'rep': None}
    exact = at % 86400 != 0                             # midnight in London: only the day is known
    local = dt.datetime.fromtimestamp(at, ET if exact else dt.timezone.utc)
    s = reports.SHORT.get(release_window(local.strftime('%Y-%m-%d %H:%M'))) if exact else None
    return {'rep': str(local.date()), **({'rs': s} if s else {}), **({'sure': True} if guess is False else {})}


def steady(stocks, rows, today):
    """Yahoo leaves some stocks or their size out on some days. The last saved list fills the hole, for two weeks at most.
    A line without a size and with the name of another stock is a bond or a preferred share of that company, so it goes."""
    for t, r in rows.items():
        if t in stocks:
            stocks[t]['cap'] = stocks[t]['cap'] or r.get('cap')
        elif r.get('miss', str(today)) >= str(today - dt.timedelta(days=14)) and r['p'] >= MIN_PRICE and COMMON.fullmatch(t):
            stocks[t] = {**{k: r.get(k) for k in ('n', 'cap', 'rep', 'sec', 'ind', 'business')}, 'miss': r.get('miss', str(today))}
    names = {x['n'] for x in stocks.values() if x['cap']}
    return {t: x for t, x in stocks.items() if x['cap'] or x['n'] not in names}


def theme_names():
    """The web and the job share a single JSON object wrapped in one JS assignment."""
    source = Path(__file__).resolve().parents[1] / 'web' / 'themes.js'
    data = json.loads(source.read_text(encoding='utf-8').strip().removeprefix('const MARKET_THEMES = ').removesuffix(';'))
    return {t for members in data.values() for t in members.split() if COMMON.fullmatch(t)}


def theme_info(t, quote, want):
    """Additional basket members only. They never enter the general rankings or alerts."""
    if quote.get('quoteType') != 'EQUITY' or quote.get('industry') == 'Shell Companies':
        return None
    cap = quote.get('marketCap')
    result = dict(themeOnly=True, n=quote.get('longName') or quote.get('shortName') or t,
                  cap=round(cap / 1e6) if cap else None, sec=quote.get('sector'), ind=quote.get('industry'), rep=None)
    fields = ('revenueGrowth', 'netIncomeToCommon', 'operatingCashflow', 'freeCashflow')
    checks = [quote[k] > 0 if quote.get(k) is not None else None for k in fields]
    if any(x is not None for x in checks):
        result['business'] = {'asof': want, 'checks': checks}
    return result


def theme_stocks(extra, day, want, previous):
    """Skip unavailable quotes without dropping a market scan or substituting stale prices."""
    import yfinance as yf
    def lookup(t):
        try:
            return theme_info(t, yf.Ticker(t.replace('.', '-')).info, want)
        except Exception:
            old = previous.get(t, {})
            if old.get('themeOnly'):
                return {k: old[k] for k in ('n', 'cap', 'sec', 'ind', 'rep', 'business', 'themeOnly') if k in old}
            return None

    names = sorted(t for t in extra if day.get(t) and day[t][-1][0] == want)
    with ThreadPoolExecutor(3) as pool:
        return {t: x for t, x in zip(names, pool.map(lookup, names)) if x}


# ---------- prices ----------
class Pace:
    """At most CALLS_A_MINUTE calls, shared by all threads."""
    def __init__(self):
        self.lock, self.next = threading.Lock(), 0.0

    def wait(self):
        with self.lock:
            at = max(time.monotonic(), self.next)
            self.next = at + 60 / CALLS_A_MINUTE
        time.sleep(max(0, at - time.monotonic()))


def prices(symbols, frame, start, end, pace):
    """{ticker: [[day, open, high, low, close, volume], ...]} for many stocks, corrected for splits and for companies that
    gave a part of themselves away as new shares (a spin-off)."""
    head = {'APCA-API-KEY-ID': os.environ['APCA_API_KEY_ID'], 'APCA-API-SECRET-KEY': os.environ['APCA_API_SECRET_KEY'],
            'Accept-Encoding': 'gzip'}

    def load(chunk):
        out, q = {}, {'symbols': ','.join(chunk), 'timeframe': frame, 'start': start, 'end': end, 'limit': 10000,
                      'adjustment': 'split,spin-off', 'feed': 'sip'}
        while True:
            for retry in range(5):
                pace.wait()
                try:
                    with urlopen(Request('https://data.alpaca.markets/v2/stocks/bars?' + urlencode(q), headers=head), timeout=60) as f:
                        raw = f.read()
                        data = json.loads(gzip.decompress(raw) if f.headers.get('Content-Encoding') == 'gzip' else raw)
                    break
                except (HTTPError, URLError, TimeoutError) as e:
                    if isinstance(e, HTTPError) and e.code != 429 and e.code < 500 or retry == 4:
                        raise
                    time.sleep(10)
            for t, bs in (data.get('bars') or {}).items():
                out.setdefault(t, []).extend([b['t'][:10], b['o'], b['h'], b['l'], b['c'], b['v']] for b in bs)
            if not data.get('next_page_token'):
                return out
            q['page_token'] = data['next_page_token']

    chunks = [symbols[i:i + PER_CALL] for i in range(0, len(symbols), PER_CALL)]
    out = {}
    with ThreadPoolExecutor(6) as ex:
        for part in ex.map(load, chunks):
            out.update(part)
    return out


def jumps(rows):
    """{day: how many times the last close} for each day with a very big move, over night or in the whole day."""
    big = lambda x: not 1 / JUMP < x < JUMP
    return {b[0]: b[4] / a[4] for a, b in zip(rows, rows[1:]) if big(b[1] / a[4]) or big(b[4] / a[4])}


def wild(rows, on):
    """How much the price jumped on these days, all together."""
    return sum(abs(math.log(b[4] / a[4])) for a, b in zip(rows, rows[1:]) if b[0] in on)


def newest(rows):
    """Only the prices after the last long hole. A ticker can get a new owner, and the old prices are not its own."""
    at = [i for i in range(1, len(rows)) if (dt.date.fromisoformat(rows[i][0]) - dt.date.fromisoformat(rows[i - 1][0])).days > HOLE]
    return rows[at[-1]:] if at else rows


def same_shares(rows):
    """Only the prices after the last quiet jump. News makes people trade 4 times as much or more, often 20 times. A price that
    jumps on an almost normal day means new shares in place of the old ones, and the old prices say nothing about them."""
    at = [i for i in range(1, len(rows)) if not 1 / JUMP < rows[i][1] / rows[i - 1][4] < JUMP
          and rows[i][5] < QUIET * statistics.median(r[5] for r in rows[max(0, i - 20):i])]
    return rows[at[-1]:] if at else rows


def clean(day, week):
    """Days and weeks of each stock, from its own shares only."""
    week = {t: newest(rows) for t, rows in week.items()}
    for t, rows in day.items():
        day[t] = same_shares(newest(rows))
        if len(day[t]) < len(rows):
            week[t] = [r for r in week.get(t, []) if r[0] >= day[t][0][0]]
    return day, week


def last_week(day, week):
    """The newest week, made from its days. Alpaca's own one already holds today when the scan runs while the market is open."""
    for t, rows in week.items():
        ds = [r for r in day.get(t, []) if rows and r[0] >= rows[-1][0]]
        rows[-1:] = [[rows[-1][0], ds[0][1], max(r[2] for r in ds), min(r[3] for r in ds), ds[-1][4], sum(r[5] for r in ds)]] if ds else []


def fill(day, week, want):
    """Yahoo is the second source, for two things. Alpaca starts again at zero when a stock moves to another exchange, so ask
    about every stock that looks younger than a year. And shares can be exchanged, 2 old ones for 1 new one: Alpaca then shows
    a jump that nobody earned, so ask about every big jump too. Yahoo wins when it goes further back or jumps less."""
    import yfinance as yf
    big = {t: jumps(rows) for t, rows in day.items()}
    names = [t for t, rows in day.items() if len(rows) < DAYS or big[t]]
    if not names:
        return 0
    got, n = yf.download([t.replace('.', '-') for t in names], period='5y', interval='1d', auto_adjust=False, progress=False, threads=4, group_by='ticker'), 0
    for t in names:
        try:
            x = got[t.replace('.', '-')].dropna(subset=['Open', 'High', 'Low', 'Close'])
        except KeyError:
            continue
        rows = [[str(i)[:10], *(round(float(r[k]), 4) for k in ('Open', 'High', 'Low', 'Close')), int(r['Volume'] or 0)] for i, r in x.iterrows()]
        rows = [r for r in rows if r[0] <= want and min(r[1:5]) > 0]
        if not rows or rows[-1][0] != day[t][-1][0]:
            continue
        both = {r[0] for r in rows[1:]} & {r[0] for r in day[t][1:]} & {*big[t], *jumps(rows)}
        less = wild(day[t], both) - wild(rows, both)            # over 0: Yahoo jumps less
        if less > .15 or len(rows) > len(day[t]) + 20 and less > -.15:
            week[t] = [[b['d'], *(b[k] for k in 'ohlcv')] for b in week_bars(*map(list, zip(*rows)))]
            day[t] = rows[-530:]
            n += 1
    return n


# ---------- one stock ----------
def period_bases(sessions):
    """The close before each calendar boundary, including holidays. Use the same dates for every ticker."""
    today = dt.date.fromisoformat(sessions[-1])
    boundaries = {'day': today, 'wtd': today - dt.timedelta(days=today.weekday()),
                  'mtd': today.replace(day=1), 'ytd': today.replace(month=1, day=1)}
    bases = {}
    for key, start in boundaries.items():
        i = bisect.bisect_left(sessions, str(start))
        bases[key] = sessions[i - 1] if i else None
    return bases


def period_moves(d, c, bases):
    """Skip missing closes (IPOs, trading halts). Rank before rounding for display."""
    moves = {}
    for key, base in bases.items():
        i = bisect.bisect_left(d, base) if base else -1
        moves[key] = round((c[-1] / c[i] - 1) * 100, 5) if 0 <= i < len(d) and d[i] == base and c[i] > 0 else None
    return moves


def starts(today):
    """Where 1 week, 1 month and 1 year begin: the same day a week, a month and a year ago (or the last day of that month)."""
    y, m = divmod(today.year * 12 + today.month - 2, 12)
    back = lambda y, m: dt.date(y, m, min(today.day, calendar.monthrange(y, m)[1]))
    return {'wk': today - dt.timedelta(days=7), 'mo': back(y, m + 1), 'yr': back(today.year - 1, today.month)}


def moved(d, c, v=None):
    """{'wk', 'mo', 'yr'}: change in % since the last close on that day or before it. None when the stock is younger than that.
    With `v` (shares traded): the year is also None when almost nobody traded the stock back then."""
    out = {}
    for k, day in starts(dt.date.fromisoformat(d[-1])).items():
        i = bisect.bisect_right(d, str(day)) - 1
        out[k] = round((c[-1] / c[i] - 1) * 100, 1) if i >= 0 else None
        if k == 'yr' and v and i >= 0 and statistics.median(a * b for a, b in zip(c[max(0, i - 9):i + 11], v[max(0, i - 9):i + 11])) < THIN:
            out[k] = None
    return out


def pack(rows):
    """Candles for the page: short, and squeezed to about a third."""
    n = lambda x: None if x is None else round(x, 2 if abs(x) >= 1 else 4)
    text = json.dumps([[int(r[0].replace('-', '')), *(n(x) for x in r[1:5]), round(r[5] / 1000), n(r[6])] for r in rows], separators=(',', ':'))
    return base64.b64encode(gzip.compress(text.encode(), 9, mtime=0)).decode()


def mark_long(x, line):
    """The support is at the 200-period average too, so two things hold the price there."""
    if x.get('sup') and line and line[-1] and abs(x['sup']['lv'] / line[-1] - 1) <= .02:
        x['sup']['long'] = True


def one(job):
    """(ticker, short line for the list, chart). `day` and `week` are rows of [date, o, h, l, c, v]."""
    t, info, day, week, spy3, *calendar_dates = job
    if len(day) < 30:
        return t, None, None
    d, o, h, l, c, v = map(list, zip(*day))
    e8, e21, e200 = ema(c, 8), ema(c, 21), slow_ema(c, 200)
    last = d[-1]
    row = {**info, 'p': round(c[-1], 2), 'day': round((c[-1] / c[-2] - 1) * 100, 1), **moved(d, c, v),
           'dv': round(statistics.median(a * b for a, b in zip(c[-20:], v[-20:])) / 1e6, 1),
           'up': bool(e8[-1] and e21[-1] and e8[-1] > e21[-1]), 'big': round((c[-1] / e200[-1] - 1) * 100, 1) if e200[-1] else None,
           'rsi': round(rsi14(c)[-1] or 0), 'top': next((i for i in range(1, min(len(c), 251)) if c[-1 - i] > c[-1]), min(len(c), 251)) - 1, 'm3': round((c[-1] / c[-64] - 1) * 100, 1) if len(c) > 64 else None, 'D': {}, 'W': {}}
    row['period'] = period_moves(d, c, calendar_dates[0] if calendar_dates else period_bases(d))
    if len(day) >= MIN_BARS:
        row['D'] = read(d, h, l, c, v, len(c), opens=o)
        mark_long(row['D'], e200)
        div = divergence(h, l, c, rsi14(c))
        row['div'] = div[-1]['kind'] if div and div[-1]['b'] >= len(c) - 20 else None
    # A missing current-week candle should not make us discard the previous completed week.
    monday = dt.date.fromisoformat(last)
    monday -= dt.timedelta(days=monday.weekday())
    cutoff = last if week_done(last) else str(monday - dt.timedelta(days=1))
    W = [r for r in week if r[0] <= cutoff]
    wd, wh, wl, wc, wv = ([r[k] for r in W] for k in (0, 2, 3, 4, 5)) if W else ([],) * 5
    if len(W) >= MIN_WEEKS:
        row['W'] = read(wd, wh, wl, wc, wv, len(W), weekly=True, opens=[b[1] for b in W], daily_dates=d)
        mark_long(row['W'], slow_ema(wc, 200))
        row['wp'] = round(wc[-1], 2)
        w8, w21 = ema(wc, 8), ema(wc, 21)
        row['wup'] = bool(w8[-1] and w21[-1] and w8[-1] > w21[-1])
    line = slow_ema(wc, 200)
    if line and line[-1]:
        row['wbig'] = round((wc[-1] / line[-1] - 1) * 100, 1)
    chart = {'D': pack([r + [e] for r, e in zip(day, e200)][-DAYS:]), 'W': pack([r + [e] for r, e in zip(W, line)][-WEEKS:])}
    row['ok'] = signs(row, spy3)
    return t, row, chart


def signs(r, spy3):
    """Good signs, in a fixed order. They only sort the list: we have not tested them as a buy signal."""
    b, n = r['D'].get('brk'), r['D'].get('near')
    return [k for k, ok in (
        ('trend', r['up'] and (r['big'] or -1) > 0),
        ('week', r.get('wup')),
        ('spy', r['m3'] is not None and spy3 is not None and r['m3'] > spy3),
        ('vol', b and (b['vol'] or 0) >= STRONG_VOLUME),
        ('top', r['top'] >= NEW_HIGH),
        ('touch', n and n['n'] >= 3)) if ok]


# ---------- the whole market ----------
BIAS = [('SPY', 'The S&P 500'), ('QQQ', 'The Nasdaq 100'), ('IWM', 'Small companies')]
MANY, FEW = 55, 45                      # % of all stocks: more than this points up, less than this points down


def market_bias(day, rows):
    """Which way the market leans: five simple checks, each points up, down or to neither side. Two more on one side decide.
    It says where the market is now. We have not tested it as a forecast."""
    checks = []
    for t, name in BIAS:
        c = [r[4] for r in day.get(t) or []]
        if len(c) >= 200:
            over = [c[-1] > sum(c[-n:]) / n for n in (50, 200)]
            checks.append([1 if all(over) else 0 if any(over) else -1,
                           f"{name} {'are' if t == 'IWM' else 'is'} {'over' if all(over) else 'between' if any(over) else 'under'} the 50-day and 200-day lines"])
    own = [r for r in rows.values() if not r.get('themeOnly')]
    for has, good, say in ((lambda r: r.get('big') is not None, lambda r: r['big'] > 0, 'of all stocks are over their 200-day line'),
                           (lambda r: True, lambda r: r['up'], 'of all stocks are rising in the short term')):
        some = [r for r in own if has(r)]
        if some:
            share = round(100 * sum(good(r) for r in some) / len(some))
            checks.append([1 if share >= MANY else -1 if share <= FEW else 0, f'{share}% {say}'])
    up, down = (sum(v == k for v, _ in checks) for k in (1, -1))
    moves = [(r.get('period') or {}).get('day') for r in own]
    return {'word': 'up' if up - down >= 2 else 'down' if down - up >= 2 else 'mixed', 'up': up, 'down': down, 'checks': checks,
            'rose': sum(x is not None and x > 0 for x in moves), 'fell': sum(x is not None and x < 0 for x in moves)}


# ---------- what is new ----------
def stage(x):
    """Where a stock stands, on days or on weeks. Same order as bestNow() in web/best.js."""
    b = (x.get('brk') or {}).get('s')
    return ('conf' if b == 'confirmed' else 'broke' if b else 'down' if 'down' in x else 'near' if 'near' in x else 'fail' if 'fail' in x
            else 'sup' if 'sup' in x and x['sup'].get('watch', x['sup']['atrs'] <= 1) else None)


def since(x, s):
    """The day (or the first day of the week) on which this stage began."""
    return {'conf': lambda: x['brk']['conf'], 'broke': lambda: x['brk']['d'], 'down': lambda: x['down']['d'], 'fail': lambda: x['fail']['end']}[s]()


def mark_new(rows, old, want):
    """Adds `new` to every stock whose stage began after the close saved before, like {'D': 'broke'}. Returns that close.
    A breakout has a date. "Close to breaking out" has none, and a price can go in and out of it every day: it is news only
    after a week away from the level."""
    from sessions import xc
    again, before = old.get('asof') == want, old.get('rows') or {}
    last = old.get('since') if again else old.get('asof')
    if not last:
        return None
    cal, ends = xc.get_calendar('XNYS'), {}

    def week_end(d):
        if d not in ends:
            ends[d] = str(cal.date_to_session(str(dt.date.fromisoformat(d) + dt.timedelta(days=6 - dt.date.fromisoformat(d).weekday())), direction='previous').date())
        return ends[d]

    for t, r in rows.items():
        o, new, seen = before.get(t) or {}, {}, {}
        for f in 'DW':
            s, was = stage(r[f]), old['asof'] if stage(o.get(f) or {}) == 'near' else (o.get('seen') or {}).get(f)
            if s == 'near':
                fresh = (o.get('new') or {}).get(f) == 'near' if again else not was or (dt.date.fromisoformat(want) - dt.date.fromisoformat(was)).days > AGAIN
            else:
                fresh = s not in (None, 'sup') and (since(r[f], s) if f == 'D' else week_end(since(r[f], s))) > last
            if fresh:
                new[f] = s
            if s != 'near' and was and (dt.date.fromisoformat(want) - dt.date.fromisoformat(was)).days <= AGAIN:
                seen[f] = was
            # A company may have a resistance setup and a support setup at once.
            # Keep both visible, while retaining the single priority alert in 'new'.
            x, prior = r[f], o.get(f) or {}
            down, support = x.get('down'), x.get('sup') or {}
            if down and down.get('conf'):
                stamp, label = down['conf'], 'broken'
            elif down:
                stamp, label = down['d'], 'down'
            else:
                stamp, label = None, 'sup'
            if stamp:
                fresh_support = (stamp if f == 'D' else week_end(stamp)) > last
            else:
                fresh_support = support.get('watch') and (prior.get('freshSupport') == 'sup' if again else
                                not (prior.get('sup') or {}).get('watch') or bool(prior.get('down')))
            if fresh_support:
                x['freshSupport'] = label
        r.update({k: v for k, v in (('new', new), ('seen', seen)) if v})
    return last


def scan(stocks, day, week, spy):
    c = [r[4] for r in spy]
    spy3 = round((c[-1] / c[-64] - 1) * 100, 1)
    bases = period_bases([r[0] for r in spy])
    jobs = [(t, x, day[t], week.get(t, []), spy3, bases) for t, x in stocks.items() if t in day and day[t][-1][0] == spy[-1][0]]
    with Pool() as pool:
        done = pool.map(one, jobs, chunksize=25)
    return {t: r for t, r, _ in done if r}, {t: ch for t, r, ch in done if r}


# ---------- run ----------
def save_batch(db, batch):
    """Retry only idempotent ticker writes. All attempts use the same scan timestamp."""
    for attempt in range(4):
        try:
            # Updating an existing large list avoids the insert and conflict check
            # on a retry. Ask for the key only, so a missing row is detectable.
            if attempt and len(batch) == 1 and batch[0]['ticker'] == '_list':
                row = batch[0]
                saved = db('scan?ticker=eq._list&select=ticker',
                           {'data': row['data'], 'updated_at': row['updated_at']},
                           'return=representation', method='PATCH')
                if saved:
                    return
            db('scan?on_conflict=ticker', batch, 'resolution=merge-duplicates,return=minimal')
            return
        except (URLError, TimeoutError, ConnectionError) as exc:
            if attempt == 3 or (isinstance(exc, HTTPError) and exc.code < 500 and exc.code not in (408, 429)):
                raise
            delay = 5 * 2 ** attempt
            print('Scan save interrupted.', type(exc).__name__, 'Retry in', delay, 'seconds.', flush=True)
            time.sleep(delay)


ABOUT, ABOUT_A_DAY = 330, 400            # letters of one text, and new texts asked in one evening


def short_text(text):
    """The first sentences that fit. A dot after Inc or Co ends no sentence."""
    out = ''
    for part in re.split(r'(?<=[a-z0-9)]\.)(?<!Inc\.)(?<!Co\.)(?<!Corp\.)(?<!Ltd\.)(?<!No\.)\s+(?=[A-Z])', ' '.join((text or '').split())):
        if out and len(out) + len(part) >= ABOUT:
            break
        out = f'{out} {part}'.strip()
    return out if len(out) <= 1.5 * ABOUT else out[:ABOUT].rsplit(' ', 1)[0] + '…'


def learn_about(rows, known, ask=None):
    """What each company does, in its own words on Yahoo. Some new texts every evening, the biggest companies first.
    Ten misses in a row: Yahoo has had enough, so the rest waits for the next evening."""
    import yfinance as yf
    ask = ask or (lambda t: yf.Ticker(t.replace('.', '-')).info.get('longBusinessSummary'))
    out, misses = {t: x for t, x in known.items() if t in rows}, 0
    for t in sorted((t for t in rows if t not in out), key=lambda t: -(rows[t].get('cap') or 0))[:ABOUT_A_DAY]:
        try:
            text = short_text(ask(t))
        except Exception:
            text = ''
        if text:
            out[t], misses = text, 0
        else:
            misses += 1
            if misses == 10:
                break
    return out


def save(rows, charts, head, earn=None):
    from daily import db
    now = dt.datetime.now(dt.timezone.utc).isoformat()
    names = list(charts)
    for i in range(0, len(names), 200):
        save_batch(db, [{'ticker': t, 'data': charts[t], 'updated_at': now} for t in names[i:i + 200]])
    if earn:
        save_batch(db, [{'ticker': '_earn', 'data': earn, 'updated_at': now}])
    save_batch(db, [{'ticker': '_list', 'data': {**head, 'rows': rows}, 'updated_at': now}])
    save_batch(db, [{'ticker': live.ROW, 'data': live.closes(rows, head['asof']), 'updated_at': now}])
    db(f"scan?ticker=not.in.(_list,_earn,_about,{live.ROW})&updated_at=lt.{(dt.datetime.now(dt.timezone.utc) - dt.timedelta(days=10)).strftime('%Y-%m-%dT%H:%M:%SZ')}", method='DELETE')


def main():
    from sessions import completed_session, xc
    import events
    t0 = time.time()
    say = lambda *a: print(f'{time.time() - t0:5.0f} s ', *a, flush=True)
    folder = sys.argv[sys.argv.index('--to') + 1] if '--to' in sys.argv else None
    want, old, old_earn, about = str(completed_session(dt.datetime.now(events.ET))), {}, {}, {}
    if not folder:
        from daily import db
        got = db('scan?select=data&ticker=eq._list') or []
        old = got[0]['data'] if got else {}
        if '--auto' in sys.argv and old.get('asof') == want:
            return say(f'The close of {want} is already saved.')
        got = db('scan?select=data&ticker=eq._earn') or []
        old_earn = got[0]['data'] if got else {}
        got = db('scan?select=data&ticker=eq._about') or []
        about = got[0]['data'] if got else {}
    last = {t: r for t, r in (old.get('rows') or {}).items() if not r.get('themeOnly')}
    today = dt.date.fromisoformat(want)
    marks = index_marks(last, today, refresh=not old.get('periodFrom'))
    stocks = stock_list({t: (r['sec'], r['ind']) for t, r in last.items() if r.get('sec')}, last, today, marks)
    say(len(stocks), 'stocks from Yahoo,', sum(not x['cap'] for x in stocks.values()), 'without a size')
    stocks = steady(stocks, last, today)
    for t, x in stocks.items():
        if marks.get(t):
            x['ix'] = marks[t]
    say(len(stocks), 'stocks to scan,', sum('miss' in x for x in stocks.values()), 'kept from the last list')
    # Free prices may not be younger than 15 minutes.
    end = (dt.datetime.now(dt.timezone.utc) - dt.timedelta(minutes=16)).strftime('%Y-%m-%dT%H:%M:%SZ')
    ago = lambda years: str(dt.date.today() - dt.timedelta(days=round(365.25 * years)))
    extra = theme_names() - stocks.keys()
    pace, names = Pace(), sorted({*stocks, *extra, *(t for t, _ in BIAS)})
    with ThreadPoolExecutor(2) as ex:
        day, week = ex.map(lambda x: prices(names, *x, end, pace), [('1Day', ago(2.1)), ('1Week', ago(5))])
    day = {t: [r for r in rows if r[0] <= want] for t, rows in day.items()}
    last_week(day, week)
    day, week = clean({t: rows for t, rows in day.items() if rows}, week)
    say('older or better prices from Yahoo for', fill(day, week, want), 'stocks')
    day, week = clean(day, week)
    say('prices loaded', sum(map(len, day.values())), 'days', sum(map(len, week.values())), 'weeks')
    spy = day['SPY']
    if spy[-1][0] != want:
        raise SystemExit(f'The close of {want} is not ready. The last one is {spy[-1][0]}.')
    rows, charts = scan(stocks, day, week, spy)
    say(len(rows), 'stocks scanned')
    if len(rows) < .8 * len(stocks):
        raise SystemExit(f'Only {len(rows)} of {len(stocks)} stocks have prices for {want}. Nothing saved.')
    # Do not announce changes caused solely by switching the scanner definition.
    before = mark_new(rows, old, want) if old.get('periodFrom') else None
    say(sum('new' in r for r in rows.values()), 'stocks with something new since', before)
    earn = None
    try:
        ahead = [str(x.date()) for x in xc.get_calendar('XNYS').sessions_window(want, reports.AHEAD + 1)][1:]
        earn, each = reports.build(rows, day, [r[0] for r in spy], want, ahead, pace, old_earn)
        for t, e in each.items():
            charts[t]['E'] = e
        for t, e in earn['done'].items():
            if t in rows:
                rows[t]['did'] = e['d']
        say(len(earn['next']), 'reports in the next 10 days,', len(earn['done']), 'in the last 5. Option prices for', sum(e.get('xd') == want for e in earn['next'].values()), 'of', earn['asked'])
    except Exception as e:                              # the list is worth more than the reports: it is saved anyway
        say('Reports unavailable', type(e).__name__, e)
    # Add these after the scan, change detection and earnings so the existing universe is unchanged.
    added = theme_stocks(extra, day, want, old.get('rows') or {})
    if added:
        more, plots = scan(added, day, week, spy)
        rows.update(more)
        charts.update(plots)
        say(len(more), 'additional stocks in themes')
    for t, text in about.items():
        if t in charts:
            charts[t]['about'] = text
    sessions = [r[0] for r in spy]
    bases = period_bases(sessions)
    head = {'asof': want, 'periodFrom': bases, 'weekClose': want if week_done(want) else bases['wtd'], 'since': before, 'at': dt.datetime.now(dt.timezone.utc).isoformat(timespec='seconds'), 'from': {k: str(x) for k, x in starts(dt.date.fromisoformat(want)).items()},
            'spy': {**moved(sessions, [r[4] for r in spy]), 'period': period_moves(sessions, [r[4] for r in spy], bases)},
            'bias': market_bias(day, rows)}
    if folder:
        os.makedirs(folder, exist_ok=True)
        json.dump({**head, 'rows': rows}, open(os.path.join(folder, 'list.json'), 'w'), separators=(',', ':'))
        json.dump(charts, open(os.path.join(folder, 'charts.json'), 'w'), separators=(',', ':'))
        json.dump(earn, open(os.path.join(folder, 'earn.json'), 'w'), separators=(',', ':'))
    else:
        save(rows, charts, head, earn)
    say('saved')
    if not folder:                                      # after the save, so a slow answer never holds the list back
        try:
            more = learn_about(rows, about)
            save_batch(db, [{'ticker': '_about', 'data': more, 'updated_at': dt.datetime.now(dt.timezone.utc).isoformat()}])
            say(len(more) - len(about.keys() & more.keys()), 'new company texts,', len(more), 'in all')
        except Exception as e:
            say('Company texts unavailable', type(e).__name__)


if __name__ == '__main__':
    main()
