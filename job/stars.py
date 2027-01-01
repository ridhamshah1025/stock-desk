"""One private Telegram message after the evening scan: which way the market leans, what changed for the starred stocks and
the stocks of your own list, which stars report soon, and the best 5 new breakouts of the whole market.

Reads the scan (scan.py) and the owner's private rows "stars" and "starSets" (web/stars.js), and writes "starNow", which the
Today page shows. One message per close, and none when there is nothing to say. The log of this job is public: it prints
counts, never a starred ticker.
"""

import datetime as dt
import sys

from tell import b, dots, esc, join, link, move, part, stock, title

OLD = 12                     # hours after a close: later than this the news is old
EASY, SOON, LATE = 20, 7, 2  # the same as in web/scan.js: millions traded a day, days before a report, how far over its level
BEST, MOST = 5, 25           # lines of the best new breakouts, and of the stars
WHEN = {'b': 'before the open', 'd': 'in the trading day', 'a': 'after the close'}
ORDER = ['conf', 'broke', 'near', 'down', 'fail']
ICON = {'conf': '✅', 'broke': '🚀', 'near': '👀', 'down': '🔻', 'fail': '❌'}
LEAN = {'up': '🟢 Leans up', 'down': '🔴 Leans down', 'mixed': '🟡 Mixed'}


def watched(sets, stars):
    """The stars the owner wants to hear about, without doubles. A list can be switched off."""
    sets = sets if isinstance(sets, dict) else {}
    lists = [(sets.get('tell'), stars)] + [(x.get('tell'), x.get('t')) for x in sets.get('lists') or [] if isinstance(x, dict)]
    return list(dict.fromkeys(t for tell, names in lists if tell is not False for t in names or [] if isinstance(t, str)))


def level(x, k):
    return x['near'].get('trigger', x['near']['lv']) if k == 'near' else x['down']['lv'] if k == 'down' else x['fail']['lv'] if k == 'fail' else x['brk']['lv']


def money(v):
    return f'${v:,.2f}'


def told(r, k, f):
    """What happened, in a few words after the ticker."""
    lv, chart = level(r[f], k), ' on the weeks chart' if f == 'W' else ''
    gap = (lv / r['p'] - 1) * 100
    return {'near': f'is close to breaking out{chart}. It needs a close over {money(lv)}' + (f', {gap:.1f}% higher' if gap >= .05 else ''),
            'broke': f'broke out over {money(lv)}{chart}', 'conf': f'confirmed its breakout over {money(lv)}{chart}',
            'down': f'closed under its support {money(lv)}{chart}', 'fail': f'failed. Its breakout over {money(lv)} did not hold{chart}'}[k]


def changes(names, rows):
    out = [{'t': t, 'k': k, 'f': f, 'say': told(rows[t], k, f), 'p': rows[t]['p'], 'day': rows[t].get('day')}
           for t in names if t in rows for f, k in (rows[t].get('new') or {}).items() if k in ORDER]
    return sorted(out, key=lambda x: (ORDER.index(x['k']), x['f'], x['t']))


def report_limit(asof, ahead):
    """The next trading day. On the last trading day of a week, the end of the next week."""
    week = lambda d: dt.date.fromisoformat(d).isocalendar()[:2]
    return ahead[0] if week(ahead[0]) == week(asof) else max(d for d in ahead if week(d) == week(ahead[0]))


def reports_soon(names, earn, asof):
    if not earn or not earn.get('ahead') or earn.get('asof') != asof:
        return []
    limit = report_limit(asof, earn['ahead'])
    out = [{'t': t, 'd': e['d'], 's': e.get('s'), **({'x': e['x']} if e.get('x') is not None else {})}
           for t in names for e in [earn['next'].get(t)] if e and asof <= e['d'] <= limit]
    return sorted(out, key=lambda x: (x['d'], {'b': 0, 'd': 1, 'a': 2}.get(x['s'], 3), x['t']))


def best_new(rows, today):
    """(the best 5, how many there are). Same order as "Best first" on the Whole market page: good signs minus warnings."""
    def soon(r):
        return bool(r.get('rep')) and 0 <= (dt.date.fromisoformat(r['rep']) - today).days <= SOON
    found = [(t, r) for t, r in rows.items() if (r.get('new') or {}).get('D') == 'broke' and r['dv'] >= EASY]
    found.sort(key=lambda x: (soon(x[1]) + (x[1]['D']['brk'].get('late', 0) >= LATE) - len(x[1]['ok']), -(x[1].get('cap') or 0), x[0]))
    return [{'t': t, 'p': r['p'], 'lv': r['D']['brk']['lv'], 'ok': len(r['ok']), 'rep': soon(r)} for t, r in found[:BEST]], len(found)


def day_word(d):
    x = dt.date.fromisoformat(d)
    return f'{x:%a, %b} {x.day}'


