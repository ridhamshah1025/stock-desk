"""Turn one ticker's Yahoo data into what the page shows (from mock/build_mock_v5.py)."""
import datetime as dt
from zoneinfo import ZoneInfo
import extra
import earnings
from rules import ema, sma, atr14, pivots, trend_line, status, zones, near_break, line_break, flat_breaks, best_break, failed_breaks, support_break, beta, CONFIRM_DAYS

ETF = {'SPY', 'QQQ'}
KEEP = 750   # daily bars sent to the page (3 years)


def rsi14(c):
    out, g, l = [None] * len(c), 0.0, 0.0
    for i in range(1, len(c)):
        ch = c[i] - c[i - 1]
        up, dn = max(ch, 0), max(-ch, 0)
        if i <= 14:
            g += up / 14; l += dn / 14
            if i == 14: out[i] = 100 - 100 / (1 + g / l) if l else 100
        else:
            g = (g * 13 + up) / 14; l = (l * 13 + dn) / 14
            out[i] = round(100 - 100 / (1 + g / l), 1) if l else 100
    return out


def divergence(h, l, c, r, look=90):
    """Last two 5/5 swing highs (lows) in the last `look` bars: price higher high + RSI lower high = Bear;
    price lower low + RSI higher low = Bull. Known 5 bars after the second swing."""
    N, out = len(c), []
    for hi, src, kind in ((True, h, 'Bear'), (False, l, 'Bull')):
        pv = [i for i in pivots(src, hi, 5) if i >= N - look and r[i] is not None]
        if len(pv) < 2: continue
        a, b = pv[-2], pv[-1]
        if b - a < 5: continue
        if hi and src[b] > src[a] and r[b] < r[a] - 2: out.append({'kind': kind, 'a': a, 'b': b})
        if not hi and src[b] < src[a] and r[b] > r[a] + 2: out.append({'kind': kind, 'a': a, 'b': b})
    return out


def tails(o, h, l, c, v, vavg, start):
    """TT / BT: wick >= 50% of the candle, close in the outer quarter, volume >= 1.5x the 50-day average."""
    out = []
    for i in range(start, len(c)):
        rg = h[i] - l[i]
        if rg <= 0 or not vavg[i] or v[i] < 1.5 * vavg[i]: continue
        lw, uw = min(o[i], c[i]) - l[i], h[i] - max(o[i], c[i])
        if lw >= 0.5 * rg and (c[i] - l[i]) >= 0.75 * rg: out.append({'i': i, 'k': 'BT'})
        if uw >= 0.5 * rg and (h[i] - c[i]) >= 0.75 * rg: out.append({'i': i, 'k': 'TT'})
    return out


def weekly_ema(d, c, n=200):
    """EMA of weekly closes (last close of each week), stepped onto daily bars."""
    wk, idx = [], []
    for i, ds in enumerate(d):
        y, w, _ = dt.date.fromisoformat(ds).isocalendar()
        if wk and wk[-1][0] == (y, w): wk[-1] = ((y, w), c[i])
        else: wk.append(((y, w), c[i]))
        idx.append(len(wk) - 1)
    e = ema([x[1] for x in wk], n)
    return [e[j] for j in idx], len(wk)


# ---------- company numbers ----------
def ser(block, *names):
    for n in names:
        if n in block and isinstance(block[n], dict) and block[n]:
            return sorted(block[n].items())
    return []


def last(block, *names):
    s = ser(block, *names)
    return s[-1][1] if s else None


def ttm(block, *names):
    s = ser(block, *names)
    if len(s) < 4: return None
    ds = [dt.date.fromisoformat(x[0]) for x in s[-4:]]
    if (ds[-1] - ds[0]).days > 300: return None   # a quarter is missing
    return sum(x[1] for x in s[-4:])


def yoy_pairs(s):
    """[(date, value, value a year before)] for each point that has one 330-400 days before."""
    out, m = [], {dt.date.fromisoformat(a): b for a, b in s}
    for a, b in s:
        da = dt.date.fromisoformat(a)
        prev = [v for k, v in m.items() if 330 <= (da - k).days <= 400]
        if prev and prev[0]: out.append((a, b, prev[0]))
    return out


def pct(a, b):
    return None if a is None or not b else round((a / b - 1) * 100, 1)


def r1(x, n=1):
    return None if x is None else round(x, n)


