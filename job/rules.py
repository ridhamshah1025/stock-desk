"""Line / zone / status rules (copied from mock/build_mock_v3.py). A map, not a signal."""
import statistics

CONFIRM_DAYS = 15   # bars a breakout has to close above the breakout candle's high (days; weeks on the weekly chart: our choice)
HOLD_DAYS = 7       # a close back under the level this soon after the confirming close: it did not hold
KEEP_DAYS = CONFIRM_DAYS + HOLD_DAYS
STRONG_VOLUME = 1.5  # times the 50-day average
NEVER, BACK, NOT_HELD = 'Never confirmed', 'Closed back under the line', 'Confirmed, did not hold'
LIVE = ('breakout', 'confirmed')


def ema(a, n):
    out, k, e = [], 2 / (n + 1), a[0]
    for i, x in enumerate(a):
        e = x if i == 0 else x * k + e * (1 - k)
        out.append(round(e, 2) if i >= n - 1 else None)
    return out


def slow_ema(a, n):
    """The same average, started from the simple average of the first n values. A long line needs that: with 200 weeks,
    a line started from one price still leans on that price years later."""
    if len(a) < n:
        return [None] * len(a)
    k, e = 2 / (n + 1), sum(a[:n]) / n
    out = [None] * (n - 1) + [round(e, 2)]
    for x in a[n:]:
        e = x * k + e * (1 - k)
        out.append(round(e, 2))
    return out


def over(a, b, i=-1):
    """Is line a over line b at bar i? Equal values keep the side they came from. None when a line has no value.
    Match crossings() in web/lines.js."""
    i += len(a) if i < 0 else 0
    while i >= 0 and a[i] is not None and a[i] == b[i]:
        i -= 1
    return None if i < 0 or a[i] is None or b[i] is None else a[i] > b[i]


def sma(a, n):
    out, s = [], 0.0
    for i, x in enumerate(a):
        s += x
        if i >= n: s -= a[i - n]
        out.append(s / n if i >= n - 1 else None)
    return out


def atr14(h, l, c):
    tr = [h[0] - l[0]] + [max(h[i] - l[i], abs(h[i] - c[i - 1]), abs(l[i] - c[i - 1])) for i in range(1, len(c))]
    out, a = [], tr[0]
    for i, x in enumerate(tr):
        a = x if i == 0 else (a * 13 + x) / 14
        out.append(a)
    return out


def pivots(a, hi, k=5):
    out = []
    for i in range(k, len(a) - k):
        w = a[i - k:i + k + 1]
        if a[i] == (max(w) if hi else min(w)):
            out.append(i)
    return out


def trend_line(h, l, c, falling):
    """Newest line: if a line broke more than KEEP_DAYS bars ago, search again from after that break."""
    start = max(0, len(c) - 250)
    L = None
    for _ in range(10):
        M = one_line(h, l, c, falling, start, 5 if start == max(0, len(c) - 250) else 3)
        if M is None:
            break
        L = M
        if M['brk'] is None or len(c) - 1 - M['brk'] <= KEEP_DAYS:
            return L
        start = M['brk'] + 1
    if L is not None:
        L['stale'] = True   # broken long ago, no newer line: drawn dashed
    return L


def one_line(h, l, c, falling, start, ka=5):
    """falling=True: line on highs, break = close above. False: line on lows, break = close below."""
    N = len(c)
    src = h if falling else l
    pv = pivots(src, falling, ka)
    cand = [i for i in pv if i >= start]
    if not cand:
        return None
    A = max(cand, key=lambda i: src[i]) if falling else min(cand, key=lambda i: src[i])
    small = [i for i in pivots(src, falling, 3) if i >= A + 10 and ((src[i] < src[A]) if falling else (src[i] > src[A]))]
    limit, B, slope, brk = N, None, None, None
    for _ in range(20):
        cand = [p for p in small if p + 3 <= limit - 1]
        if not cand:
            B = None; break
        sl = lambda p: (src[p] - src[A]) / (p - A)
        B = max(cand, key=sl) if falling else min(cand, key=sl)
        slope = sl(B)
        lv = lambda x: src[A] + slope * (x - A)
        brk = next((x for x in range(B + 1, N) if (c[x] > lv(x) if falling else c[x] < lv(x))), None)
        if brk is None or not any(p >= brk for p in cand):
            break
        limit = brk   # a swing after the break would hide it: draw the line from the swings before it
    if B is None:
        return None
    lv = lambda x: src[A] + slope * (x - A)
    touches = sum(1 for p in pv if A <= p <= (brk or N - 1) and abs(src[p] - lv(p)) <= 0.02 * src[p])
    return {'A': A, 'B': B, 'slope': slope, 'a': src[A], 'brk': brk, 'touches': touches}


