"""Earnings of the whole market: who reports in the next 10 trading days, who did in the last 5, how far options expect each
stock to move, and how far it really moved. Called by scan.py, which already has the prices.

Saved in the table `scan`: the row "_earn" for the page, and the reports of each stock next to its chart.
Dates, times and results come from Yahoo. Option prices come from Alpaca. A report without a known time gets no move:
nobody can say on which day the price answered it.
"""
import bisect
import datetime as dt
import json
import math
import os
import re
import statistics
import time
from concurrent.futures import ThreadPoolExecutor
from urllib.error import HTTPError, URLError
from urllib.parse import urlencode
from urllib.request import Request, urlopen

from earnings import release_window
from events import ET

AHEAD, BACK = 10, 5             # trading days on the page
YEAR = 400                      # calendar days of old reports, so four of them are there
LAST, ENOUGH = 4, 3             # the usual move: the average of the last 4 reports, and at least 3 must be known
SAME = 20                       # two entries of one stock in this many days are the same report
OPTION_DAYS = 6                 # option prices only for reports in this many trading days
OPTION_GAP = 10                 # the expiry may be at most this many days after the report, or it holds much more than the report
WIDE = .35                      # bid and ask further apart than this share of the price: nobody knows the real price
TRADED = 10                     # million dollars a day: under it the options hardly trade
SHORT = {'before': 'b', 'during': 'd', 'after': 'a'}


# ---------- dates and results ----------
def number(x):
    return round(float(x), 2) if x is not None and math.isfinite(float(x)) else None


def event(row):
    """One line of Yahoo's calendar as {d, s, est, act}. `s` is before, during or after the trading day, or None."""
    at, day_only = row['Event Start Date'], row['Timing'] == 'TNS'
    if at.hour == at.minute == at.second == 0:                          # only the day is known
        d, s = str(at.date()), None
    else:
        local = at.astimezone(ET)
        d, s = str(local.date()), None if day_only else SHORT.get(release_window(local.strftime('%Y-%m-%d %H:%M')))
        s = {'BMO': 'b', 'AMC': 'a'}.get(row['Timing'], s)
    return {'d': d, 's': s, 'est': number(row['EPS Estimate']), 'act': number(row['Reported EPS'])}


def one_each(events):
    """Yahoo can hold a report twice, with an old date too. The one with a result wins, then the newest."""
    out = []
    for e in sorted(events, key=lambda e: e['d']):
        near = out and (dt.date.fromisoformat(e['d']) - dt.date.fromisoformat(out[-1]['d'])).days <= SAME
        if not near:
            out.append(e)
        elif e['act'] is not None or out[-1]['act'] is None:
            out[-1] = e
    return out


def calendar(start, end):
    """{ticker: its reports, oldest first} between two days, for every company the scan can hold."""
    import yfinance as yf

    def day(d):
        out = []
        while True:
            for retry in range(4):
                try:
                    got = yf.Calendars().get_earnings_calendar(start=str(d), end=str(d + dt.timedelta(days=1)), limit=100, offset=len(out),
                                                               filter_most_active=False, market_cap=300_000_000)
                    break
                except Exception:
                    if retry == 3:
                        raise
                    time.sleep(5 * (retry + 1))
            out += [(t, event(r)) for t, r in got.iterrows()]
            if len(got) < 100:
                return out

    found = {}
    with ThreadPoolExecutor(4) as ex:
        for rows in ex.map(day, [start + dt.timedelta(days=i) for i in range((end - start).days + 1)]):
            for t, e in rows:
                found.setdefault(t.replace('-', '.'), []).append(e)
    return {t: one_each(es) for t, es in found.items()}


# ---------- what the price did ----------
def answer_day(e, sessions):
    """The place of the first trading day that knows the report, or None when the time is not known or the day is still to come."""
    if not e['s']:
        return None
    i = (bisect.bisect_right if e['s'] == 'a' else bisect.bisect_left)(sessions, e['d'])
    return i if 0 < i < len(sessions) else None


def move(e, closes, sessions):
    """Change in % from the last close before the report to the first close after it."""
    i = answer_day(e, sessions)
    if i is None or sessions[i] not in closes or sessions[i - 1] not in closes:
        return None
    return round((closes[sessions[i]] / closes[sessions[i - 1]] - 1) * 100, 1)


def usual(past):
    v = [abs(e['mv']) for e in past if e['mv'] is not None][:LAST]
    return round(statistics.mean(v), 1) if len(v) >= ENOUGH else None


