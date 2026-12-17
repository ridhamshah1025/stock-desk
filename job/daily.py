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

HERE = os.path.dirname(os.path.abspath(__file__))
TICKERS = open(os.path.join(HERE, 'tickers.txt')).read().split()


def bars(y):
    return dict(zip('dohlcv', map(list, zip(*y['daily']))))


def http(url, body=None, headers=None, method=None):
    req = urllib.request.Request(url, data=None if body is None else json.dumps(body).encode(),
                                 headers={'Content-Type': 'application/json', **(headers or {})}, method=method)
    with urllib.request.urlopen(req, timeout=60) as r:
        out = r.read()
    return json.loads(out) if out else None


def db(path, body=None, prefer=None):
    base, key = os.environ['SUPABASE_URL'].rstrip('/'), os.environ['SUPABASE_SECRET_KEY']
    h = {'apikey': key}
    if key.startswith('eyJ'):          # old style service_role key
        h['Authorization'] = 'Bearer ' + key
    if prefer:
        h['Prefer'] = prefer
    return http(f'{base}/rest/v1/{path}', body, h)


def digest(new, old):
    """Plain-text list of what changed. Map, not a signal."""
    lines, today = [], dt.date.today()
    for status_key, label in (('confirmed', 'Confirmed'), ('breakout', 'Breakout'), ('setting_up', 'Setting up')):
        names = [t + ('' if old.get(t, {}).get('status') == status_key else ' (new)')
                 for t, d in new.items() if d['status'] == status_key]
        if names:
            lines.append(f'{label}: {", ".join(names)}')
    knife = [t for t, d in new.items() if d['group'] == 'knife']
    if knife:
        lines.append('Falling knife (wait): ' + ', '.join(knife))
    soon = []
    for t, d in new.items():
        nxt = (d['co'] or {}).get('next')
        if nxt and 0 <= (dt.date.fromisoformat(nxt) - today).days <= 7:
            soon.append(f'{t} {nxt}')
    if soon:
        lines.append('Earnings in 7 days: ' + ', '.join(soon))
    for t, d in new.items():
        a, b = old.get(t, {}).get('opt', {}).get('iv1y'), d['opt']['iv1y']
        if a and b and (a < 50) != (b < 50):
            lines.append(f'{t} 1-year IV crossed 50: {a} -> {b}')
    return '\n'.join([f'Stock Desk {today} (map, not a signal)'] + (lines or ['Nothing to report.']))


def telegram(text):
    token, chat = os.environ.get('TELEGRAM_BOT_TOKEN'), os.environ.get('TELEGRAM_CHAT_ID')
    if token and chat:
        http(f'https://api.telegram.org/bot{token}/sendMessage', {'chat_id': chat, 'text': text})


def main():
    local = sys.argv[sys.argv.index('--from') + 1] if '--from' in sys.argv else None
    if local:
        def get(t):
            return json.load(open(os.path.join(local, f'{t}.json')))
    else:
        from fetch import one as get
    raw, failed = {}, []
    for t in dict.fromkeys(['SPY'] + TICKERS):          # SPY first: beta and "vs SPY" need it
        try:
            raw[t] = get(t)
            assert len(raw[t]['daily']) > 520, 'not enough daily candles'
        except Exception as e:
            failed.append(t)
            raw.pop(t, None)
            print(t, 'FAIL', type(e).__name__, e, file=sys.stderr)
        if not local:
            time.sleep(1.5)
    if 'SPY' not in raw:
        sys.exit('No SPY data, nothing saved.')
    spy, out = bars(raw['SPY']), {}
    for t, y in raw.items():
        try:
            out[t] = build(t, y, bars(y), spy)
        except Exception as e:
            failed.append(t)
            print(t, 'FAIL', type(e).__name__, e, file=sys.stderr)
    print('built', len(out), 'tickers; failed', failed or 'none')

    if local:
        json.dump(out, open(os.path.join(HERE, '..', 'web', 'data.json'), 'w'), separators=(',', ':'))
        print(digest(out, {}))
        return
    old = {r['ticker']: r['data'] for r in db('snapshot?select=ticker,data')}
    now = dt.datetime.now(dt.timezone.utc).isoformat()
    db('snapshot?on_conflict=ticker', [{'ticker': t, 'data': d, 'updated_at': now} for t, d in out.items()],
       'resolution=merge-duplicates')
    db('iv_history?on_conflict=day,ticker', [{'day': d['d'][-1], 'ticker': t, 'iv30': d['opt']['iv30'], 'iv1y': d['opt']['iv1y']}
                                            for t, d in out.items()], 'resolution=merge-duplicates')
    telegram(digest(out, old) + (f'\nNo data today: {", ".join(failed)}' if failed else ''))
    if failed:
        sys.exit(1)          # GitHub emails you when the job fails


if __name__ == '__main__':
    main()