def market_part(scan):
    """Which way the market leans, and how many stocks broke out or down at this close."""
    x = scan.get('bias')
    if not x:
        return ''
    spy, rows = scan['spy']['period'], [r for r in scan['rows'].values() if not r.get('themeOnly')]
    new = lambda k: sum((r.get('new') or {}).get('D') == k for r in rows)
    fell = lambda k: sum((r.get('D') or {}).get('freshSupport') == k for r in rows)
    return part('🧭', 'The market', [
        f"{b(LEAN[x['word']])}, {x['up']} of {len(x['checks'])} checks point up and {x['down']} down",
        'S&amp;P 500 ' + ', '.join(f'{move(spy[k])} {name}' for k, name in (('day', 'today'), ('wtd', 'this week')) if spy.get(k) is not None),
        f"{x['rose']:,} stocks rose, {x['fell']:,} fell",
        *([f"🚀 {new('broke')} broke out, {new('conf')} confirmed", f"🔪 {fell('down')} broke down, {fell('broken')} confirmed"] if scan.get('since') else [])])


def message(asof, items, soon, best, count, own=(), market=''):
    def told_lines(rows):
        return [f"{ICON[x['k']]} {stock(x['t'])} {esc(x['say'])}. Now {money(x['p'])}." for x in rows[:MOST]] + (
            [f'And {len(rows) - MOST} more on the page.'] if len(rows) > MOST else [])
    parts = [
        part('⭐', 'Your stars', told_lines(items)),
        part('📋', 'Your stock list', told_lines(own)),
        part('📅', 'Your stars that report soon', dots(f"{stock(x['t'])} {day_word(x['d'])}, {WHEN.get(x['s'], 'time unknown')}." + (f" Options expect ±{x['x']:.1f}%." if 'x' in x else '') for x in soon[:MOST])),
        part('🏆', f'Best {len(best)} of {count} new breakouts' if count > len(best) else 'New breakouts',
             [f"{i}. {stock(x['t'])} {money(x['p'])}, over {money(x['lv'])}, {x['ok']} of 6 good signs" + (', ⚠️ reports in 7 days' if x['rep'] else '') for i, x in enumerate(best, 1)],
             'Not tested. Many breakouts fail. This is not a list to buy.')]
    return join(title('📊', 'The market today', f'Close of {day_word(asof)}'), market, *parts, f"{link('Today', 'home')} · {link('Breakouts', 'scan')} · {link('Falling knives', 'falling')} · {link('My stars', 'stars')}") if any(parts) else ''


def owner(rows):
    """(account, its rows). There is one private chat, so with more accounts nobody gets a message."""
    by = {}
    for r in rows:
        by.setdefault(r['user_id'], {})[r['key']] = r['value']
    return next(iter(by.items())) if len(by) == 1 else (None, {})


def run(db, send, now, close):
    """Reads, sends, then saves. If a message could not go out, nothing is saved, and the next start tries again."""
    # journal and optSettings are only here to see every account.
    uid, mine = owner(db('user_state?select=user_id,key,value&key=in.(stars,starSets,starNow,journal,optSettings,checkOnly)') or [])
    if not uid:
        return 'No single account. No message.'
    got = {r['ticker']: r['data'] for r in db('scan?select=ticker,data&ticker=in.(_list,_earn)') or []}
    scan = got.get('_list')
    if not scan:
        return 'No scan yet. No message.'
    asof, sets = scan['asof'], mine.get('starSets') or {}
    if (mine.get('starNow') or {}).get('asof') == asof:
        return f'The message for {asof} was already made.'
    if now - close(asof) > dt.timedelta(hours=OLD):
        return f'The close of {asof} is too old for a message.'
    names = watched(sets, mine.get('stars'))
    items, soon = changes(names, scan['rows']), reports_soon(names, got.get('_earn'), asof)
    best, count = best_new(scan['rows'], now.date()) if sets.get('best') is not False else ([], 0)
    # Your own list, without the stars, which have their own part, and without the stocks you only wanted to check once.
    guests = mine.get('checkOnly') if isinstance(mine.get('checkOnly'), dict) else {}
    listed = [r['ticker'] for r in db('tickers?select=ticker') or []]
    own = changes([t for t in listed if t not in names and t not in guests], scan['rows']) if sets.get('tell') is not False else []
    text = message(asof, items, soon, best, count, own, market_part(scan))
    if text:
        send(text)
    db('user_state?on_conflict=user_id,key', [{'user_id': uid, 'key': 'starNow', 'updated_at': now.astimezone(dt.timezone.utc).isoformat(),
                                               'value': {'asof': asof, 'at': now.isoformat(timespec='seconds'), 'items': items, 'next': soon, 'best': best, 'count': count}}],
       'resolution=merge-duplicates,return=minimal')
    return f'Close of {asof}. Star changes {len(items)}, star reports {len(soon)}, new breakouts {count}. ' + ('Message sent.' if text else 'Nothing to say, no message.')


def main():
    from daily import db, telegram
    from sessions import ET, close_at
    try:
        print(run(db, telegram, dt.datetime.now(ET), lambda d: close_at(dt.date.fromisoformat(d))))
    except Exception as e:                              # the address of the chat must not reach the public log
        sys.exit(f'Star message failed: {type(e).__name__}')


if __name__ == '__main__':
    main()