def company(y, px):
    I, ia, iq, ca, cq, ba, bq = (y.get(k, {}) for k in ('info', 'income_a', 'income_q', 'cash_a', 'cash_q', 'bal_a', 'bal_q'))
    REV = ('Total Revenue', 'Operating Revenue')
    rq, ra = ser(iq, *REV), ser(ia, *REV)
    rev_t = ttm(iq, *REV) or (ra[-1][1] if ra else None)
    ni_t = ttm(iq, 'Net Income', 'Net Income Common Stockholders') or last(ia, 'Net Income')
    op_t = ttm(iq, 'Operating Income') or last(ia, 'Operating Income')
    gp_t = ttm(iq, 'Gross Profit')
    if gp_t is None and rev_t and ttm(iq, 'Cost Of Revenue'): gp_t = rev_t - ttm(iq, 'Cost Of Revenue')
    ocf_t = ttm(cq, 'Operating Cash Flow') or last(ca, 'Operating Cash Flow')
    capex_t = ttm(cq, 'Capital Expenditure') or last(ca, 'Capital Expenditure')
    sbc_t = ttm(cq, 'Stock Based Compensation') or last(ca, 'Stock Based Compensation')
    fcf_t = ocf_t + capex_t if ocf_t is not None and capex_t is not None else None
    int_t = ttm(iq, 'Interest Expense') or last(ia, 'Interest Expense')
    cash = last(bq, 'Cash Cash Equivalents And Short Term Investments', 'Cash And Cash Equivalents')
    debt = last(bq, 'Total Debt')
    mcap = I.get('marketCap')
    # quarterly table (oldest -> newest)
    q = []
    for a, b in rq:
        def at(block, *n):
            for nm in n:
                v = block.get(nm, {}).get(a) if isinstance(block.get(nm), dict) else None
                if v is not None: return v
            return None
        ni, op, ocf, cx = at(iq, 'Net Income'), at(iq, 'Operating Income'), at(cq, 'Operating Cash Flow'), at(cq, 'Capital Expenditure')
        q.append({'d': a, 'rev': b, 'op': op, 'ni': ni, 'ocf': ocf, 'capex': cx,
                  'fcf': ocf + cx if ocf is not None and cx is not None else None})
    for i in range(1, len(q)):
        q[i]['qoq'] = pct(q[i]['rev'], q[i - 1]['rev'])
    yq = {a: pct(b, p) for a, b, p in yoy_pairs(rq)}
    for x in q: x['yoy'] = yq.get(x['d'])
    years = []
    for a, b in ra:
        years.append({'d': a, 'rev': b, 'ni': ia.get('Net Income', {}).get(a), 'op': ia.get('Operating Income', {}).get(a),
                      'gp': ia.get('Gross Profit', {}).get(a) or (b - ia['Cost Of Revenue'][a] if ia.get('Cost Of Revenue', {}).get(a) else None),
                      'ocf': ca.get('Operating Cash Flow', {}).get(a), 'capex': ca.get('Capital Expenditure', {}).get(a),
                      'sh': ba.get('Ordinary Shares Number', {}).get(a)})
    for i in range(1, len(years)):
        years[i]['g'] = pct(years[i]['rev'], years[i - 1]['rev'])
    for x in years:
        x['gm'] = r1(x['gp'] / x['rev'] * 100) if x['gp'] and x['rev'] else None
        x['om'] = r1(x['op'] / x['rev'] * 100) if x['op'] is not None and x['rev'] else None
    # receivables / inventory vs revenue, a year apart
    def grow_vs_rev(*names):
        s = ser(bq, *names)
        if len(s) < 2: return None
        a, b = s[-1], next((x for x in s if 330 <= (dt.date.fromisoformat(s[-1][0]) - dt.date.fromisoformat(x[0])).days <= 400), None)
        if not b or not b[1]: return None
        rv = [x for x in yoy_pairs(rq) if x[0] == a[0]]
        return {'item': pct(a[1], b[1]), 'rev': pct(rv[0][1], rv[0][2]) if rv else None, 'd': a[0]}
    ar = grow_vs_rev('Accounts Receivable', 'Receivables')
    inv = grow_vs_rev('Inventory')
    sh = [x['sh'] for x in years if x.get('sh')]
    dil = pct(sh[-1], sh[-2]) if len(sh) >= 2 else None
    E = lambda k: y.get('earn_est', {}).get(k, {}) if isinstance(y.get('earn_est'), dict) else {}
    R = lambda k: y.get('rev_est', {}).get(k, {}) if isinstance(y.get('rev_est'), dict) else {}
    est = {k: {'eps': r1(E(k).get('avg'), 2), 'epsYA': r1(E(k).get('yearAgoEps'), 2), 'epsG': r1((E(k).get('growth') or 0) * 100) if E(k).get('growth') is not None else None,
               'rev': R(k).get('avg'), 'revG': r1(R(k).get('growth') * 100) if R(k).get('growth') is not None else None,
               'n': E(k).get('numberOfAnalysts')} for k in ('0q', '+1q', '0y', '+1y')}
    rec = (y.get('rec_summary') or {}).get('0', {}) if isinstance(y.get('rec_summary'), dict) else {}
    ud = y.get('updown') if isinstance(y.get('updown'), list) else []
    ed = y.get('earn_dates') if isinstance(y.get('earn_dates'), list) else []
    today = str(dt.datetime.now(ZoneInfo('America/New_York')).date())
    nxt = sorted((e for e in ed if e['date'][:10] >= today and e.get('Reported EPS') is None),
                 key=lambda e: e['date'], reverse=True)
    past = [e for e in ed if e['date'][:10] < today and e.get('Reported EPS') is not None][:4]
    # P/E at each fiscal year end (price that day / net income per share) -> own range
    return {
        'rev': rev_t, 'ni': ni_t, 'op': op_t, 'gp': gp_t, 'ocf': ocf_t, 'capex': capex_t, 'fcf': fcf_t, 'sbc': sbc_t,
        'int': int_t, 'cash': cash, 'debt': debt, 'mcap': mcap, 'ev': I.get('enterpriseValue'),
        'gm': r1(gp_t / rev_t * 100) if gp_t and rev_t else r1((I.get('grossMargins') or 0) * 100),
        'om': r1(op_t / rev_t * 100) if op_t is not None and rev_t else None,
        'nm': r1(ni_t / rev_t * 100) if ni_t is not None and rev_t else None,
        'fcfm': r1(fcf_t / rev_t * 100) if fcf_t is not None and rev_t else None,
        'cost1sale': r1((rev_t - op_t) / rev_t, 2) if op_t is not None and rev_t else None,
        'cost1profit': r1((rev_t - ni_t) / ni_t, 2) if ni_t and ni_t > 0 and rev_t else None,
        'pe': r1(I.get('trailingPE')), 'fpe': r1(I.get('forwardPE')), 'peg': r1(I.get('trailingPegRatio') or I.get('pegRatio'), 2),
        'ps': r1(I.get('priceToSalesTrailing12Months')), 'pfcf': r1(mcap / fcf_t) if mcap and fcf_t and fcf_t > 0 else None,
        'evebitda': r1(I.get('enterpriseToEbitda')), 'eps': I.get('trailingEps'), 'feps': I.get('forwardEps'),
        'de': r1((I.get('debtToEquity') or 0) / 100, 2) if I.get('debtToEquity') is not None else None,
        'cr': r1(I.get('currentRatio'), 2), 'divy': I.get('dividendYield'),
        'q': q, 'years': years, 'ar': ar, 'inv': inv, 'dil': dil,
        'est': est, 'target': {k: I.get(k) for k in ('targetMeanPrice', 'targetLowPrice', 'targetHighPrice', 'numberOfAnalystOpinions', 'recommendationKey')},
        'rec': {k: rec.get(k, 0) for k in ('strongBuy', 'buy', 'hold', 'sell', 'strongSell')},
        'updown': [{k: u.get(k) for k in ('date', 'Firm', 'ToGrade', 'FromGrade', 'Action', 'priceTargetAction', 'currentPriceTarget', 'priorPriceTarget')} for u in ud[:40]],
        'next': nxt[-1]['date'][:10] if nxt else None, 'nextEps': nxt[-1].get('EPS Estimate') if nxt else None,
        'surprises': [{'d': e['date'][:10], 'est': e.get('EPS Estimate'), 'act': e.get('Reported EPS'), 'sp': e.get('Surprise(%)')} for e in past],
        'lastQ': rq[-1][0] if rq else None,
    }


