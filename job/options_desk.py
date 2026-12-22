"""Options desk: the whole options routine run on one stock, every night.

Idea (direction + reason) -> IV level -> strategy -> contract -> earnings -> liquidity -> market ->
size and exits. Rules are common options practice written in our own words. It is a process,
not a tested edge: the paper log measures it. Option quotes stay in memory; only the picks are saved.
"""
import datetime as dt
import math

import cautions
import hour_chart
from rules import CONFIRM_DAYS, LIVE

RATE = 0.04
SELL = (30, 45, 38, 21)        # selling premium: days min, max, aim, shortest allowed when dodging earnings
BUY = (60, 90, 75, 45)         # buying: days min, max, aim, shortest allowed when dodging earnings
MIN_OI = 500
MAX_SPREAD = 0.10              # bid-ask gap as a share of the mid price
CHEAP, DEAR = 25, 50           # IV rank bands


def ncdf(x):
    return 0.5 * (1 + math.erf(x / math.sqrt(2)))


def delta(spot, strike, days, iv, call):
    if not (spot and strike and days > 0 and iv and iv > 0):
        return None
    t = days / 365
    d1 = (math.log(spot / strike) + (RATE + iv * iv / 2) * t) / (iv * math.sqrt(t))
    return ncdf(d1) if call else ncdf(d1) - 1


def chance_above(spot, level, days, iv):
    """Rough chance the stock ends above `level` at expiry (lognormal, IV as the spread of outcomes)."""
    if level <= 0:
        return 1.0
    t = days / 365
    d2 = (math.log(spot / level) + (RATE - iv * iv / 2) * t) / (iv * math.sqrt(t))
    return ncdf(d2)


NOT_STOCKS = {'TLT', 'GLD', 'IEF', 'SHY', 'SLV', 'BND', 'AGG'}


# ---------- 1. direction and the level that proves the idea wrong ----------

def daily_trend(c):
    if len(c) < 200:
        return None
    a50, a200 = sum(c[-50:]) / 50, sum(c[-200:]) / 200
    return 'Up' if c[-1] > a50 and c[-1] > a200 else 'Down' if c[-1] < a50 and c[-1] < a200 else 'Mixed'


def levels(d):
    """Nearest support below and resistance above, from daily then weekly zones."""
    px = d['c'][-1]
    zones = list(d.get('zones') or []) + list((d.get('weekly') or {}).get('zones') or [])
    below = [z for z in zones if z['hi'] < px]
    above = [z for z in zones if z['lo'] > px]
    sup = max(below, key=lambda z: z['hi'], default=None)
    res = min(above, key=lambda z: z['lo'], default=None)
    return sup, res


def direction(d):
    c, h, l = d['c'], d['h'], d['l']
    px = c[-1]
    week = ((d.get('weekly') or {}).get('momentum') or '').lower()
    day = daily_trend(c)
    sup, res = levels(d)
    hi40, lo40 = max(h[-40:]), min(l[-40:])
    width = (hi40 - lo40) / px
    out = {'week': week or None, 'day': day, 'support': sup and sup['lo'], 'resistance': res and res['hi']}
    if d.get('knife'):
        return dict(out, bucket="Don't know", why='Falling fast (falling knife): wait for it to settle')
    if week == 'up' and day == 'Up':
        wrong = sup['lo'] if sup else min(l[-20:])
        return dict(out, bucket='Up', wrong=round(wrong, 2), why='Weekly and daily trend up')
    if week == 'down' and day == 'Down':
        wrong = res['hi'] if res else max(h[-20:])
        return dict(out, bucket='Down', wrong=round(wrong, 2), why='Weekly and daily trend down')
    atr = d.get('atr') or 0
    if width <= max(0.10, 5 * atr / px):
        return dict(out, bucket='Range', lo=round(lo40, 2), hi=round(hi40, 2),
                    why=f'Held between ${lo40:,.2f} and ${hi40:,.2f} for 40 days')
    b = d.get('brk') or {}
    if b.get('stage') in LIVE and 0 <= len(c) - 1 - b['i'] <= CONFIRM_DAYS and px > b['level']:
        # Not proven: practice only, half the risk, never "Setup ready" (see build). A close back under the level ends it.
        return dict(out, bucket='Up', early=True, wrong=b['level'],
                    why=f"Broke out, {'daily' if week == 'up' else 'weekly'} trend not up yet")
    return dict(out, bucket="Don't know", why=f'Weekly trend {week or "unclear"}, daily {(day or "unclear").lower()}: they disagree')


# ---------- 2. the reason: facts from the data we already have ----------

