"""Candle patterns, chart patterns, gaps, Fibonacci, weekly view, breakout checks, clue count, P/E history.
All of it is a map, not a signal: none of these rules was tested on money."""
import datetime as dt
from rules import ema, atr14, pivots, zones, trend_line, line_break, flat_breaks, best_break, KEEP_DAYS, STRONG_VOLUME, slow_ema


# ---------- candle patterns (same rules as the TradingView indicator) ----------
def candles(o, h, l, c, atr, look=60):
    out, N = [], len(c)
    for i in range(max(5, N - look), N):
        rg = h[i] - l[i]
        if rg <= 0:
            continue
        body = abs(c[i] - o[i])
        if body <= 0.1 * rg:
            if rg >= 0.7 * atr[i]:
                out.append({'i': i, 'k': 'Doji', 'd': 0})
            continue
        if rg < 0.7 * atr[i]:
            continue
        up, green = h[i] - max(o[i], c[i]), c[i] > o[i]
        low = min(o[i], c[i]) - l[i]
        b1, b2 = abs(c[i-1] - o[i-1]), abs(c[i-2] - o[i-2])
        g1, r1 = c[i-1] > o[i-1], c[i-1] < o[i-1]
        prior_up, prior_dn = c[i-1] > c[i-4], c[i-1] < c[i-4]
        big1, big2 = b1 >= 0.5 * atr[i], b2 >= 0.5 * atr[i]
        mid1, mid2 = (o[i-1] + c[i-1]) / 2, (o[i-2] + c[i-2]) / 2
        name = d = None
        if big2 and b1 <= 0.4 * b2 and c[i-2] < o[i-2] and green and c[i] > mid2:
            name, d = 'Morning star', 1
        elif big2 and b1 <= 0.4 * b2 and c[i-2] > o[i-2] and not green and c[i] < mid2:
            name, d = 'Evening star', -1
        elif green and r1 and o[i] <= c[i-1] and c[i] >= o[i-1] and body > b1:
            name, d = 'Bullish engulfing', 1
        elif not green and g1 and o[i] >= c[i-1] and c[i] <= o[i-1] and body > b1:
            name, d = 'Bearish engulfing', -1
        elif green and r1 and big1 and o[i] <= c[i-1] and mid1 < c[i] < o[i-1]:
            name, d = 'Piercing line', 1
        elif not green and g1 and big1 and o[i] >= c[i-1] and o[i-1] < c[i] < mid1:
            name, d = 'Dark cloud', -1
        elif low >= 2 * body and low >= 0.5 * rg and up <= 0.25 * rg:
            name, d = ('Hanging man', -1) if prior_up else ('Hammer', 1)
        elif up >= 2 * body and up >= 0.5 * rg and low <= 0.25 * rg:
            name, d = ('Inverted hammer', 1) if prior_dn else ('Shooting star', -1)
        elif big1 and body <= 0.6 * b1 and green != g1 and max(o[i], c[i]) <= max(o[i-1], c[i-1]) and min(o[i], c[i]) >= min(o[i-1], c[i-1]):
            name, d = ('Bullish harami', 1) if green else ('Bearish harami', -1)
        elif green and r1 and abs(l[i] - l[i-1]) <= 0.1 * atr[i]:
            name, d = 'Tweezer bottom', 1
        elif not green and g1 and abs(h[i] - h[i-1]) <= 0.1 * atr[i]:
            name, d = 'Tweezer top', -1
        if name:
            out.append({'i': i, 'k': name, 'd': d})
    return out


# ---------- chart patterns on daily swings ----------
def _pat(name, bias, done, pts, level, note):
    return {'name': name, 'bias': bias, 'status': 'broke out' if done else 'forming', 'pts': pts,
            'level': round(level, 2), 'note': note}


def double(h, l, c, atr, bottom):
    N, A = len(c), atr[-1]
    s = 1 if bottom else -1
    src = l if bottom else h
    pv = [i for i in pivots(src, not bottom, 5) if i >= N - 180]
    for bi in range(len(pv) - 1, 0, -1):
        b = pv[bi]
        if N - b > 60:
            break
        for a in reversed(pv[:bi]):
            if not 15 <= b - a <= 120 or abs(src[a] - src[b]) > A:
                continue
            prior = src[max(0, a - 60):a + 1]
            if a < 60 or src[a] != (min(prior) if bottom else max(prior)):
                continue
            seg = range(a + 1, b)
            m = max(seg, key=lambda i: s * (h[i] if bottom else l[i]))
            neck = h[m] if bottom else l[m]
            ext = min(src[a], src[b]) if bottom else max(src[a], src[b])
            if s * (neck - ext) < 2 * A or any(s * (ext - src[i]) > 0.25 * A for i in seg):
                continue
            after = c[b:]
            if any(s * (ext - x) > 0.25 * A for x in after):   # closed past the two lows: pattern failed
                continue
            brk = next((i for i in range(b + 1, N) if s * (c[i] - neck) > 0), None)
            if brk is not None and (N - brk > 15 or s * (c[-1] - neck) <= 0):
                continue
            done = brk is not None
            return _pat('Double bottom' if bottom else 'Double top', 'bull' if bottom else 'bear', done,
                        [[a, src[a]], [m, neck], [b, src[b]]], neck,
                        f"Break = daily close {'above' if bottom else 'below'} {neck:.2f}")