def reactions(y, x):
    """Past earnings: expected vs actual, and how the price moved afterwards."""
    ed = y.get('earn_dates') if isinstance(y.get('earn_dates'), list) else []
    d, o, c = x['d'], x['o'], x['c']
    move = lambda i, base: round((c[i] / base - 1) * 100, 1) if i < len(c) else None
    rows, nxt = [], None
    for e in sorted(ed, key=lambda e: e['date'], reverse=True):
        day = e['date'][:10]
        if e.get('Reported EPS') is None:
            if day >= d[-1]:
                nxt = earnings.schedule(e, y.get('info') or {})
            continue
        window = earnings.release_window(e['date'])
        after = window == 'after' if window in ('before', 'after') else None
        r = next((i for i, day_ in enumerate(d) if (day_ > day if after else day_ >= day)), None)
        row = {'d': day, 'after': after, 'est': e.get('EPS Estimate'), 'act': e.get('Reported EPS'), 'sp': e.get('Surprise(%)'),
               'gap': None, 'day': None, 'w': None, 'm': None}
        if r and after is not None:
            base = c[r - 1]
            row |= {'gap': round((o[r] / base - 1) * 100, 1), 'day': move(r, base), 'w': move(r + 4, base), 'm': move(r + 20, base)}
        if r is not None or day >= d[-1]:
            rows.append(row)
    return {'next': nxt, 'rows': rows[:8]}