def facts(d, today):
    """Each fact: text and lean (+1 bullish, -1 bearish, 0 information only)."""
    out = []
    c, l, v, va = d['c'], d['l'], d['v'], d.get('vavg') or []
    px, n = c[-1], len(c)
    add = lambda text, lean: out.append({'t': text, 'lean': lean})
    if d.get('e200') and d['e200'][-1]:
        add(f"{'Above' if px > d['e200'][-1] else 'Below'} its 200-day average (${d['e200'][-1]:,.2f})",
            1 if px > d['e200'][-1] else -1)
    if n >= 221:
        now200, was200 = sum(c[-200:]) / 200, sum(c[-220:-20]) / 200
        if abs(now200 / was200 - 1) >= 0.005:
            add(f"200-day average is {'rising' if now200 > was200 else 'falling'}", 1 if now200 > was200 else -1)
    sup, res = levels(d)
    if sup and min(l[-5:]) <= sup['hi'] * 1.02 and px > sup['hi']:
        add(f"Held support near ${sup['hi']:,.2f} this week", 1)
    for wall, word in ((sup, 'Support'), (res, 'Resistance')):
        if not wall:
            continue
        near = d.get('atr') or 0
        lines = [name for name, v in (('200-day average', (d.get('e200') or [None])[-1]), ('200-week average', (d.get('w200') or [None])[-1]))
                 if v and wall['lo'] - near <= v <= wall['hi'] + near]
        if lines:
            add(f"{word} ${wall['lo']:,.2f}–${wall['hi']:,.2f} sits with the {' and the '.join(lines)}: a stronger wall", 0)
        if (wall.get('n') or 0) >= 5:
            add(f"{word} near ${wall['hi' if word == 'Support' else 'lo']:,.2f} was tested {wall['n']} times: each test can weaken it", 0)
    for p in d.get('peers') or []:
        add(f"{p['t']} (same sector) " + (f"reported and moved {p['move']:+.0f}%" if p.get('move') is not None else f"reports {p['d']}")
            + ': it can move this stock too', 0)
    if d.get('group') == 'breakout':
        b = d.get('brk') or {}
        if b.get('kind') == 'flat':                     # information only: it must not make a normal setup easier to pass
            add(f"Broke above resistance ${b['level']:,.2f}", 0)
        if b.get('kind') != 'flat' or d.get('status') in ('breakout', 'confirmed'):
            add('Broke above its falling trendline', 1)
    if d.get('status') == 'failed':
        add('Trendline breakout failed', -1)
    if va:
        for i in range(max(1, n - 3), n):
            ratio = v[i] / va[i] if va[i] else 0
            if ratio >= 1.5:
                up = c[i] > c[i - 1]
                add(f"Volume {ratio:.1f}× normal on a{'n up' if up else ' down'} day", 1 if up else -1)
                break
    smc = d.get('smc') or {}
    last = smc.get('last') or {}
    if (smc.get('asof')==str(today) and last.get('day') in d['d'][-10:]
            and last.get('kind')=='BOS' and last.get('bias') in (-1,1)):
        add(f"SMC structure broke {'up' if last['bias']==1 else 'down'} on {last['day']}", last['bias'])
    for x in d.get('divs') or []:
        if 0 <= n - 1 - (x['b'] + 5) < 20:
            add(f"RSI {'bullish' if x['kind'] == 'Bull' else 'bearish'} divergence", 1 if x['kind'] == 'Bull' else -1)
            break
    # A few candles worth knowing: a turn candle counts only at a level (support for bullish, resistance for bearish)
    for x in reversed(d.get('candles') or []):
        ago = n - 1 - x['i']
        if ago > 2 or not x.get('d'):
            continue
        when = 'today' if ago == 0 else f'{ago} day{"s" * (ago > 1)} ago'
        near_sup = sup and x['d'] > 0 and l[x['i']] <= sup['hi'] * 1.02
        near_res = res and x['d'] < 0 and d['h'][x['i']] >= res['lo'] * 0.98
        if near_sup or near_res:
            lvl = sup['hi'] if near_sup else res['lo']
            add(f"{x['k']} at {'support' if near_sup else 'resistance'} ${lvl:,.2f} ({when})", x['d'])
        else:
            add(f"{x['k']} ({when}), not at a level", 0)
        break
    # Popular chart formations: a finished break counts, a forming one is information only
    for p in d.get('patterns') or []:
        lean = 1 if p.get('bias') == 'bull' else -1 if p.get('bias') == 'bear' else 0
        if p.get('status') == 'broke out':
            add(f"{p['name']} broke out (level ${p['level']:,.2f})", lean)
        else:
            add(f"{p['name']} forming: {p.get('note') or 'no break yet'}", 0)
    # RSI basics: above 50 buyers lead, below 50 sellers; 70+ / 30- = stretched, don't chase
    rs = [x for x in d.get('rsi') or [] if x is not None]
    if rs:
        r = rs[-1]
        if r >= 70 or r <= 30:
            add(f"RSI {r:.0f}: stretched {'up' if r >= 70 else 'down'}, wait for a pullback instead of chasing", 0)
        else:
            add(f"RSI {r:.0f} ({'above' if r > 50 else 'below'} 50)", 1 if r > 50 else -1)
    if d.get('e8') and d.get('e21'):
        add('8-day average above the 21-day' if d['e8'][-1] > d['e21'][-1] else '8-day average below the 21-day',
            1 if d['e8'][-1] > d['e21'][-1] else -1)
    pos = d.get('pos52')
    if pos is not None and pos >= 0.9:
        add('Near its 1-year high', 1)
    elif pos is not None and pos <= 0.1:
        add('Near its 1-year low', -1)
    if d.get('perf3') is not None and d.get('spy3') is not None:
        gap = d['perf3'] - d['spy3']
        if abs(gap) >= 5:
            add(f"{'Beat' if gap > 0 else 'Lagged'} SPY by {abs(gap):.0f}% over 3 months", 1 if gap > 0 else -1)
    for m in d.get('market') or []:
        if m['k'] not in ('SPY', 'QQQ') and m.get('t') in ('Up', 'Down'):
            add(f"Its sector ({m['k']}) is trending {m['t'].lower()}", 1 if m['t'] == 'Up' else -1)
    co = d.get('co') or {}
    rows = [r for r in (d.get('earn') or {}).get('rows', []) if r.get('act') is not None and r.get('est') is not None][:5]
    if len(rows) >= 4:
        beats = sum(r['act'] > r['est'] for r in rows)
        if beats >= 4 or beats <= 1:
            add(f'Beat profit estimates in {beats} of the last {len(rows)} reports', 1 if beats >= 4 else -1)
    q = (co.get('q') or [{}])[-1]
    if q.get('yoy') is not None and (q['yoy'] >= 15 or q['yoy'] < 0):
        add(f"Sales {'up' if q['yoy'] >= 0 else 'down'} {abs(q['yoy']):.0f}% from a year ago", 1 if q['yoy'] >= 15 else -1)
    tgt = (co.get('target') or {}).get('targetMeanPrice')
    if tgt and px:
        room = tgt / px - 1
        if room >= 0.15 or room <= -0.05:
            add(f'Analysts’ average target ${tgt:,.0f} ({room:+.0%})', 1 if room > 0 else -1)
    since = str(today - dt.timedelta(days=30))
    acts = [a for a in co.get('updown') or [] if a.get('date', '') >= since]
    ups = sum(a.get('Action') == 'up' for a in acts)
    downs = sum(a.get('Action') == 'down' for a in acts)
    if ups + downs >= 2 and ups != downs:
        add(f'{ups} analyst upgrades and {downs} downgrades in 30 days', 1 if ups > downs else -1)
    nxt = ((d.get('earn') or {}).get('next') or {}).get('d')
    if nxt:
        days = (dt.date.fromisoformat(nxt) - today).days
        if 0 <= days <= 45:
            moves = [abs(r['day']) for r in rows if r.get('day') is not None]
            avg = f', it moved {sum(moves) / len(moves):.0f}% on average the day after the last {len(moves)}' if moves else ''
            add(f'Earnings in {days} days ({nxt}){avg}', 0)
    recent = [x for x in d.get('news') or [] if x.get('at', '')[:10] >= str(today - dt.timedelta(days=3))]
    if recent:
        add(f"{len(recent)} news stories in 3 days. Latest: “{recent[0]['t']}”", 0)
    return out