def stage(lv, k, h, c):
    """Bar k closed above the level lv(bar). Returns (stage, why it failed, confirming bar, bar it failed on)."""
    N, last = len(c), k + CONFIRM_DAYS
    conf = next((e for e in range(k + 1, min(last + 1, N)) if c[e] > h[k]), None)
    back = next((e for e in range(k + 1, N) if c[e] < lv(e)), None)
    if conf is None or (back is not None and back < conf):
        if back is not None and back <= last:
            return 'failed', BACK, None, back
        return ('breakout', None, None, None) if N - 1 < last else ('failed', NEVER, None, last)
    if back is not None and (back <= conf + HOLD_DAYS or c[-1] < lv(N - 1)):
        return 'failed', NOT_HELD, conf, back
    return 'confirmed', None, conf, None


def break_info(kind, lv, k, h, c):
    st, why, conf, end = stage(lv, k, h, c)
    return {'kind': kind, 'stage': st, 'why': why, 'level': round(lv(len(c) - 1), 2), 'i': k, 'conf': conf, 'end': end}


def line_break(L, h, c):
    """The falling line's own breakout, while it is recent."""
    if not L or L.get('stale') or L['brk'] is None:
        return None
    return break_info('line', lambda x: L['a'] + L['slope'] * (x - L['A']), L['brk'], h, c)


def flat_breaks(h, l, c, atr, look=25):
    """Closes above a flat resistance (2 or more touches) in the last `look` bars, oldest first. Each day is replayed with
    only the bars before it, and the level is frozen there: zones() works from today's price, so it calls a broken
    resistance support."""
    out, N = [], len(c)
    for k in range(max(30, N - look), N):
        a = max(0, k - 260)
        tops = [z['hi'] for z in zones(h[a:k], l[a:k], c[a:k], atr[a:k]) if z['kind'] == 'R' and c[k - 1] <= z['hi'] < c[k]]
        if tops:
            out.append(break_info('flat', lambda x, top=max(tops): top, k, h, c))
    return out


def failed_breaks(h, l, c, atr, days=15):
    """Breakouts that failed in the last `days` bars, newest failure first. The falling line is also looked up as it stood
    8, 15 and 22 bars ago, because trend_line moves on to a newer line after a while."""
    N = len(c)
    rows, seen = flat_breaks(h, l, c, atr, look=KEEP_DAYS + days), set()
    for cut in (0, 8, 15, 22):
        m = N - cut
        L = trend_line(h[:m], l[:m], c[:m], True) if m > 60 else None
        if L and L['brk'] is not None and L['brk'] not in seen:
            seen.add(L['brk'])
            rows.append(line_break(dict(L, stale=False), h, c))
    return sorted((b for b in rows if b['stage'] == 'failed' and b['end'] >= N - days), key=lambda b: (-b['end'], -b['i']))


def best_break(rows):
    """The newest breakout that is still alive (not failed)."""
    return max((b for b in rows if b and b['stage'] in LIVE), key=lambda b: (b['i'], b['kind'] == 'line'), default=None)


UNDER = 0.99         # a support break is a close 1% or more under the zone
SUPPORT_DAYS = 30    # a break stays on the page this long, unless the price closes back above the zone (our choice)


def support_break(h, l, c, v, vavg, atr):
    """The support that gave way. Warning: a close 1% or more under a zone with 2 or more touches. Confirmed: a later close
    1% or more under that day's low, within CONFIRM_DAYS. A close back above the zone clears it, and so does a warning that
    is never confirmed. Each day is replayed with only the bars before it, like flat_breaks. Returns the worst one, or None."""
    N, found = len(c), []
    for k in range(max(30, N - SUPPORT_DAYS), N):
        a = max(0, k - 260)
        lost = [z for z in zones(h[a:k], l[a:k], c[a:k], atr[a:k]) if z['kind'] == 'S' and c[k] <= UNDER * z['lo'] < c[k - 1]]
        if not lost:
            continue
        z = min(lost, key=lambda q: q['lo'])
        if any(c[e] > z['hi'] for e in range(k + 1, N)):
            continue
        conf = next((e for e in range(k + 1, min(k + CONFIRM_DAYS + 1, N)) if c[e] <= UNDER * l[k]), None)
        if conf is None and N - 1 - k >= CONFIRM_DAYS:
            continue
        found.append({'stage': 'confirmed' if conf else 'warning', 'level': z['lo'], 'top': z['hi'], 'i': k, 'conf': conf,
                      'heavy': bool(vavg[k] and v[k] >= STRONG_VOLUME * vavg[k])})
    return max(found, key=lambda b: (b['stage'] == 'confirmed', b['i']), default=None)


