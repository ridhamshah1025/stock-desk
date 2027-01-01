"""Prices of the whole market while it is open, about every 15 minutes (pulse.py starts it).

One row "_live" in the table `scan`: {asof, day, at, p: {ticker: [price, change today in %]}}. The evening scan writes the
names and the closes there, so this job never has to read the big list. Prices are 15 minutes late, which is free.
They only show where a stock is now. Breakouts and drops count at the close, so the lists change once a day, in the evening.
"""
import datetime as dt
import json
import os
import re
import time
from concurrent.futures import ThreadPoolExecutor
from urllib.error import HTTPError, URLError
from urllib.parse import urlencode
from urllib.request import Request, urlopen

from events import ET

ROW, PER_CALL = '_live', 100
LATE = 15                    # minutes the free prices are behind
AFTER = 50                   # minutes after the close in which the last prices are still fetched
JUMP = 1.6                   # a bigger change than this is mostly new shares for old ones, so the level of yesterday is not comparable


def ask(symbols):
    """{ticker: snapshot} from Alpaca, all exchanges, 15 minutes late."""
    head = {'APCA-API-KEY-ID': os.environ['APCA_API_KEY_ID'], 'APCA-API-SECRET-KEY': os.environ['APCA_API_SECRET_KEY']}
    url = 'https://data.alpaca.markets/v2/stocks/snapshots?' + urlencode({'symbols': ','.join(symbols), 'feed': 'delayed_sip'})
    for retry in range(3):
        try:
            with urlopen(Request(url, headers=head), timeout=30) as f:
                return json.load(f)
        except (HTTPError, URLError, TimeoutError) as e:
            if isinstance(e, HTTPError) and e.code != 429 and e.code < 500 or retry == 2:
                raise
            time.sleep(4 * (retry + 1))


def price(s, day):
    """[price, change in %] of today, or None when the stock has not traded today."""
    bar, last = (s or {}).get('dailyBar') or {}, (s or {}).get('prevDailyBar') or {}
    if str(bar.get('t'))[:10] != day or not bar.get('c') or not last.get('c'):
        return None
    x = bar['c'] / last['c']
    return [round(bar['c'], 2), round((x - 1) * 100, 2)] if 1 / JUMP < x < JUMP else None


def is_time(now):
    """From 15 minutes after the open until the last prices of the day are in."""
    from sessions import xc
    cal, day = xc.get_calendar('XNYS'), str(now.date())
    if not cal.is_session(day):
        return False
    late = dt.timedelta(minutes=LATE)
    return cal.session_open(day) + late <= now <= cal.session_close(day) + dt.timedelta(minutes=AFTER)


def chunk(names, fetch):
    """One bad name must not stop all the others."""
    try:
        return fetch(names)
    except HTTPError as e:
        if e.code not in (400, 404, 422) or len(names) == 1:
            if e.code in (400, 404, 422):
                return {}
            raise
        half = len(names) // 2
        return {**chunk(names[:half], fetch), **chunk(names[half:], fetch)}


def refresh(db, now, fetch=ask, due=is_time):
    """Returns a line for the log."""
    if not due(now):
        return 'Market closed. No live prices.'
    from sessions import close_at

    def list_day():                                     # the close the saved list is from
        got = db('scan?select=asof:data->>asof&ticker=eq._list')
        return got[0]['asof'] if got else None
    asof, day = list_day(), str(now.date())
    if not asof:
        return 'No list yet. No live prices.'
    if asof >= day:
        return 'The evening check of today is already saved.'
    got = db(f'scan?select=data&ticker=eq.{ROW}')
    old = got[0]['data'] if got else {}
    if old.get('asof') != asof or not old.get('p'):     # the names belong to another list, so read the big one once
        got = db('scan?select=data&ticker=eq._list')
        old = {'p': dict.fromkeys(got[0]['data']['rows'])}
    names = [t for t in old['p'] if re.fullmatch(r'[A-Z]{1,5}(\.[A-Z])?', t)]
    found = {}
    with ThreadPoolExecutor(4) as ex:
        for part in ex.map(lambda x: chunk(x, fetch), [names[i:i + PER_CALL] for i in range(0, len(names), PER_CALL)]):
            found.update(part)
    p = {t: price(found.get(t), day) for t in names}
    have = sum(x is not None for x in p.values())
    if have < len(names) / 2:
        return f'Only {have} of {len(names)} live prices. Kept the last ones.'
    if list_day() != asof:                              # the evening scan saved a newer list in the meantime
        return 'A new list came in. Its prices stay.'
    close, at = close_at(now.date()), now - dt.timedelta(minutes=LATE)
    db('scan?on_conflict=ticker', [{'ticker': ROW, 'updated_at': now.astimezone(dt.timezone.utc).isoformat(),
                                    'data': {'asof': asof, 'day': day, 'at': min(at, close).isoformat(timespec='minutes'), 'closed': at >= close, 'p': p}}],
       'resolution=merge-duplicates,return=minimal')
    return f'Live prices of {have} stocks saved.'


def closes(rows, asof):
    """What the evening scan writes: the names and the closes."""
    return {'asof': asof, 'day': asof, 'at': None, 'p': {t: [r.get('p'), r.get('day')] for t, r in rows.items()}}


if __name__ == '__main__':
    from daily import db
    print(refresh(db, dt.datetime.now(ET)))
