"""1-hour chart: timing the entry once the daily chart has the idea.

Our own wording of the usual top-down rule: weekly and daily charts find the idea, the 1-hour chart
only picks a better entry price. The daily levels still win: a 1-hour level sitting right under
daily resistance (or right above daily support) is weak. Information only: it never changes the verdict.
"""
import rules

DAYS = 10                      # about two weeks of regular-hours candles (7 a day)


def bars(rows):
    """Yahoo 60-minute rows [time, o, h, l, c] -> the last DAYS sessions, compact for the page."""
    rows = [r for r in rows or [] if len(r) >= 5 and all(isinstance(x, (int, float)) for x in r[1:5])]
    days = sorted({r[0][:10] for r in rows})[-DAYS:]
    keep = [r for r in rows if r[0][:10] in days]
    return {'t': [r[0][5:16] for r in keep], 'o': [round(r[1], 2) for r in keep], 'h': [round(r[2], 2) for r in keep],
            'l': [round(r[3], 2) for r in keep], 'c': [round(r[4], 2) for r in keep]} if len(keep) >= 21 else None


def swings(h, l, atr, k=3):
    """1-hour turning points that count as a level: price turned there more than once, or bounced strongly
    (2 hourly ATRs within the next 7 candles). Returns zones [lo, hi, touches]."""
    pts = []
    for i in rules.pivots(h, True, k):
        pts.append((h[i], h[i] - min(l[i:i + 8]) >= 2 * atr))
    for i in rules.pivots(l, False, k):
        pts.append((l[i], max(h[i:i + 8]) - l[i] >= 2 * atr))
    groups = []
    for p, strong in sorted(pts):
        if groups and p - groups[-1]['hi'] <= 0.5 * atr:
            g = groups[-1]
            g['hi'], g['n'], g['strong'] = p, g['n'] + 1, g['strong'] or strong
        else:
            groups.append({'lo': p, 'hi': p, 'n': 1, 'strong': strong})
    return [[g['lo'], g['hi'], g['n']] for g in groups if g['n'] >= 2 or g['strong']]


def levels(h1):
    """Nearest 1-hour support below and resistance above; none found = the 2-week low / high (0 touches)."""
    h, l, c = h1['h'], h1['l'], h1['c']
    atr = rules.atr14(h, l, c)[-1]
    px = c[-1]
    zs = swings(h, l, atr)
    lo, hi = min(l), max(h)
    sup = max((z for z in zs if z[1] < px), key=lambda z: z[1], default=[lo, lo, 0])
    res = min((z for z in zs if z[0] > px), key=lambda z: z[0], default=[hi, hi, 0])
    return {'sup': sup[:2], 'res': res[:2], 'supN': sup[2], 'resN': res[2], 'atr': round(atr, 2), 'lo': lo, 'hi': hi}


def money(z):
    return f"${z[0]:,.2f}" if z[0] == z[1] else f"${z[0]:,.2f}–${z[1]:,.2f}"


def tip(bucket, lv, px, clash=None):
    """One plain sentence: where the price sits on the 1-hour chart and what a better entry is."""
    near = 0.5 * lv['atr']
    s, r = lv['sup'], lv['res']
    sname = '1-hour support' if lv['supN'] else 'the 2-week low'          # 0 touches = no level found
    rname = '1-hour resistance' if lv['resN'] else 'the 2-week high'
    if bucket == 'Up':
        if px <= s[1] + near:
            t = f"At {sname} {money(s)}: a good spot to enter"
        else:
            t = f"Better entry on a dip to {sname} {money(s)} ({(px / s[1] - 1) * 100:.1f}% below now)"
    elif bucket == 'Down':
        if px >= r[0] - near:
            t = f"At {rname} {money(r)}: a good spot to enter"
        else:
            t = f"Better entry on a bounce to {rname} {money(r)} ({(r[0] / px - 1) * 100:.1f}% above now)"
    elif bucket == 'Range':
        t = f"1-hour support {money(s)}, resistance {money(r)}"
    else:
        return None
    return t + (f". {clash}" if clash else '')


def timing(d, bucket, daily_sup, daily_res):
    """The entry-timing block saved with the options setup (None without hourly data)."""
    h1 = d.get('h1')
    if not h1 or len(h1.get('c') or []) < 21:
        return None
    lv = levels(h1)
    datr = d.get('atr') or lv['atr'] * 3
    clash = None
    if bucket == 'Up' and daily_res and daily_res['lo'] - lv['sup'][1] <= datr:
        clash = f"Careful: daily resistance ${daily_res['lo']:,.2f} is close above, little room to rise (the daily level wins)"
    if bucket == 'Down' and daily_sup and lv['res'][0] - daily_sup['hi'] <= datr:
        clash = f"Careful: daily support ${daily_sup['hi']:,.2f} is close below, little room to fall (the daily level wins)"
    return dict(lv, bucket=bucket, clash=clash, asof=h1['t'][-1],
                tip=tip(bucket, lv, h1['c'][-1], clash))