def after_hours(y, x):
    """The price after the close, only if it is from the same day as the last daily bar."""
    I = y['info']
    p, at = I.get('postMarketPrice'), I.get('postMarketTime')
    if not (p and at) or str(dt.datetime.fromtimestamp(at, ZoneInfo('America/New_York')).date()) != x['d'][-1]:
        return None
    return {'p': round(p, 2), 'pct': round((p / x['c'][-1] - 1) * 100, 2)}


def leo_flags(C):
    """Automatic checks from the Leo Cui transcripts (thresholds are mine, not tested)."""
    F = []
    def add(key, ok, txt, why):
        F.append({'k': key, 'ok': ok, 'txt': txt, 'why': why})
    if C['ocf'] is not None and C['ni'] is not None:
        add('cash', C['ocf'] >= C['ni'], f"Operating cash {C['ocf']/1e9:.1f}B vs profit {C['ni']/1e9:.1f}B (last 12 months)",
            'Profit is not cash. Cash that keeps lagging profit is a warning.')
    if C['ocf'] is not None and C['capex'] is not None:
        add('capex', -C['capex'] <= C['ocf'], f"Capex {-C['capex']/1e9:.1f}B vs operating cash {C['ocf']/1e9:.1f}B",
            'Capex above operating cash means the company is borrowing or selling shares to build.')
    if C['ar'] and C['ar']['item'] is not None and C['ar']['rev'] is not None:
        add('ar', C['ar']['item'] <= C['ar']['rev'] + 10, f"Receivables {C['ar']['item']:+.0f}% vs revenue {C['ar']['rev']:+.0f}% (a year apart)",
            'Money owed growing much faster than sales: sales may be booked before cash comes in.')
    if C['inv'] and C['inv']['item'] is not None and C['inv']['rev'] is not None:
        add('inv', C['inv']['item'] <= C['inv']['rev'] + 10, f"Inventory {C['inv']['item']:+.0f}% vs revenue {C['inv']['rev']:+.0f}%",
            'Stock piling up faster than sales can mean weaker demand ahead.')
    if C['dil'] is not None:
        add('dil', C['dil'] <= 2, f"Share count {C['dil']:+.1f}% in the last year", 'New shares make each share own less of the company.')
    if C['sbc'] and C['rev']:
        s = C['sbc'] / C['rev'] * 100
        add('sbc', s <= 10, f"Stock pay {s:.1f}% of revenue", 'Stock pay is a real cost that "adjusted" profit leaves out.')
    if C['int'] and C['op'] and C['op'] > 0:
        s = C['int'] / C['op'] * 100
        add('int', s <= 30, f"Interest {s:.0f}% of operating profit", 'If interest grows faster than profit, the debt is winning.')
    if C['debt'] is not None and C['cash'] is not None:
        nd = C['debt'] - C['cash']
        yrs = nd / C['fcf'] if C['fcf'] and C['fcf'] > 0 else None
        add('debt', nd <= 0 or (yrs is not None and yrs <= 3), f"Net debt {nd/1e9:.1f}B" + (f" = {yrs:.1f} years of free cash" if yrs and nd > 0 else ''),
            'Can the business repay its debt from its own cash?')
    ys = [x for x in C['years'] if x.get('gm') is not None]
    if len(ys) >= 3:
        add('gm', not (ys[-1]['gm'] < ys[-2]['gm'] < ys[-3]['gm']), f"Gross margin {' → '.join(str(x['gm']) for x in ys[-3:])}%",
            'Margin falling two years in a row: pricing power may be slipping.')
    ys = [x for x in C['years'] if x.get('om') is not None]
    if len(ys) >= 3 and C['pe']:
        peak = ys[-1]['om'] >= max(x['om'] for x in ys)
        add('peak', not (peak and C['pe'] < 15), f"Operating margin {ys[-1]['om']}% ({'4-year high' if peak else 'not a high'}), P/E {C['pe']}",
            'A low P/E on record margins is not cheap: earnings may be at a peak.')
    return F


