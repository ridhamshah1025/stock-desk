"""Private limits are applied after building a separate public, example-sized setup."""
import math
from collections import Counter

import annual_iv
import hour_chart
import options_desk as od
import watch


def completed_bars(rows, close):
    clean = [r for r in rows or [] if isinstance(r, list) and len(r) >= 5 and r[0][:10] <= close
             and all(isinstance(v, (int, float)) and math.isfinite(v) and v > 0 for v in r[1:5])]
    return hour_chart.bars(clean) if clean and clean[-1][0][:10] == close else None


def ensure_rank(t, d, cal):
    if (d.get('annualIV') or {}).get('asOf') != d['d'][-1]:
        d.pop('annualIV', None)
        try:
            result, _ = annual_iv.evaluate(t, d, cal)
            if result:
                d['annualIV'] = result
        except Exception as e:
            print(t, 'annual IV unavailable', type(e).__name__)
    return d.get('annualIV')


def fresh_plan(d, close):
    return (d.get('optSetup') or {}).get('asof') == str(close) == d['d'][-1]


def loss(x):
    """Conservative dollars at risk. Do not assume a stop will fill, or offset across dates."""
    qty, e = watch.num(x.get('qty')), watch.num(x.get('entry'))
    k = x.get('kind')
    if not qty or qty <= 0 or not e or e <= 0 or not math.isfinite(qty*e):
        return None
    if k == 'shares':
        return qty*e
    if not qty.is_integer():
        return None
    if k in ('call', 'longput'):
        return qty*100*e
    if k == 'cc':
        return 0  # inventory checked in budget, full share cost already included
    if k == 'put':
        strike = watch.num(x.get('strike'))
        return qty*100*(strike-e) if strike and strike > e else None
    if k != 'multi' or x.get('net') not in ('credit','debit'):
        return None
    ls = watch.legs(x)
    if (len(ls) < 2 or len(ls) != len(x.get('legs') or []) or len({q['exp'] for q in ls}) != 1
            or any(str(q.get('side')) not in ('1','-1','buy','sell') for q in x['legs'])
            or sum(q['side'] for q in ls if q['type']=='C') < 0):
        return None
    low = min(watch.intrinsic(ls, s) for s in [0]+[q['strike'] for q in ls])
    risk = (-e if watch.credit(x) else e) - low
    return qty*100*risk if risk > 0 else None


def group(d):
    return 'Funds' if d.get('etf') else d.get('sector') or 'Unknown'


def budget(t, snaps, st, today):
    s = watch.settings(st.get('optSettings'))
    rows = st.get('journal', [])
    if not isinstance(rows, list) or any(not isinstance(x, dict) for x in rows):
        return 0, 'Journal unavailable'
    paused = watch.process(rows, today, s)['pause']
    if paused:
        return 0, 'Paused · ' + paused
    held = Counter()
    total = symbol = sector = 0
    group_t = group(snaps.get(t, {}))
    for x in rows:
        if not watch.is_open(x):
            continue
        amt, ticker = loss(x), x.get('t')
        if amt is None or not ticker or not math.isfinite(amt):
            return 0, 'Review open risk in the journal'
        if x['kind'] in ('cc','shares'):
            held[ticker] += float(x['qty'])*(-100 if x['kind']=='cc' else 1)
        total += amt
        if ticker == t:
            symbol += amt
        if group(snaps.get(ticker, {})) in (group_t, 'Unknown') or group_t == 'Unknown':
            sector += amt
    if any(n < 0 for n in held.values()):
        return 0, 'Check covered call share count'
    caps = [('Trade', 'risk', 0), ('Account', 'maxOpen', total), ('Stock', 'maxSymbol', symbol),
            ('Sector', 'maxSector', sector)]
    room, name = min((s['account']*s[key]/100 - used, name) for name,key,used in caps)
    return max(0, math.floor(room*100+1e-7)/100), name+' limit'


def rebuild(t, d, today, room=200, view=None):
    """Rescore the saved, previously quoted candidates without inventing new closing quotes."""
    old = d.get('optSetup') or {}
    info = od.own_view(d, od.direction(d), view)
    same = info['bucket'] == old.get('bucket') and old.get('asof') == d['d'][-1]
    choices = old.get('choices') if same else []
    return od.build(dict(d,t=t), [], today, account=room, risk=1, view=view, saved=choices or [])


def prepare(t, d, raw, today, snaps, state):
    def plan(room, view=None):
        if raw is None:
            return rebuild(t,d,today,room,view)
        return od.snapshot(dict(d,t=t),raw,today,view,budget=room)
    public = plan(200)
    room, reason = budget(t, snaps, state, today)
    private = plan(room, (state.get('dirView') or {}).get(t))
    private['portfolio'] = {'room':room, 'limit':reason}
    if private.get('main') and private['main']['size'] == 0:
        private['why'] = f'{reason} · ${room:,.2f} available'
    return public, private


def personal_rows(snaps, plans):
    # Never send shared/default plans in place of unavailable personal plans.
    out = {}
    for t,d in snaps.items():
        x = plans.get(t) or {}
        matches = (x.get('asof') == d['d'][-1] and x.get('ivRank') == (d.get('annualIV') or {}).get('rank')
                   and x.get('revision') == (d.get('optSetup') or {}).get('revision'))
        out[t] = dict(d, optSetup=x if matches else {})
    return out