# ---------- what options expect ----------
def ask_options(t, spot, first, last, pace):
    """{expiry: {strike: {'C': (bid, ask), 'P': (bid, ask)}}} near the price."""
    q = {'feed': 'indicative', 'limit': 1000, 'expiration_date_gte': first, 'expiration_date_lte': last,
         'strike_price_gte': round(spot * .9, 2), 'strike_price_lte': round(spot * 1.1, 2)}
    head = {'APCA-API-KEY-ID': os.environ['APCA_API_KEY_ID'], 'APCA-API-SECRET-KEY': os.environ['APCA_API_SECRET_KEY']}
    out = {}
    while True:
        for retry in range(4):
            pace.wait()
            try:
                with urlopen(Request(f'https://data.alpaca.markets/v1beta1/options/snapshots/{t}?' + urlencode(q), headers=head), timeout=30) as f:
                    got = json.load(f)
                break
            except (HTTPError, URLError, TimeoutError) as e:
                if isinstance(e, HTTPError) and e.code != 429 and e.code < 500:
                    return {}                                           # no options on this stock
                if retry == 3:
                    raise
                time.sleep(8)
        for name, s in (got.get('snapshots') or {}).items():
            m, quote = re.fullmatch(r'[A-Z]+(\d{6})([CP])(\d{8})', name), s.get('latestQuote') or {}
            if m:
                exp = f'20{m[1][:2]}-{m[1][2:4]}-{m[1][4:]}'
                out.setdefault(exp, {}).setdefault(int(m[3]) / 1000, {})[m[2]] = (quote.get('bp') or 0, quote.get('ap') or 0)
        if not got.get('next_page_token'):
            return out
        q['page_token'] = got['next_page_token']


def expected(board, spot):
    """(expiry, %) that a call plus a put cost at the price of the stock, for the first expiry with good quotes.
    The strike is the one where both cost about the same: that is where options see the price now."""
    for exp in sorted(board):
        pairs = []
        for k, q in board[exp].items():
            if len(q) < 2 or any(b <= 0 or a < b for b, a in q.values()):
                continue
            (cb, ca), (pb, pa) = q['C'], q['P']
            c, p = (cb + ca) / 2, (pb + pa) / 2
            if ca - cb + pa - pb <= WIDE * (c + p):
                pairs.append((abs(c - p), k, c + p, k + c - p))
        if pairs:
            _, k, cost, now = min(pairs)
            if abs(k / now - 1) <= .05 and abs(now / spot - 1) <= .15:
                return exp, round(cost / now * 100, 1)
    return None


# ---------- all of it ----------
def build(rows, day, sessions, asof, ahead, pace, old=None, load=calendar, options=ask_options):
    """(the page's row, {ticker: the reports of this stock}). `sessions` are the trading days so far, `ahead` the next ones."""
    today, old = dt.date.fromisoformat(asof), old or {}
    found = load(today - dt.timedelta(days=YEAR), dt.date.fromisoformat(ahead[-1]))
    back, nxt, done, each, ask = sessions[-BACK:], {}, {}, {}, []
    known = {t: e for part in ('done', 'next') for t, e in (old.get(part) or {}).items() if e.get('x') is not None}
    for t, r in rows.items():
        events = found.get(t, [])
        past = [e for e in events if e['act'] is not None and e['d'] <= asof][::-1]
        closes = {b[0]: b[4] for b in day.get(t, [])}
        for e in past:
            e['mv'] = move(e, closes, sessions)
        soon = next((e for e in events if e['act'] is None and (e['d'] > asof or e['d'] == asof and e['s'] == 'a')), None)
        now = {'d': soon['d'], 's': soon['s'], 'est': soon['est']} if soon else {'d': r['rep'], 's': r.get('rs'), 'est': None} if r.get('rep') and r['rep'] > asof else None
        if now and r.get('sure') and now['d'] == r.get('rep'):
            now['sure'] = True
        u, before = usual(past), known.get(t)
        same = lambda e: before and abs((dt.date.fromisoformat(before['d']) - dt.date.fromisoformat(e['d'])).days) <= SAME
        if now and now['d'] <= ahead[-1]:
            # The price keeps its own day, so a night without option quotes shows an older one with its date.
            nxt[t] = {**now, 'u': u, 'last': [e['mv'] for e in past[:LAST]], **({k: before[k] for k in ('x', 'xd', 'xe') if k in before} if before and before['d'] == now['d'] else {})}
            if now['d'] <= ahead[OPTION_DAYS - 1] and r['dv'] >= TRADED:
                ask.append(t)
        if past and past[0]['d'] >= back[0]:
            done[t] = {**past[0], 'u': usual(past[1:]), **({'x': before['x']} if same(past[0]) else {})}
        if past or now:
            each[t] = {'next': now, 'past': past[:LAST], 'u': u}

    def price(t):
        e = nxt[t]
        first = ahead[(bisect.bisect_left if e['s'] in ('b', 'd') else bisect.bisect_right)(ahead, e['d'])]     # it knows the report
        last = str(dt.date.fromisoformat(first) + dt.timedelta(days=OPTION_GAP))
        try:
            got = expected(options(t, rows[t]['p'], first, last, pace), rows[t]['p'])
        except (HTTPError, URLError, TimeoutError, ValueError):
            return
        if got:
            e.update(xe=got[0], x=got[1], xd=asof)

    with ThreadPoolExecutor(6) as ex:
        list(ex.map(price, ask))
    for t, e in nxt.items():
        if e.get('x') is not None and t in each:
            each[t]['x'] = e['x']
    return {'asof': asof, 'ahead': ahead, 'back': back, 'next': nxt, 'done': done, 'asked': len(ask)}, each