def reason(bucket, info, fs, iv_rank):
    if bucket == 'Range':
        loud = [f for f in fs if f['t'].startswith('Volume') or f['t'].startswith('Broke')]
        support = [info['why']] + (['Options are expensive (good for selling a range)'] if (iv_rank or 0) > DEAR else [])
        ok = not loud
        return ok, f"Range: {'; '.join(support)}", support, [f['t'] for f in loud]
    lean = 1 if bucket == 'Up' else -1
    pro = [f['t'] for f in fs if f['lean'] == lean]
    con = [f['t'] for f in fs if f['lean'] == -lean]
    ok = len(pro) >= 3 and len(pro) > len(con)
    return ok, f"{bucket}: {info['why']}; " + '; '.join(pro[:3]), pro, con


# ---------- 3-5. strategy and contracts from today's option board ----------

def quote(row, exp, days, spot, call):
    strike, bid, ask, iv, oi, vol, *traded = row
    if not (bid and ask and ask >= bid > 0):
        return None
    mid = (bid + ask) / 2
    return {'type': 'C' if call else 'P', 'strike': strike, 'exp': exp, 'days': days, 'bid': bid, 'ask': ask,
            'mid': round(mid, 2), **({'traded':traded[0]} if traded else {}), 'iv': iv, 'oi': oi or 0, 'vol': vol or 0,
            'delta': delta(spot, strike, days, iv, call), 'gap': (ask - bid) / mid}


def atm_iv(b, spot):
    ivs = []
    for key in ('calls', 'puts'):
        rows = [r for r in b[key] if r[3]]
        if rows:
            ivs.append(min(rows, key=lambda r: abs(r[0] - spot))[3])
    ivs = [x for x in ivs if 0.01 < x < 5]
    return sum(ivs) / len(ivs) if ivs else None


