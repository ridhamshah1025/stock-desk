"""Evening job: fetch -> analyse -> save to Supabase -> Telegram.

Cloud:  python daily.py                 (needs SUPABASE_URL, SUPABASE_SECRET_KEY; Telegram optional)
Local:  python daily.py --from DIR      (use saved Yahoo JSON files, write ../web/data.json, send nothing)
"""
import datetime as dt
import json
import os
import sys
import time
import urllib.request

from analyze import build
from rules import over
import sec
import events
import structure
import put_finder
import options_desk
import earn_trade
import planning
import watch
import cautions
import smc
from outcome import record, stop

HERE = os.path.dirname(os.path.abspath(__file__))
TICKERS = open(os.path.join(HERE, 'tickers.txt')).read().split()


def bars(y):
    return dict(zip('dohlcv', map(list, zip(*y['daily']))))


def plain(o):
    """pandas hands back numpy numbers (int64, float64, bool_); save them as ordinary ones."""
    if hasattr(o, 'item'):
        return o.item()
    raise TypeError(f'Cannot save {type(o).__name__}')


def http(url, body=None, headers=None, method=None):
    req = urllib.request.Request(url, data=None if body is None else json.dumps(body, default=plain).encode(),
                                 headers={'Content-Type': 'application/json', **(headers or {})}, method=method)
    with urllib.request.urlopen(req, timeout=60) as r:
        out = r.read()
    return json.loads(out) if out else None


def db(path, body=None, prefer=None, method=None):
    base, key = os.environ['SUPABASE_URL'].rstrip('/'), os.environ['SUPABASE_SECRET_KEY']
    h = {'apikey': key}
    if key.startswith('eyJ'):          # old style service_role key
        h['Authorization'] = 'Bearer ' + key
    if prefer:
        h['Prefer'] = prefer
    return http(f'{base}/rest/v1/{path}', body, h, method)


CHECK_DAYS = 1          # a "check only" stock leaves the list after this many days


def check_marks():
    """(account, {ticker: time it was marked}) for the "check only" stocks. Never one with an open trade in the journal."""
    rows = db('user_state?select=user_id,key,value&key=in.(checkOnly,journal)') or []
    marks = [r for r in rows if r['key'] == 'checkOnly' and isinstance(r['value'], dict)]
    if len(marks) != 1:                                 # no marks, or more than one account: touch nothing
        return None, {}
    uid = marks[0]['user_id']
    journal = next((r['value'] for r in rows if r['key'] == 'journal' and r['user_id'] == uid), None) or []
    held = {x.get('t') for x in journal if isinstance(x, dict) and watch.is_open(x)}
    return uid, {t: at for t, at in marks[0]['value'].items() if t != 'SPY' and t not in held}


def old_checks(marks, listed, now):
    """The "check only" stocks on the list whose day is over. An unreadable time never removes a stock."""
    out = []
    for t, at in marks.items():
        try:
            age = now - dt.datetime.fromisoformat(str(at).replace('Z', '+00:00'))
        except (ValueError, TypeError):
            continue
        if t in listed and age >= dt.timedelta(days=CHECK_DAYS):
            out.append(t)
    return sorted(out)


def end_checks(uid, over):
    """Take the finished checks off the list, then clear their marks."""
    for t in over:
        db(f'tickers?ticker=eq.{t}', method='DELETE')
    saved = db(f'user_state?select=value&key=eq.checkOnly&user_id=eq.{uid}')
    left = {t: at for t, at in ((saved[0]['value'] if saved else None) or {}).items() if t not in over}
    watch.save(db, uid, 'checkOnly', left)
    print('Check only, day over:', ', '.join(over))


def changes(marks=None):
    """The stock list on the site vs what is saved: (list, to load, to delete, saved rows)."""
    rows = db('tickers?select=ticker,error')
    over = old_checks(marks or {}, {r['ticker'] for r in rows}, dt.datetime.now(dt.timezone.utc))
    want = [r['ticker'] for r in rows if r['ticker'] not in over] or TICKERS
    old = {r['ticker']: r['data'] for r in db('snapshot?select=ticker,data&ticker=neq._pulse')}
    failed = {r['ticker'] for r in rows if r['error']}
    return want, [t for t in want if t not in old and t not in failed], [t for t in {**old, **dict.fromkeys(over)} if t not in want], old


def already_saved(old, want, close):
    """True when the summary for this close went out and every stock has its setup and (mostly) its IV rank."""
    have = [old[t] for t in want if t in old]
    ranks = sum((d.get('annualIV') or {}).get('asOf') == str(close) for d in have)
    return (bool(have) and (old.get('SPY') or {}).get('digestOn') == str(close)
            and all(d.get('d') and planning.fresh_plan(d, close) for d in have) and ranks >= 0.9 * len(have))