def shoulders(h, l, c, atr, inverse):
    N, A = len(c), atr[-1]
    s = 1 if inverse else -1          # inverse (bullish) is built on lows
    src = l if inverse else h
    pv = [i for i in pivots(src, not inverse, 5) if i >= N - 180]
    for k in range(len(pv) - 1, 1, -1):
        a, b, d = pv[k-2], pv[k-1], pv[k]
        if N - d > 40:
            break
        if not (s * (src[a] - src[b]) >= 0.5 * A and s * (src[d] - src[b]) >= 0.5 * A and abs(src[a] - src[d]) <= 1.5 * A):
            continue
        other = h if inverse else l
        m1 = max(range(a, b), key=lambda i: s * other[i])
        m2 = max(range(b, d), key=lambda i: s * other[i])
        if m2 == m1 or s * (other[m1] - src[a]) < A:
            continue
        neck = lambda x: other[m1] + (other[m2] - other[m1]) / (m2 - m1) * (x - m1)
        if any(s * (src[d] - x) > 0.25 * A for x in c[d:]):
            continue
        brk = next((i for i in range(d + 1, N) if s * (c[i] - neck(i)) > 0), None)
        if brk is not None and (N - brk > 15 or s * (c[-1] - neck(N - 1)) <= 0):
            continue
        prior = src[max(0, a - 60):a + 1]
        if a < 60 or s * (max(prior, key=lambda x: s * x) - src[a]) < 3 * A:   # needs a move to reverse
            continue
        done = brk is not None
        return _pat('Inverse head and shoulders' if inverse else 'Head and shoulders', 'bull' if inverse else 'bear', done,
                    [[a, src[a]], [m1, other[m1]], [b, src[b]], [m2, other[m2]], [d, src[d]]], neck(N - 1),
                    f"Break = daily close {'above' if inverse else 'below'} the neckline, now {neck(N - 1):.2f}")


def cup(h, l, c, atr):
    N = len(c)
    for a in reversed([i for i in pivots(h, True, 10) if N - 220 <= i <= N - 45]):
        rim = h[a]
        back = next((i for i in range(a + 30, N) if h[i] >= rim * 0.95), None)
        if back is None:
            continue
        low = min(range(a, back + 1), key=lambda i: l[i])
        depth = rim - l[low]
        if not 0.12 <= depth / rim <= 0.45 or any(h[i] > rim * 1.02 for i in range(a + 1, back)):
            continue
        if not a + 0.2 * (back - a) <= low <= a + 0.85 * (back - a):
            continue
        brk = next((i for i in range(back + 5, N) if c[i] > rim), None)
        end = brk if brk is not None else N
        if not 5 <= end - back <= 40:
            continue
        hl = min(range(back, end), key=lambda i: l[i])
        if rim - l[hl] > depth / 2 or (brk is not None and N - brk > 20):
            continue
        return _pat('Cup and handle', 'bull', brk is not None, [[a, rim], [low, l[low]], [back, h[back]], [hl, l[hl]], [end - 1, c[end - 1]]], rim,
                    f"Break = daily close above {rim:.2f}. Stop idea: under the handle low {l[hl]:.2f}")


def flag(h, l, c, atr):
    N, A = len(c), atr[-1]
    for top in range(N - 4, N - 26, -1):
        if top < 20 or h[top] != max(h[top-15:top+1]):
            continue
        base = min(range(top - 15, top), key=lambda i: l[i])
        pole = h[top] - l[base]
        if pole < max(4 * A, 0.08 * l[base]):
            continue
        brk = next((i for i in range(top + 4, N) if c[i] > h[top]), None)
        end = brk if brk is not None else N
        pull = h[top] - min(l[top+1:end])
        if end - top > 20 or pull > pole / 2 or max(h[top+1:end]) > h[top]:
            continue
        return _pat('Bull flag', 'bull', brk is not None, [[base, l[base]], [top, h[top]], [end - 1, l[end - 1]]], h[top],
                    f"Break = daily close above {h[top]:.2f}, ideally on big volume")