def depth(b):
    """Open contracts near the money: busy (often monthly) expiries trade at fairer prices."""
    rows = b['calls'] + b['puts']
    mid = sorted(r[0] for r in rows)[len(rows) // 2] if rows else 0
    return sum(r[4] or 0 for r in rows if mid and abs(r[0] / mid - 1) <= 0.1)


def expiry(board, window, before):
    lo, hi, aim, floor = window
    ok = [b for b in board if lo <= b['days'] <= hi]
    pick = max(ok, key=lambda b: (depth(b), -abs(b['days'] - aim)), default=None)
    if pick and before and pick['exp'] >= before:
        dodge = [b for b in board if floor <= b['days'] <= hi and b['exp'] < before]
        return max(dodge, key=lambda b: (depth(b), b['days']), default=None) or dict(pick, earnings=True)
    return pick


def chain(b, spot, call):
    return [q for q in (quote(r, b['exp'], b['days'], spot, call) for r in b['calls' if call else 'puts']) if q and q['delta'] is not None]


def nearest(qs, strike):
    return min(qs, key=lambda q: abs(q['strike'] - strike), default=None)


def vertical(name, buy, sell, credit, spot, iv):
    """Two legs, same expiry. Money per contract (100 shares)."""
    width = abs(buy['strike'] - sell['strike'])
    net = sell['mid'] - buy['mid'] if credit else buy['mid'] - sell['mid']
    if net <= 0 or net >= width:
        return None
    bull = name.startswith('Bull')
    if credit:
        be = sell['strike'] - net if bull else sell['strike'] + net
        mx, loss = net * 100, (width - net) * 100
    else:
        be = buy['strike'] + net if bull else buy['strike'] - net
        mx, loss = (width - net) * 100, net * 100
    p = chance_above(spot, be, buy['days'], iv)
    return {'name': name, 'legs': [dict(buy, side=1), dict(sell, side=-1)], 'credit': credit,
            'net': round(net, 2), 'maxProfit': round(mx), 'maxLoss': round(loss), 'be': [round(be, 2)],
            'chance': round(p if bull else 1 - p, 2), 'cash': round(loss), 'exp': buy['exp'], 'days': buy['days']}


def single(name, q, spot, iv):
    call = q['type'] == 'C'
    be = q['strike'] + q['mid'] if call else q['strike'] - q['mid']
    p = chance_above(spot, be, q['days'], iv)
    return {'name': name, 'legs': [dict(q, side=1)], 'credit': False, 'net': q['mid'],
            'maxProfit': None if call else round((q['strike'] - q['mid']) * 100), 'maxLoss': round(q['mid'] * 100),
            'be': [round(be, 2)], 'chance': round(p if call else 1 - p, 2), 'cash': round(q['mid'] * 100),
            'exp': q['exp'], 'days': q['days']}


def in_band(qs, lo, hi, aim):
    band = [q for q in qs if lo <= abs(q['delta']) <= hi]
    return sorted(band, key=lambda q: (q['oi'] < MIN_OI, abs(abs(q['delta']) - aim)))   # liquid strikes first


def fit(options, cost, budget):
    """Widest choice whose money at risk fits the budget; else the narrowest one."""
    ok = [o for o in options if cost(o) is not None and cost(o) <= budget]
    easy = [o for o in ok if liquid(o['legs'])]
    return easy[-1] if easy else ok[-1] if ok else (options[0] if options else None)


def liquid(legs):
    return all(q['oi'] >= MIN_OI and (q['gap'] <= MAX_SPREAD + 1e-9 or q['ask'] - q['bid'] <= 0.05) for q in legs)


def butterfly(b, spot, info):
    """A range candidate with equal wings, two short calls and both range edges inside break-even."""
    calls = chain(b,spot,True)
    middle = nearest(calls,(info['lo']+info['hi'])/2)
    iv = atm_iv(b,spot)
    if not middle or not iv:
        return
    center = middle['strike']
    for low in sorted((q for q in calls if spot*.85 <= q['strike'] < center), key=lambda x:-x['strike']):
        width = center-low['strike']
        high = nearest(calls,center+width)
        if abs(high['strike']-center-width) > 1e-6:
            continue
        legs = [dict(low,side=1),dict(middle,side=-1),dict(middle,side=-1),dict(high,side=1)]
        net = round(sum(l['side']*l['mid'] for l in legs),2)
        left,right = low['strike']+net,high['strike']-net
        if 0 < net < width and left <= info['lo'] and right >= info['hi'] and liquid(legs):
            p = chance_above(spot,left,b['days'],iv)-chance_above(spot,right,b['days'],iv)
            return {'name':'Call butterfly','legs':legs,'credit':False,'net':net,'maxProfit':round((width-net)*100,2),
                    'maxLoss':round(net*100,2),'be':[round(left,2),round(right,2)],'cash':round(net*100,2),
                    'chance':round(p,2),'days':b['days'],'exp':b['exp'],'earnings':bool(b.get('earnings'))}


def comparisons(board, spot):
    """Keep only selected midpoints for what-if studies. Never send a study to the paper log."""
    near, far = expiry(board, SELL, None), expiry(board, BUY, None)
    long = min((b for b in board if b['days'] >= 365),key=lambda b:abs(b['days']-540),default=None)
    rows = []
    def add(name,*items):
        if not all(q for q,n in items) or not liquid([q for q,n in items]):
            return
        keys = {(q['type'],q['strike'],q['exp']) for q,_ in items}
        if len(keys)!=len(items):
            return
        rows.append({'name':name,'legs':[{'n':n,'put':q['type']=='P','strike':q['strike'],
                       'premium':q['mid'],'exp':q['exp']} for q,n in items]})
    def at(b,call,k):
        return nearest(chain(b,spot,call),k) if b else None
    short = at(near,True,spot)
    add('Cash-secured put',(at(near,False,spot*.95),-1))
    add('Covered call',(at(near,True,spot*1.05),-1))
    add('LEAPS call',(at(long,True,spot*.85),1))
    if far:
        c = at(far,True,spot)
        p = at(far,False,c['strike']) if c else None
        if c and p and c['strike']==p['strike']:
            add('Long straddle',(c,1),(p,1))
        pc,cc = at(far,False,spot*.95),at(far,True,spot*1.05)
        if pc and cc and pc['strike']<cc['strike']:
            add('Long strangle',(pc,1),(cc,1))
            add('Collar',(pc,1),(cc,-1))
        add('Protective put',(pc,1))
        if short:
            later = at(far,True,short['strike'])
            if later and short['strike']==later['strike']:
                add('Calendar spread',(short,-1),(later,1))
            lower = at(long or far,True,spot*.90)
            if lower and lower['strike']<short['strike']:
                add('Diagonal spread',(lower,1),(short,-1))
    return rows


def at_edge(info, name):
    """In a range, sell puts only near the bottom and calls only near the top."""
    lo, hi, px = info.get('lo'), info.get('hi'), info.get('px')
    if not (lo and hi and px and hi > lo):
        return False
    place = (px - lo) / (hi - lo)
    return place <= 0.4 if name.startswith('Bull') else place >= 0.6


def credit_vertical(name, b, spot, wrong, budget, notes):
    """Sell the 0.15-0.30 delta option past the level, buy a farther one for protection."""
    call = name == 'Bear call spread'
    width = spot * 0.025
    iv = atm_iv(b, spot) or 0.3
    qs = chain(b, spot, call)
    band = in_band(qs, 0.15, 0.30, 0.25)
    safe = [q for q in band if wrong is None or (q['strike'] >= wrong if call else q['strike'] <= wrong)]
    if band and not safe:
        notes.append(f"No short {'call' if call else 'put'} past ${wrong:,.2f} in the 0.15–0.30 delta range")
    if not safe:
        return None
    short = safe[0]
    far = sorted([q for q in qs if (q['strike'] > short['strike'] if call else q['strike'] < short['strike'])
                  and abs(q['strike'] - short['strike']) <= 2 * width], key=lambda q: abs(q['strike'] - short['strike']))
    made = [t for t in (vertical(name, w, short, True, spot, iv) for w in far) if t]
    t = fit(made, lambda t: t['maxLoss'], budget)
    return t and dict(t, earnings=bool(b.get('earnings')))


def iron_butterfly(b, spot, info, budget):
    """Sell the call and put at the middle price, buy equal wings; both break-evens must sit outside the range."""
    calls, puts = ({q['strike']: q for q in chain(b, spot, c)} for c in (True, False))
    both = [k for k in calls if k in puts and abs(k / spot - 1) <= 0.025]
    iv = atm_iv(b, spot)
    if not both or not iv:
        return None
    k = min(both, key=lambda s: abs(s - (info['lo'] + info['hi']) / 2))
    found = []
    for lp in sorted((q for x, q in puts.items() if x < k), key=lambda q: -q['strike']):
        lc = calls.get(2 * k - lp['strike'])
        if not lc:
            continue
        width, legs = k - lp['strike'], [dict(lp, side=1), dict(puts[k], side=-1), dict(calls[k], side=-1), dict(lc, side=1)]
        net = round(-sum(q['side'] * q['mid'] for q in legs), 2)
        if 0 < net < width and k - net <= info['lo'] and k + net >= info['hi'] and liquid(legs):
            p = chance_above(spot, k - net, b['days'], iv) - chance_above(spot, k + net, b['days'], iv)
            found.append({'name': 'Iron butterfly', 'legs': legs, 'credit': True, 'net': net, 'maxProfit': round(net * 100),
                          'maxLoss': round((width - net) * 100), 'be': [round(k - net, 2), round(k + net, 2)],
                          'chance': round(p, 2), 'cash': round((width - net) * 100), 'exp': b['exp'], 'days': b['days'],
                          'earnings': bool(b.get('earnings'))})
    return fit(found, lambda t: t['maxLoss'], budget)


def trades(bucket, info, board, spot, earnings, budget=200):
    """Up to 3 choices for the idea, plus notes on anything that blocked a choice."""
    out, notes = [], []
    width = spot * 0.025
    sb, bb = expiry(board, SELL, earnings), expiry(board, BUY, earnings)
    if bucket in ('Up', 'Down') and sb:             # down: sell calls above the level; up: sell puts below it
        t = credit_vertical('Bear call spread' if bucket == 'Down' else 'Bull put spread', sb, spot, info.get('wrong'), budget, notes)
        if t:
            out.append(t)
    if bucket in ('Up', 'Down') and bb:
        iv = atm_iv(bb, spot) or 0.3
        call = bucket == 'Up'
        qs = chain(bb, spot, call)
        band = in_band(qs, 0.50, 0.70, 0.60)
        if band:
            long = band[0]
            out.append(dict(single('Long call' if call else 'Long put', long, spot, iv), earnings=bool(bb.get('earnings'))))
            em = spot * iv * math.sqrt(bb['days'] / 365)
            aim = (info.get('resistance') or spot + em) if call else (info.get('support') or spot - em)
            far = sorted([q for q in qs if (long['strike'] < q['strike'] <= max(aim, long['strike'] + width) if call
                                            else min(aim, long['strike'] - width) <= q['strike'] < long['strike'])],
                         key=lambda q: abs(q['strike'] - long['strike']))
            made = [t for t in (vertical('Bull call spread' if call else 'Bear put spread', long, c, False, spot, iv) for c in far) if t]
            t = fit(made, lambda t: t['maxLoss'], budget)
            if t:
                out.append(dict(t, earnings=bool(bb.get('earnings'))))
    if bucket == 'Range' and bb:
        fly = butterfly(bb,spot,info)
        if fly:
            out.append(fly)
    if bucket == 'Range' and sb:
        for name, level in (('Bull put spread', info['lo']), ('Bear call spread', info['hi'])):
            t = at_edge(info, name) and credit_vertical(name, sb, spot, level, budget, [])
            if t:
                out.append(t)
        t = iron_butterfly(sb, spot, info, budget)
        if t:
            out.append(t)
        iv = atm_iv(sb, spot) or 0.3
        em = spot * iv * math.sqrt(sb['days'] / 365)
        puts, calls = chain(sb, spot, False), chain(sb, spot, True)
        sp = [q for q in in_band(puts, 0.15, 0.30, 0.2) if q['strike'] <= min(spot - em, info['lo'])]
        sc = [q for q in in_band(calls, 0.15, 0.30, 0.2) if q['strike'] >= max(spot + em, info['hi'])]
        if not (sp and sc):
            notes.append('No short strikes outside both the expected move and the range edges')
        else:
            lp = nearest([q for q in puts if q['strike'] < sp[0]['strike']], sp[0]['strike'] - width)
            lc = nearest([q for q in calls if q['strike'] > sc[0]['strike']], sc[0]['strike'] + width)
            if lp and lc:
                credit = sp[0]['mid'] + sc[0]['mid'] - lp['mid'] - lc['mid']
                w = max(sp[0]['strike'] - lp['strike'], lc['strike'] - sc[0]['strike'])
                if 0 < credit < w:
                    lo_be, hi_be = sp[0]['strike'] - credit, sc[0]['strike'] + credit
                    p = chance_above(spot, lo_be, sb['days'], iv) - chance_above(spot, hi_be, sb['days'], iv)
                    out.append({'name': 'Iron condor', 'credit': True, 'net': round(credit, 2),
                                'legs': [dict(lp, side=1), dict(sp[0], side=-1), dict(sc[0], side=-1), dict(lc, side=1)],
                                'maxProfit': round(credit * 100), 'maxLoss': round((w - credit) * 100),
                                'be': [round(lo_be, 2), round(hi_be, 2)], 'chance': round(p, 2),
                                'cash': round((w - credit) * 100), 'exp': sb['exp'], 'days': sb['days'],
                                'earnings': bool(sb.get('earnings'))})
    return out, notes


def label(choices):
    if not choices:
        return choices
    best = max(choices, key=lambda t: t['chance'])
    big = max(choices, key=lambda t: float('inf') if t['maxProfit'] is None else t['maxProfit'])
    small = min(choices, key=lambda t: t['maxLoss'])
    for t in choices:
        t['tags'] = [k for k, x in (('Best chance', best), ('Biggest upside', big), ('Smallest loss', small)) if t is x]
    return choices


def pick(bucket, iv_rank, choices):
    """Strategy map: expensive options -> sell premium, otherwise buy, defined risk first."""
    want = {('Up', True): 'Bull put spread', ('Up', False): 'Bull call spread',
            ('Down', True): 'Bear call spread', ('Down', False): 'Bear put spread',
            ('Range', True): 'Iron condor'}.get((bucket, (iv_rank or 0) > DEAR))
    if iv_rank is not None and iv_rank < CHEAP:
        fallback = {'Up':'Long call','Down':'Long put','Range':'Call butterfly'}.get(bucket)
        if not any(t['name']==want for t in choices) and any(t['name']==fallback for t in choices):
            want = fallback
    return next((t for t in choices if t['name'] == want), None), want


def exits(t, today):
    import selection
    name = t['name']
    good,bad,left = selection.exit_rule(name,t['credit'],t['net'],t['legs'])
    review = dt.date.fromisoformat(t['exp']) - dt.timedelta(days=left)
    if name in selection.GUIDE:
        mode = 'buyback' if t['credit'] else 'value'
        return dict(profit=f"Review {mode} at ${good:,.2f}", loss=f"Review {mode} at ${bad:,.2f}",
                    time=f"Review by {review} ({left} days left)", review=str(review),
                    guide=selection.GUIDE[name], target=round(good,2), stop=round(bad,2))
    return dict(core_exits(t,today),review=str(review),target=round(good,2),stop=round(bad,2))


def core_exits(t, today):
    end = dt.date.fromisoformat(t['exp'])
    if t['name'].startswith('Long'):
        stop = end - dt.timedelta(days=30)
        return {'profit': f"Sell at ${t['net'] * 1.75:,.2f} (+75%) or at your target price",
                'loss': f"Sell if it falls to ${t['net'] / 2:,.2f} (half the cost) or the level breaks",
                'time': f'Close by {stop} (30 days left)'}
    stop = end - dt.timedelta(days=21)
    if t['credit']:
        return {'profit': f"Buy back at ${t['net'] / 2:,.2f} (keep half the credit)",
                'loss': f"Buy back if it costs ${t['net'] * 2:,.2f} (2× the credit) or the level breaks",
                'time': f'Close by {stop} (21 days left)'}
    width = abs(t['legs'][0]['strike'] - t['legs'][1]['strike'])
    return {'profit': f"Sell at ${t['net'] + (width - t['net']) * 0.5:,.2f} (half the most it can make)",
            'loss': f"Sell if it falls to ${t['net'] / 2:,.2f} (half the cost) or the level breaks",
            'time': f'Close by {stop} (21 days left)'}


EXAMPLES = {'Bull put spread': 'ch4', 'Bear call spread': 'ch4', 'Bull call spread': 'ch4', 'Bear put spread': 'ch4',
            'Iron condor': 'ch4', 'Iron butterfly': 'ch4', 'Long call': 'ch2', 'Long put': 'ch2'}


# ---------- the whole routine ----------

VIEWS = ('Up', 'Down', 'Range', "Don't know")


def own_view(d, info, view):
    """The user's own direction replaces the app's read; the 'wrong' level follows the new side."""
    early = info.get('early')                          # an early read is not the app's full "Up": the user's own view replaces it
    if view not in VIEWS or (view == info['bucket'] and not early):
        return info
    read = 'Early up' if early else info['bucket']
    h, l = d['h'], d['l']
    out = {k: info.get(k) for k in ('week', 'day', 'support', 'resistance')}
    out.update(bucket=view, app=read, why=f"Your view: {view} (the app read {read}: {info['why']})")
    if view == 'Up':
        out['wrong'] = round(info.get('support') or min(l[-20:]), 2)
    elif view == 'Down':
        out['wrong'] = round(info.get('resistance') or max(h[-20:]), 2)
    elif view == 'Range':
        out.update(lo=round(min(l[-40:]), 2), hi=round(max(h[-40:]), 2))
    return out


def safe_timing(d, bucket):
    try:                                               # the 1-hour view is extra: it never blocks the setup
        return hour_chart.timing(d, bucket, *levels(d))
    except (KeyError, ValueError, TypeError, IndexError, ZeroDivisionError):
        return None


def build(d, board, today, account=10000, risk=0.02, view=None, saved=None, ctx=None):
    import selection
    ctx = ctx or {}
    # Prefer a current strike to a stale one, even when the stale delta is closer.
    if board:
        board = [dict(b, **{side:[r for r in b[side] if len(r)>6 and r[6]==str(today)]
                            for side in ('calls','puts')}) for b in board]
    info = dict(own_view(d, direction(d), view), px=d['c'][-1])
    bucket, early = info['bucket'], bool(info.get('early'))
    if early:
        risk = risk / 2
    annual = d.get('annualIV') or {}
    iv_rank = annual.get('rank') if annual.get('asOf', d['d'][-1]) == d['d'][-1] else None
    if not isinstance(iv_rank, (int,float)) or not 0 <= iv_rank <= 100:
        iv_rank = None
    fs = facts(d, today)
    ok_reason, sentence, pro, con = reason(bucket, info, fs, iv_rank) if bucket != "Don't know" else (False, info['why'], [], [])
    nxt = ((d.get('earn') or {}).get('next') or {}).get('d')
    spot = d['c'][-1]
    choices, notes = trades(bucket, info, board or [], spot, nxt, account * risk) if bucket != "Don't know" else ([], [])
    if saved is not None:
        choices = [dict(c,earnings=bool(nxt and nxt<=c['exp'])) for c in saved if c['exp'] > str(today)]
    for c in choices:
        if c['name'] not in selection.CORE:
            continue
        if c['credit']:
            widths = [max(q['strike'] for q in c['legs'] if q['type']==key)-min(q['strike'] for q in c['legs'] if q['type']==key)
                      for key in {q['type'] for q in c['legs']}]
            c['maxLoss'] = round((max(widths)-c['net'])*100,2)
        else:
            c['maxLoss'] = round(c['net']*100,2)
        c['cash'] = c['maxLoss']
    label([c for c in choices if c['name'] in selection.CORE])
    preview, want = pick(bucket, iv_rank, choices)
    if saved is None:
        choices += selection.candidates(board or [],spot,info,nxt,ctx)
    if ctx.get('view')=='big' and bucket!="Don't know":
        sentence = f"Move in either direction · target ${ctx['price']:,.2f} in {ctx['horizon']} days. Check both premiums."
    elif ctx.get('view')=='protect' and bucket!="Don't know":
        sentence = 'Protect shares in your journal. Review cost and the protection period.'
    lean = { 'Up':'Up', 'Down':'Down' }.get(bucket)
    mk = {m['k']: m.get('t') for m in d.get('market') or []}
    etf = next((k for k in mk if k not in ('SPY', 'QQQ')), None)
    other = 'Down' if lean == 'Up' else 'Up'
    own = d.get('t') in NOT_STOCKS
    against = not own and lean and mk.get('SPY') == other and mk.get(etf or 'QQQ') == other
    complete = all(mk.get(k) in ('Up','Down','Mixed') for k in ('SPY', etf or 'QQQ')) and bool(etf or d.get('etf') or own)
    market_ok = complete and not against
    market_text = ('Verify missing market or sector trend' if not complete else 'Bond / gold fund' if own else
                   'Market and sector both against the idea' if against else ' · '.join(f'{k} {v}' for k,v in mk.items()))
    common = [dict(ok=ok_reason,txt='Too little supporting evidence'),dict(ok=market_ok,txt=market_text)]
    ranking, winner = selection.evaluate(d,info,iv_rank,choices,today,account*risk,ctx,common)
    if saved is not None:
        for r in ranking:
            if r['why'].startswith('No qualifying'):
                r['why']='No saved quote for this strategy. Waiting for a full close.'
    if winner:
        want = winner['name']
    elif ctx.get('view') in ('protect','big') or ctx.get('horizon',0)>=180:
        want = {'protect':selection.PUT if (iv_rank or 0)<=DEAR else selection.COLLAR,
                'big':selection.STRADDLE}.get(ctx.get('view'),selection.LEAP)
        preview = None
    main = winner or preview
    if winner:
        choices.sort(key=lambda c:next(i for i,r in enumerate(ranking) if r['name']==c['name']))
    blocked = next((r['why'] for r in ranking if r['name']==want),None)

    checks = []
    chk = lambda k, ok, txt: checks.append({'k': k, 'ok': ok, 'txt': txt})
    chk('Direction', bucket != "Don't know", info['why'] if bucket == "Don't know" else f"{bucket}. {info['why']}")
    chk('Reason', ok_reason, f'{len(pro)} facts for, {len(con)} against' if bucket != "Don't know" else 'No idea, no trade')
    level = 'expensive' if (iv_rank or 0) > DEAR else 'cheap' if iv_rank is not None and iv_rank < CHEAP else 'middle'
    percentile=annual.get('percentile') if iv_rank is not None else None
    extra=f" · percentile {percentile}" if percentile is not None else ''
    chk('Options price', iv_rank is not None, f'IV rank {iv_rank} · {level}{extra}' if iv_rank is not None else 'No IV rank yet')
    chk('Strategy', winner is not None, want if winner else blocked or (notes or ['No eligible strategy for this view'])[0])
    if main:
        legs = main['legs']
        easy = liquid(legs)
        chk('Contract', True, ' / '.join(f"{'Buy' if q['side'] > 0 else 'Sell'} ${q['strike']:g} {'call' if q['type'] == 'C' else 'put'} {q['exp']}" for q in legs))
        other_date = (d.get('co') or {}).get('next')
        known = bool(nxt and nxt >= str(today) and (not other_date or other_date == nxt))
        report = (not d.get('etf') and not known) or bool(nxt and nxt <= main['exp'])
        chk('Earnings', not report or main.get('acrossReports',False),
            f"Long-term plan · recheck earnings {nxt} and every later report" if main.get('acrossReports') else
            'Verify the missing, old or conflicting earnings date' if not known and not d.get('etf') else
            f'Report {nxt} on or before expiry' if report else f'Report {nxt} after expiry' if nxt else 'Fund · no company report')
        chk('Easy to trade', easy, 'Open interest ≥ 500 and a small bid-ask gap on every leg' if easy else
            'Too few open contracts or a wide bid-ask gap on a leg')
    else:
        for k in ('Contract', 'Earnings', 'Easy to trade'):
            chk(k, False, notes[0] if notes else 'No contract to check')
    chk('Market and sector',market_ok,market_text)
    size = main['size'] if main else 0
    one = f"{size} contract{'s' * (size != 1)}"
    chk('Size and exits', size >= 1, 'Nothing to size' if not main else
        f"{one} (sets aside ${main['cash']:,.0f} each; could lose ${main['maxLoss']:,.0f} each if the stock went to zero)" if main['name'] == selection.CSP else
        f"{one} (100 of your shares each; they can still lose up to ${main['maxLoss']:,.0f} per 100)" if main['name'] in selection.SHARES else
        f"{one} ({'half ' if early else ''}risk ${account * risk:,.0f}, most it can lose ${main['maxLoss']:,} each)")
    if bucket == "Don't know" or (main and not next(c for c in checks if c['k'] == 'Easy to trade')['ok']) or (main and size < 1):
        verdict = 'Skip'
    elif all(c['ok'] for c in checks):
        verdict = 'Early' if early else 'Setup ready'
    else:
        verdict = 'Wait'
    first = ('Direction', 'Easy to trade', 'Size and exits') if verdict == 'Skip' else ()
    failed = sorted([c for c in checks if not c['ok']], key=lambda c: c['k'] not in first)
    return {'ranking':ranking,'revision':d.get('planAt'), 'asof': d['d'][-1], 'verdict': verdict, 'why': failed[0]['txt'] if failed else sentence,
            'bucket': bucket, 'early': early, 'direction': info, 'reason': sentence, 'pro': pro, 'con': con, 'facts': fs,
            'ivRank': iv_rank, 'strategy': want, 'main': main and dict(main, exits=exits(main, today), size=size,
                                                                        example=EXAMPLES.get(main['name'])),
            'choices': [dict(t, exits=exits(t, today)) for t in choices], 'checks': checks,
            'timing': safe_timing(d, bucket), 'warn': cautions.warnings(d, main, info, ctx, today),
            'studies': [example for example in (comparisons(board,spot) if saved is None else (d.get('optSetup') or {}).get('studies',[]))
                        if not any(c['name']==example['name'] for c in choices)],
            'note': 'The course routine, not a tested edge. Check live quotes at your broker before trading.'}


def snapshot(d, y, today, view=None, budget=200, ctx=None):
    try:
        return build(d, (y.get('options') or {}).get('board') or [], today, account=budget, risk=1, view=view, ctx=ctx)
    except (KeyError, ValueError, TypeError, IndexError, ZeroDivisionError, ArithmeticError) as e:
        return {'asof': d.get('d', [''])[-1], 'verdict': 'Skip', 'why': f'Incomplete data ({type(e).__name__})', 'checks': []}


def earnings_lines(out, old, today):
    """Telegram lines for limited-loss earnings trades: the first night, and again on the last night to enter."""
    from earn_trade import digest_line, following
    lines = []
    for t, d in out.items():
        p = (d.get('optSetup') or {}).get('earnPlan') or {}
        if p.get('verdict') != 'Earnings setup' or p['main']['size'] < 1:
            continue
        before = ((old.get(t) or {}).get('optSetup') or {}).get('earnPlan') or {}
        told = before.get('report') == p['report'] and before.get('main') and before.get('asof') != p['asof'] and all(
            c['ok'] for c in before['checks'] if c['k'] != 'Half size')
        if not told or p['enterBy'] == following(today):
            lines.append(digest_line(t, p))
    return lines


def digest_lines(out):
    """Telegram lines for new 'Setup ready' stocks."""
    lines = []
    for t, d in out.items():
        s = d.get('optSetup') or {}
        m = s.get('main')
        if s.get('verdict') == 'Setup ready' and m and m.get('size',0) >= 1:
            money = f"{'collect' if m['credit'] else 'pay'} ${100*m['net']:,.2f} per set"
            strikes = ' / '.join(f"{'+' if q['side']>0 else '-'}{q['strike']:g}{q['type']} {q['exp']}" for q in m['legs'])
            lines.append(f"{t} · {m['name']} {strikes} · {money} · "
                         f"estimated risk ${m['maxLoss']:,} each · {m['size']} contract(s) · review {m['exits']['review']}\n  Why: {s['reason']}"
                         + ''.join(f"\n  Watch out: {w['txt']}" for w in (s.get('warn') or [])[:2])
                         + (f"\n  Entry (1-hour chart): {s['timing']['tip']}" if (s.get('timing') or {}).get('tip') else ''))
    return lines