def puts(o, px):
    """One put per expiry (20-60 days), delta closest to 0.25."""
    best = {}
    for x in o.get('puts', []):
        b = best.get(x['exp'])
        if b is None or abs(x['delta'] + .25) < abs(b['delta'] + .25): best[x['exp']] = x
    return sorted(best.values(), key=lambda x: x['days'])[:5]


def swing(o):
    """The 60-105 day call and put with delta closest to 0.60."""
    s = o.get('swing')
    if not s: return None
    near = lambda rows: min(rows, key=lambda x: abs(abs(x['delta']) - .6), default=None)
    return {'exp': s['exp'], 'days': s['days'], 'call': near(s['calls']), 'put': near(s['puts'])}


def options(y, px):
    o = y.get('options', {})
    atm = o.get('atm', [])
    near = min(atm, key=lambda a: abs(a['days'] - 30)) if atm else None
    year = min(atm, key=lambda a: abs(a['days'] - 365)) if atm else None
    L = [x for x in o.get('leaps', []) if 0.70 <= x['delta'] <= 0.80 and x['days'] >= 300]
    # one per expiry: delta closest to 0.75, then the tightest spread
    best = {}
    for x in L:
        b = best.get(x['exp'])
        if b is None or abs(x['delta'] - .75) < abs(b['delta'] - .75): best[x['exp']] = x
    rows = sorted(best.values(), key=lambda x: x['days'])
    for x in rows:
        x['cost'] = round(x['mid'] * 100)
        x['sh_per_1k'] = round(x['delta'] * 100 / x['cost'] * 1000, 1) if x['cost'] else None
    return {'atm': atm, 'iv30': near['iv'] if near else None, 'iv1y': year['iv'] if year else None,
            'iv1yExp': year['exp'] if year else None, 'leaps': rows[:6], 'puts': puts(o, px), 'swing': swing(o)}