def wedge(h, l, c, atr):
    N = len(c)
    ph = [i for i in pivots(h, True, 4) if i >= N - 90]
    pl = [i for i in pivots(l, False, 4) if i >= N - 90]
    if len(ph) < 2 or len(pl) < 2:
        return None
    a, b, x, y = ph[-2], ph[-1], pl[-2], pl[-1]
    su, sl = (h[b] - h[a]) / (b - a), (l[y] - l[x]) / (y - x)
    top, bot = lambda i: h[b] + su * (i - b), lambda i: l[y] + sl * (i - y)
    first = min(a, x)
    if not (N - max(b, y) <= 30 and top(N - 1) - bot(N - 1) > 0 and top(N - 1) - bot(N - 1) < 0.8 * (top(first) - bot(first))):
        return None
    if su < 0 and sl < 0:
        done = c[-1] > top(N - 1)
        return _pat('Falling wedge', 'bull', done, [[a, h[a]], [N - 1, top(N - 1)], [x, l[x]], [N - 1, bot(N - 1)]], top(N - 1),
                    f'Break = daily close above the upper line, now {top(N - 1):.2f}')
    if su > 0 and sl > 0:
        done = c[-1] < bot(N - 1)
        return _pat('Rising wedge', 'bear', done, [[a, h[a]], [N - 1, top(N - 1)], [x, l[x]], [N - 1, bot(N - 1)]], bot(N - 1),
                    f'Break = daily close below the lower line, now {bot(N - 1):.2f}')


def patterns(h, l, c, atr):
    found = [double(h, l, c, atr, True), double(h, l, c, atr, False), shoulders(h, l, c, atr, True),
             shoulders(h, l, c, atr, False), cup(h, l, c, atr), flag(h, l, c, atr), wedge(h, l, c, atr)]
    return [p for p in found if p]


# ---------- gaps, Fibonacci ----------
def gaps(h, l, c, atr, look=250):
    N, px, out = len(c), c[-1], []
    for i in range(max(1, N - look), N):
        if l[i] - h[i-1] >= 0.5 * atr[i-1]:          # gap up: support until filled
            lo, hi, up = h[i-1], min([l[i]] + l[i+1:]), True
        elif l[i-1] - h[i] >= 0.5 * atr[i-1]:        # gap down: resistance until filled
            lo, hi, up = max([h[i]] + h[i+1:]), l[i-1], False
        else:
            continue
        if hi - lo > 0.1 * atr[-1] and abs((hi + lo) / 2 / px - 1) <= 0.25:
            out.append({'i': i, 'lo': round(lo, 2), 'hi': round(hi, 2), 'up': up})
    out.sort(key=lambda g: abs((g['lo'] + g['hi']) / 2 - px))
    return out[:4]


def fib(h, l, c):
    N = len(c)
    top = max(range(max(0, N - 125), N), key=lambda i: h[i])
    base = min(range(max(0, top - 250), top + 1), key=lambda i: l[i])
    move = h[top] - l[base]
    if top - base < 10 or move / l[base] < 0.1:
        return None
    return {'a': base, 'b': top, 'low': round(l[base], 2), 'high': round(h[top], 2),
            'levels': [{'r': r, 'p': round(h[top] - move * r, 2)} for r in (0.236, 0.382, 0.5, 0.618)]}


# ---------- weekly ----------
def week_done(day):
    """True when `day` is the last trading day of its week."""
    this = dt.date.fromisoformat(day)
    try:
        from sessions import xc
        after = xc.get_calendar('XNYS').next_session(day).date()
    except Exception:
        after = this + dt.timedelta(days=3 if this.weekday() == 4 else 1)
    return after.isocalendar()[:2] != this.isocalendar()[:2]


def weekly_break(W, done):
    """The same line and flat checks on finished weeks only. A week that is still open can change its close."""
    W = W if done else W[:-1]
    h, l, c = ([b[k] for b in W] for k in 'hlc')
    if len(c) < 40:
        return None
    b = best_break([line_break(trend_line(h, l, c, True), h, c), *flat_breaks(h, l, c, atr14(h, l, c))])
    return b and {'kind': b['kind'], 'stage': b['stage'], 'level': b['level'], 'd': W[b['i']]['d'],
                  'conf': W[b['conf']]['d'] if b['conf'] is not None else None}


def week_of(day):
    return dt.date.fromisoformat(day).isocalendar()[:2]


def week_bars(d, o, h, l, c, v=None):
    """Daily prices as one candle per week. 'd' is the first trading day of the week."""
    W = []
    for i, ds in enumerate(d):
        k = week_of(ds)
        if W and W[-1]['k'] == k:
            b = W[-1]
            b['h'], b['l'], b['c'], b['v'] = max(b['h'], h[i]), min(b['l'], l[i]), c[i], b['v'] + (v[i] if v else 0)
        else:
            W.append({'k': k, 'd': ds, 'o': o[i], 'h': h[i], 'l': l[i], 'c': c[i], 'v': v[i] if v else 0})
    return W