def mark(ticker, error):
    db(f'tickers?ticker=eq.{ticker}', {'error': error}, method='PATCH')


def trend(c):
    """Up: above the 50 and 200 day averages. Down: under both."""
    if len(c) < 200:
        return None
    a50, a200 = sum(c[-50:]) / 50, sum(c[-200:]) / 200
    return 'Up' if c[-1] > a50 and c[-1] > a200 else 'Down' if c[-1] < a50 and c[-1] < a200 else 'Mixed'


def iv_history90(previous, current):
    """One near-90-day ATM observation per close, including the pre-upgrade snapshot."""
    history = dict(previous.get('iv90History', {}))
    for snap in (previous, current):
        if not snap.get('d'):
            continue
        quotes = [q for q in snap['opt']['atm'] if 60 <= q['days'] <= 120 and (q.get('iv') or 0) > 0]
        if quotes:
            history[snap['d'][-1]] = min(quotes, key=lambda q: abs(q['days'] - 90))['iv']
    return dict(sorted(history.items())[-252:])


def stage(d):
    """The newest live breakout (line or flat resistance), else where the stock is against its falling line."""
    return (d.get('brk') or {}).get('stage') or d.get('status')


def around(cal, day):
    """Trading days from two weeks before to five weeks after a close, for the earnings groups on the site."""
    back, ahead = cal.sessions_window(str(day), -11), cal.sessions_window(str(day), 26)
    return [str(x.date()) for x in [*back[:-1], *ahead]]


def last_stage(d, previous):
    """The stage at the close before this one, for the "New" mark. A second run on the same close keeps the first answer.
    Saves from before the flat breakouts are not compared: the rule changed, not the stock."""
    if not previous.get('d') or 'brk' not in previous:
        return None
    return previous.get('wasStage') if previous['d'][-1] == d['d'][-1] else stage(previous)


def earn_moves(d, previous, board, today):
    """{report day: % move the options priced in}, one value per report, the last eight reports."""
    moves = dict(previous.get('earnMoves') or {})
    try:
        got = earn_trade.expected_move(d, board, today)
        if got:
            moves[got[0]] = got[1]
    except (KeyError, ValueError, TypeError, IndexError) as e:
        print('Expected move unavailable', type(e).__name__, file=sys.stderr)
    return dict(sorted(moves.items())[-8:])


def earn_price(d, previous, board, today):
    """Tonight's call plus put price for the next report. A night without quotes keeps the last one, with its own date."""
    try:
        got = earn_trade.straddle(d, board, today)
    except (KeyError, ValueError, TypeError, IndexError) as e:
        print('Straddle unavailable', type(e).__name__, file=sys.stderr)
        got = None
    kept, report = previous.get('earnNow'), ((d.get('earn') or {}).get('next') or {}).get('d')
    return got or (kept if kept and kept['d'] == report else None)


def line_news(new, old, near=5):
    """What changed at the average lines since the close saved before: 8 and 21-day crosses, and the 200-week line.
    Only news: a stock that stays near its line is not repeated."""
    up, down, slow = [], [], []
    for t, d in new.items():
        before = (old.get(t, {}).get('d') or [''])[-1]
        n = min(sum(day > before for day in d['d'][-6:]), 5) if before else 0
        if not n:                                       # a new stock, or a second run on the same close
            continue
        now, was = over(d['e8'], d['e21']), over(d['e8'], d['e21'], -1 - n)
        if None not in (now, was) and now != was:
            (up if now else down).append(t)
        c, w = d['c'], d.get('w200') or [None]
        if w[-1] is None or w[-1 - n] is None:
            continue
        gap, gap0 = (c[-1] / w[-1] - 1) * 100, (c[-1 - n] / w[-1 - n] - 1) * 100
        now, was = over(c, w), over(c, w, -1 - n)
        if None not in (now, was) and now != was:
            slow.append(f"{t} closed {'above' if now else 'below'} it (${w[-1]:,.2f})")
        elif abs(gap) <= near < abs(gap0):
            slow.append(f"{t} is {abs(gap):.1f}% {'above' if gap >= 0 else 'below'} it (${w[-1]:,.2f})")
    out = []
    if up or down:
        out.append('8-day line crossed the 21-day line (it comes late, not a signal): ' + '. '.join(
            f"{word} {', '.join(ts)}" for word, ts in (('Above', up), ('Below', down)) if ts))
    if slow:
        out.append('200-week line (only for companies you want for years, not a buy signal): ' + '; '.join(slow))
    return out