def build(t, y, x, spy, sec=None):
    o, h, l, c, v = x['o'], x['h'], x['l'], x['c'], x['v']
    N = len(c)
    atr = atr14(h, l, c)
    e8, e21, e200 = ema(c, 8), ema(c, 21), ema(c, 200)
    w200, nweeks = weekly_ema(x['d'], c, 200)
    s50 = sma(c, 50); vavg = [round(z) if z else None for z in sma(v, 50)]
    r = rsi14(c)
    fall, rise = trend_line(h, l, c, True), trend_line(h, l, c, False)
    st, dist = status(fall, h, l, c, N)
    zs = zones(h, l, c, atr)
    early = near_break(fall, zs, c, atr, N)
    flats = flat_breaks(h, l, c, atr)
    flat = best_break(flats) or (flats[-1] if flats else None)
    brk = best_break([line_break(fall, h, c), flat])     # the newest breakout still alive, line or flat
    log = [{'kind': b['kind'], 'level': b['level'], 'why': b['why'], 'd': x['d'][b['i']], 'end': x['d'][b['end']]}
           for b in failed_breaks(h, l, c, atr)]
    lost = support_break(h, l, c, v, vavg, atr)
    lost = lost and {k: lost[k] for k in ('stage', 'level', 'top', 'heavy')} | {
        'date': x['d'][lost['i']], 'conf': x['d'][lost['conf']] if lost['conf'] else None}
    drop10 = (max(c[-21:-1]) - c[-1]) / atr[-1]
    drop_pct = (1 - c[-1] / max(c[-21:-1])) * 100
    knife = (drop10 >= 4 or drop_pct >= 15) and c[-1] < e21[-1] and s50[-1] and c[-1] < s50[-1] and min(l[-3:]) <= min(l[-10:])
    group = 'breakout' if brk and N - 1 - brk['i'] <= CONFIRM_DAYS else 'knife' if knife else 'setting' if st == 'setting_up' else 'none'
    # stretch: % from the 21 EMA now vs this ticker's own last 2 years
    hist = sorted(abs(c[i] / e21[i] - 1) * 100 for i in range(N - 500, N) if e21[i])
    s_now = (c[-1] / e21[-1] - 1) * 100
    p90 = hist[int(len(hist) * .9)]; p97 = hist[int(len(hist) * .97)]
    stretch = {'now': round(s_now, 1), 'p90': round(p90, 1), 'p97': round(p97, 1),
               'pctile': round(sum(1 for z in hist if z <= abs(s_now)) / len(hist) * 100)}
    divs = divergence(h, l, c, r)
    tl = tails(o, h, l, c, v, vavg, N - KEEP)
    lo52, hi52 = min(l[-250:]), max(h[-250:])
    b = beta(x, spy) if t != 'SPY' else 1.0
    out_x = {k: x[k][-KEEP:] for k in x}
    cut = N - len(out_x['c'])
    sh = lambda L: None if L is None else {k: (round(vv, 2) if isinstance(vv, float) else vv - cut if k in ('A', 'B', 'brk') and vv is not None else vv)
                                         for k, vv in L.items()} | {'slope': round(L['slope'], 4), 'a': round(L['a'], 2)}
    for z in zs: z['first'] -= cut
    etf = t in ETF or y['info'].get('quoteType') == 'ETF'
    C = None if etf else company(y, c[-1])
    pats = extra.candles(o, h, l, c, atr)
    bo = extra.breakout(fall, o, h, l, c, v, vavg, atr)
    ck = extra.clues(h, l, c, v, o, vavg, e8, e21, zs, divs, tl, pats, atr)
    ch = extra.patterns(h, l, c, atr)
    gp = extra.gaps(h, l, c, atr)
    fb = extra.fib(h, l, c)
    wk = extra.weekly(x['d'], o, h, l, c)
    pe = None if etf else extra.pe_history(x['d'], c, y['info'], C['years'], sec)
    shift = lambda b: b and b | {k: None if b[k] is None else b[k] - cut for k in ('i', 'conf', 'end')} | extra.volume(b['i'], v, vavg)
    if bo:
        bo = bo | {'i': bo['i'] - cut, 'retest': None if bo['retest'] is None else bo['retest'] - cut,
                   'conf': (line_break(fall, h, c)['conf'] or cut) - cut or None}
    for p in ch:
        p['pts'] = [[i - cut, round(v_, 2)] for i, v_ in p['pts']]
    if fb:
        fb = fb | {'a': fb['a'] - cut, 'b': fb['b'] - cut}
    return {**out_x, 'earn': None if etf else reactions(y, x), 'news': y.get('news') or [], 'ext': after_hours(y, x), 'name': y['info'].get('longName') or y['info'].get('shortName') or t, 'etf': etf,
            'e8': e8[-KEEP:], 'e21': e21[-KEEP:], 'e200': e200[-KEEP:], 'w200': w200[-KEEP:], 'nweeks': nweeks, 'vavg': vavg[-KEEP:], 'rsi': r[-KEEP:],
            'atr': round(atr[-1], 2), 'fall': sh(fall), 'rise': sh(rise), 'status': st, 'dist': None if dist is None else round(dist, 2),
            'zones': zs, 'early': early, 'flat': shift(flat), 'brk': shift(brk), 'supBreak': lost, 'brkLog': log, 'group': group, 'knife': bool(knife), 'dropPct': round(drop_pct, 1),
            'stretch': stretch, 'divs': [{'kind': q['kind'], 'a': q['a'] - cut, 'b': q['b'] - cut} for q in divs],
            'tails': [{'i': q['i'] - cut, 'k': q['k']} for q in tl if q['i'] - cut >= 0],
            'lo52': lo52, 'hi52': hi52, 'pos52': round((c[-1] - lo52) / (hi52 - lo52), 2), 'beta': round(b, 2),
            'perf3': round((c[-1] / c[-64] - 1) * 100, 1), 'spy3': round((spy['c'][-1] / spy['c'][-64] - 1) * 100, 1),
            'candles': [p | {'i': p['i'] - cut} for p in pats if p['i'] >= cut], 'bo': bo, 'clues': ck, 'patterns': ch,
            'gaps': [g | {'i': g['i'] - cut} for g in gp], 'fib': fb, 'weekly': wk, 'peHist': pe, 'sec': sec,
            'sector': y['info'].get('sector'), 'co': C, 'flags': leo_flags(C) if C else [], 'opt': options(y, c[-1]), 'fetched': y['fetched']}