LONG_WEEKS, SHOW_WEEKS = 200, 260      # the 200-week line, and the five years of candles the page gets


def long_line(older, x):
    """(the 200-week line for each daily bar of x, what the page shows). `older` = daily rows from before x, so the line
    has enough history. Fewer than 200 weeks of prices: no line, never an estimate."""
    full = {k: [r[j] for r in older or []] + x[k] for j, k in enumerate('dohlcv')}
    W = week_bars(*(full[k] for k in 'dohlcv'))
    line = slow_ema([b['c'] for b in W], LONG_WEEKS)
    at = {b['k']: v for b, v in zip(W, line)}
    rows = [[b['d'], *(round(b[k], 2) for k in 'ohlc'), int(b['v']), v] for b, v in zip(W, line)]
    return [at[week_of(d)] for d in x['d']], {'n': len(W), 'rows': rows[-SHOW_WEEKS:]}


def weekly(d, o, h, l, c):
    W = week_bars(d, o, h, l, c)
    wh, wl, wc = [b['h'] for b in W], [b['l'] for b in W], [b['c'] for b in W]
    zs = zones(wh, wl, wc, atr14(wh, wl, wc))
    for z in zs:
        z['d'] = W[z.pop('first')]['d']
    e8, e21 = ema(wc, 8), ema(wc, 21)
    up = e8[-1] is not None and e21[-1] is not None and e8[-1] > e21[-1]
    return {'zones': zs, 'momentum': 'up' if up else 'down', 'brk': weekly_break(W, week_done(d[-1]))}


# ---------- breakout checks, clue count ----------
def volume(k, v, vavg):
    """Volume on the break candle against normal. volOk = strong, 1.5 times normal or more."""
    ratio = round(v[k] / vavg[k], 1) if vavg[k] else None
    return {'vol': ratio, 'volOk': bool(ratio and ratio >= STRONG_VOLUME)}


def breakout(fall, o, h, l, c, v, vavg, atr):
    """Volume on the break candle and whether price came back to the line and held."""
    if not fall or fall.get('brk') is None or fall.get('stale'):
        return None
    N, k = len(c), fall['brk']
    if N - 1 - k > KEEP_DAYS:
        return None
    lv = lambda x: fall['a'] + fall['slope'] * (x - fall['A'])
    strong = h[k] > l[k] and (c[k] - l[k]) / (h[k] - l[k]) >= 0.6
    retest = next((i for i in range(k + 1, N) if l[i] <= lv(i) + 0.3 * atr[i] and c[i] > lv(i)), None)
    return {'i': k, **volume(k, v, vavg), 'strong': bool(strong), 'retest': retest}


def clues(h, l, c, v, o, vavg, e8, e21, zs, divs, tails, pats, atr):
    N, px = len(c), c[-1]
    sup = next((z for z in zs if z['kind'] == 'S'), None)
    big = [i for i in range(N - 3, N) if vavg[i] and v[i] >= 1.5 * vavg[i] and c[i] > o[i]]
    bull = [p for p in pats if p['i'] >= N - 3 and p['d'] > 0]
    tail = any(t['k'] == 'BT' and t['i'] >= N - 3 for t in tails)
    return [
        {'k': 'At support', 'ok': bool(sup and px <= sup['hi'] + 0.5 * atr[-1])},
        {'k': 'Big volume on an up day (last 3 days)', 'ok': bool(big)},
        {'k': 'RSI bullish divergence', 'ok': any(d['kind'] == 'Bull' and d['b'] >= N - 20 for d in divs)},
        {'k': 'Bullish candle or long lower wick (last 3 days)', 'ok': bool(bull or tail)},
        {'k': '8 EMA above 21 EMA', 'ok': bool(e8[-1] and e21[-1] and e8[-1] > e21[-1])},
    ]


# ---------- P/E against its own past ----------
def pe_history(d, c, info, years, sec):
    """About: price at each fiscal year end x today's share count / that year's net income."""
    shares, mcap = info.get('sharesOutstanding'), info.get('marketCap')
    if mcap and c[-1]:
        shares = mcap / c[-1]          # covers all share classes
    if not shares:
        return None
    ni = {x['d']: x['ni'] for x in years if x.get('ni')}
    for x in (sec or []):
        ni.setdefault(x['d'], x.get('ni'))
    out = []
    for end, n in sorted(ni.items()):
        if not n or n <= 0 or end < d[0]:
            continue
        i = max(i for i, day in enumerate(d) if day <= end)
        out.append({'d': end, 'pe': round(c[i] * shares / n, 1)})
    if len(out) < 3:
        return None
    s = sorted(x['pe'] for x in out)
    med = s[len(s) // 2] if len(s) % 2 else (s[len(s) // 2 - 1] + s[len(s) // 2]) / 2
    return {'years': out, 'median': round(med, 1)}