def near_setting(state):
    return state.get('nearLine') if state.get('nearLine') in (3, 5, 10) else 5


def digest(new, old, extra=(), pause=None, near=5):
    """Plain-text list of what changed. Map, not a signal."""
    lines, today = [], dt.date.today()
    for status_key, label in (('confirmed', 'Confirmed'), ('breakout', 'Breakout'), ('setting_up', 'Setting up')):
        names = [t + ('' if stage(old.get(t, {})) == status_key else ' (new)') for t, d in new.items() if stage(d) == status_key]
        if names:
            lines.append(f'{label}: {", ".join(names)}')
    knife = [t for t, d in new.items() if d['group'] == 'knife']
    if knife:
        lines.append('Falling knife (wait): ' + ', '.join(knife))
    lost = [f"{t} ${d['supBreak']['level']:,.2f}" for t, d in new.items()
            if d.get('supBreak') and d['d'][-1] in (d['supBreak']['date'], d['supBreak'].get('conf'))]
    if lost:
        lines.append('Closed under support today (no sold puts): ' + ', '.join(lost))
    soon = []
    for t, d in new.items():
        nxt = (d['co'] or {}).get('next')
        if nxt and 0 <= (dt.date.fromisoformat(nxt) - today).days <= 7:
            soon.append((nxt, t))
    if soon:
        lines.append('Earnings in 7 days (information, not a trade idea):\n' + '\n'.join(
            '· ' + earn_trade.report_line(t, new[t], nxt) for nxt, t in sorted(soon)))
    lines += line_news(new, old, near)
    clue = [f"{t} {sum(c['ok'] for c in d['clues'])}/5" for t, d in new.items() if sum(c['ok'] for c in d['clues']) >= 3]
    if clue:
        lines.append('3 or more clues: ' + ', '.join(clue))
    pats = [f"{t} {p['name']}" for t, d in new.items() for p in d['patterns'] if p['status'] == 'broke out']
    if pats:
        lines.append('Patterns that broke out: ' + ', '.join(pats))
    for t, d in new.items():
        prior = old.get(t, {})
        a = prior.get('iv90History', {}).get(prior.get('d', [''])[-1])
        b = d.get('iv90History', {}).get(d['d'][-1])
        if a and b and (a < 50) != (b < 50):
            lines.append(f'{t} 90-day IV crossed 50: {a} -> {b}')
    early = watch.early_lines(watch.early_list(new, today))
    if early:
        lines.append('Close to breaking out (early, practice only, not tested):\n' + '\n'.join('· ' + x for x in early))
    ready = options_desk.digest_lines(new)
    if ready and pause:
        lines.append(f'Options setups ready: {len(ready)}, hidden while paused ({pause}).')
    elif ready:
        lines.append('Options setups ready (the course routine, not a tested edge; check live quotes):\n' + '\n'.join(ready))
    event = [] if pause else options_desk.earnings_lines(new, old, max((d['d'][-1] for d in new.values()), default=str(today)))
    if event:
        lines.append('Earnings trades (half size, limited loss, not a tested edge):\n' + '\n'.join(event))
    lines += list(extra)
    return '\n'.join([f'Stock Desk {today} (map, not a signal)'] + (lines or ['Nothing to report.']))


def telegram(text):
    token, chat = os.environ.get('TELEGRAM_BOT_TOKEN'), os.environ.get('TELEGRAM_CHAT_ID')
    if token and chat:
        for start in range(0, len(text), 3500):
            http(f'https://api.telegram.org/bot{token}/sendMessage', {'chat_id': chat, 'text': text[start:start+3500]})