def status(L, h, l, c, N):
    if L is None:
        return 'none', None
    if L.get('stale'):
        return 'old_break', None
    lv_now = L['a'] + L['slope'] * (N - 1 - L['A'])
    if L['brk'] is None:
        dist = (lv_now / c[-1] - 1) * 100
        return ('setting_up' if dist <= 3 else 'below'), dist
    return line_break(L, h, c)['stage'], (c[-1] / lv_now - 1) * 100


def zones(h, l, c, atr):
    N = len(c); A = atr[-1]; px = c[-1]
    pts = [(i, h[i]) for i in pivots(h, True) if i >= N - 250] + [(i, l[i]) for i in pivots(l, False) if i >= N - 250]
    near = [q for q in pts if abs(q[1] / px - 1) <= 0.25]
    if sum(q[1] < px for q in near) < 2 or sum(q[1] > px for q in near) < 2:
        near = [q for q in pts if abs(q[1] / px - 1) <= 0.45]
    pts = near
    pts.sort(key=lambda x: x[1])
    groups = []
    for i, p in pts:
        if groups and p - groups[-1]['hi'] <= 0.5 * A and p - groups[-1]['lo'] <= 1.0 * A:
            g = groups[-1]; g['hi'] = p; g['n'] += 1; g['last'] = max(g['last'], i); g['first'] = min(g['first'], i)
        else:
            groups.append({'lo': p, 'hi': p, 'n': 1, 'last': i, 'first': i})
    out = []
    for g in groups:
        mid = (g['lo'] + g['hi']) / 2
        if g['hi'] - g['lo'] < 0.25 * A:
            g['lo'], g['hi'] = mid - 0.125 * A, mid + 0.125 * A
        g['kind'] = 'S' if mid < px else 'R'
        g['mid'] = mid
        out.append(g)
    sup = sorted([g for g in out if g['kind'] == 'S' and g['n'] >= 2], key=lambda g: -g['mid'])[:2]
    res = sorted([g for g in out if g['kind'] == 'R' and g['n'] >= 2], key=lambda g: g['mid'])[:2]
    r = lambda x: round(x, 2)
    return [{'kind': g['kind'], 'lo': r(g['lo']), 'hi': r(g['hi']), 'n': g['n'], 'first': g['first']} for g in sup + res]


def near_break(L, zs, c, atr, N):
    """Levels a close could break on the NEXT day (bar N, not today's bar): the falling line, and the top of the
    nearest resistance that was touched 2 or more times. Near = at most 2 ATR and at most 10% away. A line that
    falls under today's close by tomorrow is the nearest of all: the price only has to hold (distance 0)."""
    px, A, found = c[-1], atr[-1], []
    if L and not L.get('stale') and L['brk'] is None:
        found.append(('line', L['a'] + L['slope'] * (N - L['A']), L['touches']))
    wall = min((z for z in zs if z['kind'] == 'R' and z['n'] >= 2 and z['hi'] > px), key=lambda z: z['hi'], default=None)
    if wall:
        found.append(('flat', wall['hi'], wall['n']))
    out = [{'kind': k, 'level': round(v, 2), 'gap': round(max(0, v / px - 1) * 100, 2), 'atrs': round(max(0, v - px) / A, 2), 'n': n}
           for k, v, n in found if A > 0 and v > 0 and v - px <= min(2 * A, 0.10 * px)]
    return sorted(out, key=lambda x: (x['atrs'], -x['n']))


def beta(x, spy, n=250):
    sc = dict(zip(spy['d'], spy['c']))
    ds = [d for d in x['d'] if d in sc][-n - 1:]
    xc = dict(zip(x['d'], x['c']))
    r1 = [xc[ds[i]] / xc[ds[i - 1]] - 1 for i in range(1, len(ds))]
    r2 = [sc[ds[i]] / sc[ds[i - 1]] - 1 for i in range(1, len(ds))]
    n = len(r1)
    m1, m2 = statistics.mean(r1), statistics.mean(r2)
    cov = sum((a - m1) * (b - m2) for a, b in zip(r1, r2)) / (n - 1)
    return cov / statistics.variance(r2)