def main():
    local = sys.argv[sys.argv.index('--from') + 1] if '--from' in sys.argv else None
    only_new = '--new' in sys.argv
    if '--add' in sys.argv:                             # put several stocks on the site's list at once
        add = [t.strip().upper() for t in sys.argv[sys.argv.index('--add') + 1].replace(',', ' ').split() if t.strip()]
        have = {r['ticker'] for r in db('tickers?select=ticker')}
        for t in add:
            if t not in have:
                db('tickers', {'ticker': t}, method='POST')
        print('Added', [t for t in add if t not in have] or 'none', '| already listed', [t for t in add if t in have] or 'none')
    if '--check' in sys.argv:
        _, marks = check_marks()
        _, new, gone, _ = changes(marks)
        print(len(new) + len(gone))
        return
    old, todo = {}, TICKERS
    if local:
        def get(t):
            return json.load(open(os.path.join(local, f'{t}.json')))
    else:
        from fetch import one as get
        from sessions import completed_session, close_window, fresh
        expected = completed_session(dt.datetime.now(events.ET))
        account, marks = check_marks()
        want, new, gone, old = changes(marks)
        if any(t in marks for t in gone):
            end_checks(account, [t for t in gone if t in marks])
        if '--auto' in sys.argv and not new and not gone and already_saved(old, want, expected):
            record(f'Close {expected} is already saved. Nothing to do.')
            return
        for t in gone:
            db(f'snapshot?ticker=eq.{t}', method='DELETE')
        todo = new if only_new else want
        if not todo:
            record('No charts to load.')
            return
    raw, failed, guests = {}, [], set() if local else set(marks)
    for t in dict.fromkeys(['SPY'] + todo):             # SPY first: beta and "vs SPY" need it
        try:
            raw[t] = get(t)
            assert len(raw[t]['daily']) > 520, 'needs about 2 years of daily prices'
            if not local and not only_new:
                # Preserve the last good snapshot if a provider returns a partial bar.
                prices = bars(raw[t])
                prices['closeWindow'] = close_window(prices, raw[t]['info'])
                if not fresh(prices, expected):
                    raise ValueError(f'Expected a verified close for {expected}')
        except Exception as e:
            failed.append(t)
            raw.pop(t, None)
            print(t, 'FAIL', type(e).__name__, e, file=sys.stderr)
        if not local:
            time.sleep(1.5)
    if 'SPY' not in raw:
        stop('No verified SPY data. No prices saved.')
    spy, out = bars(raw['SPY']), {}
    for t, y in raw.items():
        if t not in todo:
            continue
        try:
            out[t] = build(t, y, bars(y), spy, None if local or y['info'].get('quoteType') == 'ETF' else sec.company(t))
        except Exception as e:
            failed.append(t)
            print(t, 'FAIL', type(e).__name__, e, file=sys.stderr)
    cache = {}

    def market(sym):
        if sym not in cache:
            try:
                if sym in raw:
                    cache[sym] = trend(bars(raw[sym])['c'])
                elif local:
                    cache[sym] = trend(bars(json.load(open(os.path.join(local, f'{sym}.json'))))['c'])
                else:
                    from fetch import closes
                    cache[sym] = trend(closes(sym))
            except Exception as e:
                print(sym, 'trend failed:', e, file=sys.stderr)
                cache[sym] = None
        return cache[sym]

    from_sector = {}
    if not local:
        from fetch import SECTOR as from_sector
    from sessions import close_window, premarket_day
    uid, state = (None,{}) if local else watch.owner_rows(db)
    plans = dict(state.get('optPlans') or {})
    from sessions import xc
    cal = xc.get_calendar("XNYS")
    mood = {'events': []}
    if not local and out:
        try:
            from fetch import closes
            saved = db('snapshot?ticker=eq._pulse&select=data')
            ahead = cal.sessions_window(str(expected), 4)[1:]
            mood = cautions.market_mood(saved[0]['data'] if saved else {}, closes('^VIX'), [str(x.date()) for x in ahead])
        except Exception as e:
            print('Market warnings unavailable', type(e).__name__, file=sys.stderr)
    for t, d in out.items():
        d["closeWindow"] = close_window(d, raw[t]["info"])
        d['structure'] = structure.snapshot(d, raw[t]['info'])
        d['smc'] = smc.snapshot(
            bars(raw[t]), d['structure'], old.get(t, {}).get('smc'),
            None if local else dt.datetime.now(events.ET))
        d['putFinder'] = put_finder.snapshot(
            t, d, raw[t], old.get(t, {}).get('putFinder'), dt.datetime.now(events.ET))
        etf = from_sector.get(d['sector'])
        d['market'] = [{'k': k, 't': market(k)} for k in ['SPY', 'QQQ'] + ([etf] if etf else [])]
        if not local:
            d['ivSavedAt'] = dt.datetime.now(events.ET).isoformat(timespec='minutes')
        d['iv90History'] = iv_history90(old.get(t, {}), d)
        previous = old.get(t, {})
        if previous.get('annualIV'):
            d['annualIV'] = previous['annualIV']
        if not local:
            planning.ensure_rank(t,d,cal)
        d['h1'] = planning.completed_bars(raw[t].get('hourly'),d['d'][-1])
        if not d['h1'] and previous.get('d', [])[-1:] == d['d'][-1:]:
            d['h1'] = previous.get('h1')
        last = dt.date.fromisoformat(d['d'][-1])
        d['mood'], d['exDiv'] = mood, cautions.ex_dividend(raw[t]['info'], last)
        d['peers'] = cautions.peers(t, {**old, **out}, last)
        d['wasStage'] = last_stage(d, previous)
        d['earnMoves'] = earn_moves(d, previous, (raw[t].get('options') or {}).get('board'), last)
        d['earnNow'] = earn_price(d, previous, (raw[t].get('options') or {}).get('board'), last)
        d['planAt'] = dt.datetime.now(dt.timezone.utc).isoformat()
        d['optSetup'], plans[t] = planning.prepare(t,d,raw[t],dt.date.fromisoformat(d['d'][-1]),{**old,**out},state)
    if 'SPY' in out:                                    # the week's economy events travel with SPY
        for key in ('econ', 'econAt', 'sectors'):
            if key in old.get('SPY', {}):
                out['SPY'][key] = old['SPY'][key]
        out['SPY']['sessions'] = around(cal, out['SPY']['d'][-1])
        now = dt.datetime.now(events.ET)
        events.refresh(out['SPY'], http, now, next_week=True)
        if not local:
            try:
                import awareness
                from fetch import dated_closes
                out['SPY']['sectors'] = awareness.sector_moves(out['SPY']['d'][-1], dated_closes) or out['SPY'].get('sectors')
            except Exception as exc:
                print('Sector ranking unavailable', type(exc).__name__, file=sys.stderr)
            try:
                from market import close_at, collect
                start = close_at(out['SPY']['d'][-1])
                if start <= now:
                    out['SPY']['brief'] = collect(out, start, now, live=False)
            except Exception as exc:
                print('Evening news unavailable', type(exc).__name__, file=sys.stderr)
    print('built', len(out), 'tickers; failed', failed or 'none')

    if local:
        json.dump(out, open(os.path.join(HERE, '..', 'web', 'data.json'), 'w'), separators=(',', ':'))
        print(digest(out, {}))
        return
    for t in todo:
        if t in out:
            mark(t, None)
        elif t not in old:                              # new stock that cannot load: say so, don't retry hourly
            mark(t, 'Could not load. Check the symbol; it also needs about 2 years of prices.')
    # One Telegram summary per close, even when the backup run or a manual rerun also runs.
    send = not only_new and old.get('SPY', {}).get('digestOn') != str(expected)
    if 'SPY' in out:
        out['SPY']['premarketOn'] = premarket_day(old.get('SPY'))    # this run replaces the morning news
        out['SPY']['digestOn'] = str(expected) if send else old.get('SPY', {}).get('digestOn')
    if out:
        now = dt.datetime.now(dt.timezone.utc).isoformat()
        db('snapshot?on_conflict=ticker', [{'ticker': t, 'data': d, 'updated_at': now} for t, d in out.items()],
           'resolution=merge-duplicates')
        db('iv_history?on_conflict=day,ticker', [{'day': d['d'][-1], 'ticker': t, 'iv30': d['opt']['iv30'], 'iv1y': d['opt']['iv1y']}
                                                for t, d in out.items()], 'resolution=merge-duplicates')
        watch.save(db, uid, 'optPlans', {t:v for t,v in plans.items() if t in want})
        if not only_new:                                # the 15-minute job checks these levels all day
            watch.save(db, uid, 'earlyList', watch.early_list({t: d for t, d in out.items() if t not in guests}, expected))
        record(f"Same-close IV {sum(bool(d.get('annualIV')) for d in out.values())}/{len(out)}. Hourly charts {sum(bool(d.get('h1')) for d in out.values())}/{len(out)}.")
    if only_new:
        record(f'Watchlist changes only. Added {len(out)} charts, removed {len(gone)}.')
    else:
        studies = sum(d['smc'].get('asof') == str(expected) for d in out.values())
        record(f'Close {expected}. Saved {len(out)}/{len(todo)} charts and {studies} SMC studies.')
    broken = [t for t in failed if t in old]
    extra, pause = [], None
    if send:
        # A "check only" stock sends no messages and starts no practice trades.
        personal = planning.personal_rows({t: d for t, d in out.items() if t not in guests}, plans if uid else {})
        try:
            boards = {t: (y.get('options') or {}).get('board') or [] for t, y in raw.items()}
            extra, pause = watch.evening(db, {**{t:dict(d,optSetup={}) for t,d in old.items()}, **personal}, boards, expected)
        except Exception as exc:
            print('Trade watcher failed', type(exc).__name__, exc, file=sys.stderr)
        telegram(digest(personal, old, extra, pause, near_setting(state)) + (f'\nNo data today: {", ".join(broken)}' if broken else ''))
    if broken:
        sys.exit(1)          # GitHub emails you when the job fails


if __name__ == '__main__':
    main()
