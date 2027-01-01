"""After the setup: watch open trades, keep a paper log, score the process (our own wording of the
managing-to-the-finish and trading-mindset steps).

Evening:  daily.py calls evening() after the close (paper log + new alerts, added to the summary).
Morning:  python watch.py --morning    open trades that need action today (Telegram, once a day)
Sunday:   python watch.py --sunday     the week's list: setups, earnings, events, open trades, process, paper
Local:    python watch.py --demo       print the messages from ../web/data.json and a made-up journal

The journal, settings and paper log live in the owner's private user_state rows; the service key reads them.
"""
import datetime as dt
import json
import os
import sys
import selection
from earn_trade import report_line
from tell import b, dots, esc, join, link, part, title
from collections import Counter

MISTAKES = ['No written plan', 'Too big for my risk', 'Chased a move', 'Moved or ignored my stop',
            'Held past my exit or time stop', 'Earnings inside the trade by surprise', 'Paid too much (IV high)',
            'Hard-to-trade option (wide spread)', 'Revenge or boredom trade', 'Against the trend']
KEYS = ('journal', 'optSettings', 'paper', 'watchSent', 'dirView', 'optPlans','scanPrefs','acc','risk',
        'priceAlerts', 'levelSent', 'earlyList', 'nearLine')
REPEAT = 3            # days before a calm alert repeats; urgent ones repeat each day


def num(v):
    try:
        v = float(v)
        return v if v == v else None
    except (TypeError, ValueError):
        return None


def day(s):
    try:
        return dt.date.fromisoformat(str(s)[:10])
    except ValueError:
        return None


def settings(s):
    out = {'account': 10000, 'risk': 2, 'maxOpen': 10, 'weeklyStop': 5, 'maxSymbol':2, 'maxSector':5}
    for k in out:
        value = num((s or {}).get(k, out[k]))
        out[k] = value if value is not None and 0 <= value <= (1e12 if k=='account' else 100) else 0
    return out


# ---------- a journal trade as option legs ----------

def is_open(x):
    return x.get('exit') in ('', None)


def credit(x):
    return x.get('kind') in ('put', 'cc') or (x.get('kind') == 'multi' and x.get('net') == 'credit')


def legs(x):
    if x.get('kind') == 'multi':
        out = []
        for q in x.get('legs') or []:
            k = num(q.get('strike'))
            if k and q.get('type') in ('C', 'P') and day(q.get('exp') or x.get('expiry')):
                out.append({'side': 1 if q.get('side') in (1, '1', 'buy') else -1, 'type': q['type'],
                            'strike': k, 'exp': str(q.get('exp') or x.get('expiry'))[:10]})
        return out
    one = {'call': (1, 'C'), 'longput': (1, 'P'), 'put': (-1, 'P'), 'cc': (-1, 'C')}.get(x.get('kind'))
    if one and num(x.get('strike')) and day(x.get('expiry')):
        return [{'side': one[0], 'type': one[1], 'strike': num(x['strike']), 'exp': str(x['expiry'])[:10]}]
    return []


def size(x):
    n = num(x.get('qty')) or 0
    return n if x.get('kind') == 'shares' else 100 * n


def pnl(x):
    entry, out = num(x.get('entry')), num(x.get('exit'))
    if entry is None or out is None:
        return None
    if x.get('reverseExit'):
        out = -out
    return ((entry - out) if credit(x) else (out - entry)) * size(x)


def label(x):
    ls = legs(x)
    if x.get('kind') == 'shares':
        return f"{x['t']} {num(x.get('qty')) or 0:g} shares"
    name = x.get('strategy') or {'call': 'long call', 'longput': 'long put', 'put': 'sold put',
                                 'cc': 'sold call', 'multi': 'spread'}.get(x.get('kind'), 'option')
    strikes = '/'.join(format(q['strike'], 'g') for q in ls)
    return f"{x['t']} {name} {strikes} {min((q['exp'] for q in ls), default='')}".strip()


def key(x):
    return str(x.get('id') or '|'.join(str(x.get(k, '')) for k in ('t', 'd', 'kind', 'strike', 'expiry')))


# ---------- option prices ----------

class Quotes:
    """Bid and ask per leg: tonight's board when it has the expiry, else Yahoo (live=True)."""

    def __init__(self, boards=None, live=True, session=None):
        self.session=session
        self.boards, self.live, self.cache = boards or {}, live, {}

    def chain(self, t, exp):
        if (t, exp) not in self.cache:
            b = next((b for b in self.boards.get(t, []) if b.get('exp') == exp), None)
            if b is None and self.live:
                try:
                    import yfinance as yf
                    ch = yf.Ticker(t).option_chain(exp)
                    rows = lambda df: [[float(r.strike), num(r.bid), num(r.ask),None,None,None,str(getattr(r,'lastTradeDate',''))[:10]] for r in df.itertuples()]
                    b = {'calls': rows(ch.calls), 'puts': rows(ch.puts)}
                except Exception as e:
                    print(t, exp, 'option prices unavailable', type(e).__name__, file=sys.stderr)
            self.cache[(t, exp)] = b
        return self.cache[(t, exp)]

    def leg(self, t, q, zero=False):
        """(bid, ask). zero: a worthless option with no bid still has a closing price (sell at 0, buy back at the ask)."""
        b = self.chain(t, q['exp']) or {}
        row = next((r for r in b.get('calls' if q['type'] == 'C' else 'puts') or [] if abs(r[0] - q['strike']) < 1e-6), None)
        if row and self.session and (len(row)<7 or row[6]!=str(self.session)):
            return None
        if row and row[1] and row[2] and row[2] >= row[1] > 0:
            return row[1], row[2]
        if zero and row and row[2] and row[2] > 0 and not row[1]:
            return 0.0, row[2]
        return None


def value(t, ls, quotes, fair=True):
    """What the legs are worth per share (+ = you own value). fair: mid; else what closing would get you."""
    total = 0.0
    for q in ls:
        p = quotes.leg(t, q, zero=not fair)
        if not p:
            return None
        total += q['side'] * ((p[0] + p[1]) / 2 if fair else p[0] if q['side'] > 0 else p[1])
    return total


def intrinsic(ls, px):
    return sum(q['side'] * max(0.0, (px - q['strike']) if q['type'] == 'C' else (q['strike'] - px)) for q in ls)


# ---------- 1. open-trade alerts ----------

def needs_up(x, px):
    """True when a falling stock hurts this trade."""
    kind = x.get('kind')
    if kind in ('shares', 'call', 'put', 'cc') or num(x.get('wrongLo')):
        return True
    if kind == 'longput' or num(x.get('wrongHi')) or not px:
        return False
    ls = legs(x)
    return bool(ls) and intrinsic(ls, px * 0.9) < max(intrinsic(ls, px), intrinsic(ls, px * 1.1))


def support_text(b):
    return (f"the stock closed under its support ${b['level']:,.2f}" + (' with heavy volume' if b.get('heavy') else '')
            + (', then closed lower again (confirmed)' if b['stage'] == 'confirmed' else ' (warning, not confirmed yet)')
            + '. This trade needs it to stay up: check your exit plan.')


def alerts(x, snap, today, quotes):
    """[(key, urgent, text)] for one open journal trade."""
    out = []
    add = lambda k, urgent, text: out.append((f'{key(x)}:{k}', urgent, f'{label(x)}: {text}'))
    snap = snap or {}
    px = (snap.get('c') or [None])[-1]
    entry, stop, target = num(x.get('entry')), num(x.get('stop')), num(x.get('target'))
    lo, hi = num(x.get('wrongLo')), num(x.get('wrongHi'))
    if px and ((lo and px < lo) or (hi and px > hi)):
        crossed = lo if lo and px < lo else hi
        add('level', True, f'closed ${px:,.2f}, past your level ${crossed:,.2f}. Review your exit plan.')
    if day(x.get('reviewDay')) and day(x['reviewDay']) <= today:
        add('review', False, 'scheduled review due. Check all legs against the original plan.')
    event = x.get('event') if isinstance(x.get('event'), dict) else {}
    if day(event.get('exitOn')) and day(event['exitOn']) <= today:
        add('event', True, 'the report is out. Your plan: close this trade now, win or lose.')
    if day(x.get('by')) and day(x['by']) <= today:
        add('goal', False, 'your target date arrived. Recheck the reason for holding.')
    lost = snap.get('supBreak')
    if lost and (today - day(lost.get('conf') or lost['date'])).days <= 5 and needs_up(x, px):      # news, not an old break
        add(f"support-{lost['date']}-{lost['stage']}", False, support_text(lost))
    if x.get('kind') == 'shares':
        if px and stop and px <= stop:
            add('stop', True, f'closed ${px:,.2f}, at or below your stop ${stop:,.2f}')
        if px and target and px >= target:
            add('target', False, f'closed ${px:,.2f}, at or above your target ${target:,.2f}')
        return out
    ls = legs(x)
    if not ls or (x.get('kind')=='multi' and len(ls)!=len(x.get('legs',[]))):
        if is_open(x):
            add('details', False, 'add the strike and expiry so it can be watched')
        return out
    name = x.get('strategy') or {'put':selection.CSP,'cc':selection.COVER}.get(x.get('kind'))
    _,_,review_left = selection.exit_rule(name,credit(x),entry or 0,ls)
    exp = min(day(q['exp']) for q in ls)
    left = (exp - today).days
    cr = credit(x)
    mixed = len({q['exp'] for q in ls})>1
    if mixed:
        add('mixed', left<=7, f"first expiry {exp}. Check assignment and the later leg separately. Do not assume both expire together.")
    if left < 0:
        add('expired', True, f'expired {exp}: record the result in the journal')
        return out
    if left <= 7:
        add('expiry', True, f'expiry week ({left} days left): close or roll')
    elif left <= review_left:
        add('time', False, f'{left} days left. Review the {review_left}-day time stop. '+selection.GUIDE.get(name,'Check closing prices.'))
    nxt = ((snap.get('earn') or {}).get('next') or {}).get('d') or (snap.get('co') or {}).get('next')
    if day(nxt) and not event and today <= day(nxt) <= max(day(q['exp']) for q in ls):
        add('earnings', (day(nxt) - today).days <= 2, f'earnings {nxt} inside the trade. Recheck every leg and your event plan.')
    v = value(x['t'], ls, quotes) if entry else None
    if v is None:
        add('quote', left<=7, 'Missing leg quote. Check the full net price with your broker.')
    elif (cr and v>0) or (not cr and v<0):
        add('quote', True, 'The net value changed sign. Check legs, assignment and net closing cost.')
    else:
        good, bad, _ = selection.exit_rule(name,cr,entry,ls)
        if mixed or name in (*selection.MOVES,selection.PUT,selection.COLLAR,'Other'):
            good,bad=None,None
            if not target or not stop:
                add('limits',False,'Enter both net exit prices for this strategy in Journal.')
        good, bad = target or good, stop or bad
        if name in selection.SHARES and ((good and (abs(v)<=good if cr else v>=good)) or (bad and (abs(v)>=bad if cr else v<=bad))):
            add('overlay',True,f'Option value ${abs(v):,.2f} crossed a review level. '+selection.GUIDE[name])
        elif cr:
            cost = -v
            if good and cost <= good:
                add('profit', False, f'buy-back ${cost:,.2f} vs ${entry:,.2f} collected: take the profit')
            elif bad and cost >= bad:
                add('loss', True, f'buy-back ${cost:,.2f} is {cost / entry:.1f}× what you collected: exit')
        else:
            if good and v >= good:
                add('profit', False, f'worth ${v:,.2f} vs ${entry:,.2f} paid: profit target reached')
            elif bad and v <= bad:
                add('loss', True, f'worth ${v:,.2f} vs ${entry:,.2f} paid: loss exit reached')
    for q in ls:
        if q['side'] < 0 and px and ((day(q['exp'])-today).days <= 21 or
                (px >= q['strike'] if q['type']=='C' else px <= q['strike'])):
            if len(ls)>1:
                if (q['type']=='P' and px<=q['strike']*1.02) or (q['type']=='C' and px>=q['strike']*.98):
                    add('roll',True,f"Check assignment near ${q['strike']:g}. Compare the full closing quote with a replacement. Verify the remaining legs.")
                continue
            if q['type'] == 'P' and px <= q['strike'] * 1.02:
                add('roll', True, f"stock ${px:,.2f} near or below the ${q['strike']:g} put you sold: check reserved cash and assignment before rolling or closing")
            if q['type'] == 'C' and px >= q['strike'] * 0.98:
                add('roll', True, f"stock ${px:,.2f} near or above the ${q['strike']:g} call you sold: check share coverage, dividends and assignment before rolling or closing")
    return out


def fresh(found, sent, today, urgent_only=False):
    """Alerts not sent recently. Urgent ones repeat each day, calm ones every REPEAT days, a broken support never."""
    keep = []
    for k, urgent, text in found:
        last = day(sent.get(k))
        if (urgent_only and not urgent) or (last and ':support-' in k):
            continue
        if last is None or (today - last).days >= (1 if urgent else REPEAT):
            keep.append((k, urgent, text))
    return keep


# ---------- 2. process score and pause ----------

def process(journal, today, s):
    s = settings(s)
    closed = sorted([x for x in journal if not is_open(x) and day(x.get('closedOn')) and pnl(x) is not None],
                    key=lambda x: x['closedOn'])
    week = [x for x in closed if 0 <= (today - day(x['closedOn'])).days < 7]
    rated = [x for x in week if x.get('rule') in ('yes', 'no')]
    opened = [x for x in journal if day(x.get('d')) and 0 <= (today - day(x['d'])).days < 7]
    planned = [x for x in opened if x.get('boxes') and x.get('note') and (num(x.get('stop')) or x.get('exitPlan'))]
    streak = 0
    for x in reversed(closed):
        if pnl(x) >= 0:
            break
        streak += 1
    monday = today - dt.timedelta(days=today.weekday())
    week_pl = sum(pnl(x) for x in closed if day(x['closedOn']) >= monday)
    limit = s['account'] * s['weeklyStop'] / 100
    pause = (f'{streak} losses in a row' if streak >= 3 else
             f'down ${-week_pl:,.0f} this week (your limit is ${limit:,.0f})' if limit and week_pl <= -limit else None)
    return {'closed': len(week), 'rated': len(rated), 'followed': sum(x['rule'] == 'yes' for x in rated),
            'opened': len(opened), 'planned': len(planned), 'streak': streak, 'weekPL': round(week_pl, 2),
            'mistakes': Counter(x['mistake'] for x in week if x.get('mistake')).most_common(3), 'pause': pause}


def process_lines(p):
    out = []
    if p['rated']:
        out.append(f"Followed your plan on {p['followed']} of {p['rated']} trades closed this week "
                   f"({round(100 * p['followed'] / p['rated'])}%). This score counts, not the profit.")
    elif p['closed']:
        out.append(f"{p['closed']} trades closed this week: rate them (followed plan?) in the journal.")
    if p['opened']:
        out.append(f"Plan written before entry: {p['planned']} of {p['opened']} new trades.")
    if p['mistakes']:
        out.append('Most common mistake: ' + ', '.join(f'{m} ×{n}' for m, n in p['mistakes']))
    if p['pause']:
        out.append(f"PAUSE: {p['pause']}. No new setups until you review your last trades.")
    return out


# ---------- 3. paper log: every 'Setup ready', priced at the real bid / ask, closed by its own exits ----------

def paper_open(t, s, today):
    m = s['main']
    ls = [{'side': q['side'], 'type': q['type'], 'strike': q['strike'], 'exp': q['exp']} for q in m['legs']]
    paid = sum(q['side'] * (q['ask'] if q['side'] > 0 else q['bid']) for q in m['legs'])
    entry = round(-paid if m['credit'] else paid, 2)
    if entry <= 0:
        return None
    if m['name']==selection.DIAG and entry>=ls[0]['strike']-ls[1]['strike']:
        return None
    name = m['name']
    if 'portfolio' in s:
        import planning
        kind = ('multi' if len(ls)>1 else 'put' if name==selection.CSP else
                'cc' if name==selection.COVER else 'call' if ls[0]['type']=='C' else 'longput')
        trade = {'kind':kind,'strategy':name,'qty':1,'entry':entry,'legs':ls,'strike':ls[0]['strike'],
                 'net':'credit' if m['credit'] else 'debit'}
        actual = planning.loss(trade)
        if name in selection.SHARES:
            actual = m['maxLoss'] + 100*((m['net']-entry) if m['credit'] else (entry-m['net']))
        if actual is None or actual<=0 or (name not in selection.OWN and actual>s['portfolio']['room']/(2 if s.get('early') else 1)+1e-7):
            return None
    d = s.get('direction') or {}
    lo, hi = {'Up': (d.get('wrong'), None), 'Down': (None, d.get('wrong')), 'Range': (d.get('lo'), d.get('hi'))}.get(s.get('bucket'), (None, None))
    if name in (*selection.MOVES,*selection.SHARES):
        lo=hi=None
    if s.get('bucket')=='Range' and name in ('Bull put spread','Bear call spread'):
        lo,hi = (lo,None) if name.startswith('Bull') else (None,hi)
    good,bad,days_left=selection.exit_rule(name,m['credit'],entry,ls)
    return {'t': t, 'name': m['name'], 'opened': str(today), 'legs': ls, 'credit': m['credit'], 'entry': entry,
            'target': round(good, 2), 'stop': round(bad, 2),
            'overlay': name in selection.SHARES, 'reserve': m.get('cash') if name==selection.CSP else 0,
            'timeStop': str(min(day(q['exp']) for q in ls) - dt.timedelta(days=days_left)),
            'wrongLo': lo, 'wrongHi': hi, 'why': s.get('reason'), **({'early': True} if s.get('early') else {})}


def paper_event(t, p, today):
    """Pretend earnings trade: opened the first night it qualifies, once per report."""
    m = (p or {}).get('main')
    if not m or p.get('verdict') != 'Earnings setup' or p.get('asof') != str(today) or m.get('size', 0) < 1:
        return None
    paid = sum(q['side'] * (q['ask'] if q['side'] > 0 else q['bid']) for q in m['legs'])
    entry = round(-paid if m['credit'] else paid, 2)
    if entry <= 0:
        return None
    return {'t': t, 'name': m['name'], 'opened': str(today), 'credit': m['credit'], 'entry': entry, 'event': p['report'],
            'legs': [{k: q[k] for k in ('side', 'type', 'strike', 'exp')} for q in m['legs']], 'target': None, 'stop': None,
            'timeStop': p['exitOn'], 'wrongLo': None, 'wrongHi': None, 'why': p.get('why')}


def paper_step(paper, snaps, today, quotes):
    """Update the paper log once per close. Returns (paper, message lines)."""
    paper = dict(paper or {})
    if paper.get('asof') == str(today):
        return paper, []
    trades, lines = list(paper.get('trades') or []), []
    for p in trades:
        if p.get('closed') or p.get('unresolved'):
            continue
        px = ((snaps.get(p['t']) or {}).get('c') or [None])[-1]
        exp = min(day(q['exp']) for q in p['legs'])
        why, v = None, None
        if today==exp and ((snaps.get(p['t']) or {}).get('d') or [str(today)])[-1]!=str(today):
            px=None
        if today>=exp and (len({q['exp'] for q in p['legs']})>1 or today>exp or not px):
            # Never settle an earlier expiration using today's price, or erase later time value.
            if not p.get('unresolved'):
                lines.append(f"Paper {p['t']} {p['name']} needs a verified exit. Excluded from returns.")
            p['unresolved']=True
            continue
        if today == exp and px:
            why, v = 'expiry', intrinsic(p['legs'], px)
        else:
            v = value(p['t'], p['legs'], quotes, fair=False)
            mark = None if v is None else (-v if p['credit'] else v)
            if px and ((p.get('wrongLo') and px < p['wrongLo']) or (p.get('wrongHi') and px > p['wrongHi'])):
                why = 'level broke'
            elif p.get('event'):
                why = 'after the report' if today >= day(p['timeStop']) else None
            elif mark is not None and (mark >= p['stop'] if p['credit'] else mark <= p['stop']):
                why = 'loss exit'
            elif mark is not None and (mark <= p['target'] if p['credit'] else mark >= p['target']):
                why = 'profit target'
            elif today >= day(p['timeStop']):
                why = 'time stop'
            if mark is not None:
                p['mark'], p['markOn'] = round(mark, 2), str(today)
        if why and v is not None:
            out = -v if p['credit'] else v
            p.update(closed=str(today), exit=round(out, 2), exitWhy=why,
                     pnl=round(((p['entry'] - out) if p['credit'] else (out - p['entry'])) * 100, 2))
            lines.append(f"Paper closed {p['t']} {p['name']}: {'+' if p['pnl'] >= 0 else '−'}${abs(p['pnl']):,.0f} ({why})")
    done = {(p['t'], p['event']) for p in trades if p.get('event')}
    for t, d in snaps.items():
        e = (d.get('optSetup') or {}).get('earnPlan') or {}
        p = paper_event(t, e, today) if (t, e.get('report')) not in done else None
        if p:
            trades.append(p)
            lines.append(f"Paper opened {t} {p['name']} at ${p['entry']:,.2f}. Out after the report ({p['timeStop']}).")
    # Early trades are counted apart, so one of them never takes the place of a normal practice trade.
    busy = {(p['t'], bool(p.get('early'))) for p in trades if not p.get('closed') and not p.get('unresolved') and not p.get('event')}
    reserved = sum(p.get('reserve') or 0 for p in trades if not p.get('closed') and not p.get('unresolved'))
    for t, d in snaps.items():
        s = d.get('optSetup') or {}
        early = s.get('verdict') == 'Early'
        if s.get('verdict') in ('Setup ready', 'Early') and s.get('main') and s['main'].get('size',1) >= 1 and (t, early) not in busy:
            p = paper_open(t, s, today)
            if p and p.get('reserve') and p['reserve']+reserved>(s.get('portfolio') or {}).get('cash',0):
                p=None
            if not p:
                lines.append(f"Paper skipped {t}: verify bid/ask cost and risk limit.")
            else:
                reserved+=p.get('reserve') or 0
                trades.append(p)
                lines.append(f"Paper opened {t} {p['name']} at ${p['entry']:,.2f} ({'collect' if p['credit'] else 'pay'} ${p['entry'] * 100:,.0f}, 1 contract)"
                             + (' · early, not tested, counted apart' if early else ''))
    closed = [p for p in trades if p.get('closed')][-300:]
    trades = closed+[p for p in trades if not p.get('closed')]
    normal = [p for p in trades if not p.get('early')]       # only these count toward the 20 practice trades
    paper.update(asof=str(today), trades=trades, stats=stats(normal), early=stats([p for p in trades if p.get('early')]),
                 byStrategy={n:stats([p for p in normal if p['name']==n]) for n in sorted({p['name'] for p in normal})})
    return paper, lines


def stats(trades):
    done = [p['pnl'] for p in trades if p.get('closed')]
    wins, losses = [x for x in done if x > 0], [x for x in done if x <= 0]
    return {'n': len(done), 'unresolved': sum(bool(p.get('unresolved')) for p in trades), 'open': sum(not p.get('closed') and not p.get('unresolved') for p in trades), 'wins': len(wins),
            'winRate': round(100 * len(wins) / len(done)) if done else None,
            'avgWin': round(sum(wins) / len(wins), 2) if wins else None,
            'avgLoss': round(sum(losses) / len(losses), 2) if losses else None,
            'perTrade': round(sum(done) / len(done), 2) if done else None, 'total': round(sum(done), 2)}


def stats_line(st):
    if not st or not st.get('n'):
        return f"Paper log: {st.get('open', 0) if st else 0} open, none closed yet (judge after 20-30)."
    return (f"Paper log: {st['n']} closed, {st['open']} open · win {st['winRate']}% · avg win ${st['avgWin'] or 0:,.0f}, "
            f"avg loss ${st['avgLoss'] or 0:,.0f} · ${st['perTrade']:,.0f} a trade" + (' (too few to judge yet)' if st['n'] < 20 else ''))


def early_stats_line(st):
    if not st or not (st.get('n') or st.get('open')):
        return None
    return (f"Early practice trades (not tested, counted apart): {st['n']} closed, {st['open']} open"
            + (f" · {'+' if st['perTrade'] >= 0 else '−'}${abs(st['perTrade']):,.0f} a trade" if st['n'] else ''))


# ---------- reading and writing the owner's rows ----------

def owner_rows(db):
    rows = db('user_state?select=user_id,key,value,updated_at&key=in.(' + ','.join(KEYS) + ')') or []
    if rows:
        by = {}
        for r in rows:
            by.setdefault(r['user_id'], {})[r['key']] = r
        # A single Telegram destination must never select an account by recent activity.
        if len(by)!=1:
            print('Multiple accounts. Skipping personal notifications.')
            return None, {}
        uid = next(iter(by))
        state = {k: r['value'] for k, r in by[uid].items()}
        state.setdefault('optSettings',{'account':state.get('acc',10000),'risk':state.get('risk',2)})
        return uid, state
    try:
        from daily import http
        base, k = os.environ['SUPABASE_URL'].rstrip('/'), os.environ['SUPABASE_SECRET_KEY']
        users = http(f'{base}/auth/v1/admin/users', headers={'apikey': k, 'Authorization': 'Bearer ' + k})
        users = users.get('users', users) if isinstance(users, dict) else users
        return (users[0]['id'] if len(users)==1 else None), {}
    except Exception as e:
        print('No account found for the paper log', type(e).__name__, file=sys.stderr)
        return None, {}


def save(db, uid, k, v):
    if uid:
        db('user_state?on_conflict=user_id,key', [{'user_id': uid, 'key': k, 'value': v,
                                                   'updated_at': dt.datetime.now(dt.timezone.utc).isoformat()}],
           'resolution=merge-duplicates')


# ---------- early alerts: stocks close to breaking out ----------

EARLY_DAYS = 4                 # calendar days a saved level stays useful (covers a long weekend)
EARLY_NOTE = 'Early: not proven until the 4 PM close.'
WALL = {'line': 'line', 'flat': 'resistance'}


def early_list(snaps, asof, most=5):
    """The stocks closest to a breakout, one level each. Falling knives stay out. Same rule as earlyPicks() in web/simple.js."""
    rows = [dict(d['early'][0], t=t, asof=str(asof)) for t, d in snaps.items() if d.get('early') and not d.get('knife')]
    rows.sort(key=lambda r: (r['atrs'], -r['n'], r['t']))
    return [{k: r[k] for k in ('t', 'kind', 'level', 'gap', 'asof')} for r in rows[:most]]


def early_over(st, prices, today):
    """[(item, price)] for saved early levels the price is over now."""
    out = []
    for r in st.get('earlyList') or []:
        px, level, made = num(prices.get(r.get('t'))), num(r.get('level')), day(r.get('asof'))
        if px and level and made and 0 <= (today - made).days <= EARLY_DAYS and r.get('kind') in WALL and px > level:
            out.append((r, px))
    return out


def before_open(pulse, now):
    """Pre-market prices from the 15-minute job, only when they were read in the last 45 minutes."""
    out = {}
    for t, q in ((pulse or {}).get('quotes') or {}).items():
        ext = q.get('ext') or {}
        try:
            age = now - dt.datetime.fromisoformat(q['at'])
        except (KeyError, TypeError, ValueError):
            continue
        if ext.get('kind') == 'pre-market' and dt.timedelta() <= age <= dt.timedelta(minutes=45):
            out[t] = ext.get('p')
    return out


def open_alerts(journal, snaps, today, quotes):
    found = []
    for x in journal:
        if is_open(x) and x.get('t'):
            try:
                found += alerts(x, snaps.get(x['t']), today, quotes)
            except (KeyError, TypeError, ValueError) as e:
                print('alert check failed', x.get('t'), type(e).__name__, file=sys.stderr)
    return found


def now_alerts(journal, snaps, today, quotes):
    """Every alert on open trades tonight, by stock, for the stock pages (not only the new ones),
    and what one share of each option trade is worth now, so nobody has to type it in."""
    out, marks = [], {}
    for x in journal:
        if is_open(x) and x.get('t'):
            try:
                out += [{'t': x['t'], 'id': key(x), 'urgent': u, 'text': txt}
                        for _, u, txt in alerts(x, snaps.get(x['t']), today, quotes)]
                ls = legs(x) if x.get('kind') != 'shares' else []
                v = value(x['t'], ls, quotes) if ls else None
                v = -v if v is not None and credit(x) else v
                if v is not None and v >= 0:
                    marks[key(x)] = {'mark': round(v, 2), 'on': str(today)}
            except (KeyError, TypeError, ValueError):
                pass
    return {'asof': str(today), 'alerts': out, 'marks': marks}


def evening(db, snaps, boards, today):
    """Called by daily.py after a full close. Returns (lines for the summary, paused?)."""
    uid, st = owner_rows(db)
    journal = st.get('journal') or []
    lines = []
    quotes = Quotes(boards,session=today)
    paper, plines = paper_step(st.get('paper'), snaps, today, quotes)
    if plines or paper != st.get('paper'):
        save(db, uid, 'paper', paper)
    sent = dict(st.get('watchSent') or {})
    save(db, uid, 'watchNow', now_alerts(journal, snaps, today, quotes))
    new = fresh(open_alerts(journal, snaps, today, quotes), sent, today)
    if new:
        lines.append(part('🔔', 'Your open trades', trade_lines(new), 'Exits from the course. Check live prices first.'))
        sent.update({k: str(today) for k, _, _ in new})
        save(db, uid, 'watchSent', {k: v for k, v in sent.items() if (today - day(v)).days < (90 if ':support-' in k else 30)})
    lines.append(part('🧪', 'Practice trades', dots(map(esc, plines))))
    p = process(journal, today, st.get('optSettings'))
    if p['pause']:
        lines.insert(0, part('⏸', 'Take a break', [esc(p['pause']) + '. No new trades until you look at your last ones.']))
    return [x for x in lines if x], p['pause']


def trade_lines(found):
    """One line per alert. Red needs you today, the others are only to know."""
    return [f"{'🔴' if urgent else '⚪'} {esc(text)}" for _, urgent, text in found]


def morning(db, snaps, today, prices=None):
    uid, st = owner_rows(db)
    sent = dict(st.get('watchSent') or {})
    if sent.get('_morning') == str(today):
        return None
    found = [a for a in open_alerts(st.get('journal') or [], snaps, today, Quotes()) if a[1]]
    over = early_over(st, prices or {}, today)
    if not found and not over:
        return None
    sent['_morning'] = str(today)
    save(db, uid, 'watchSent', sent)
    return join(title('⏰', 'Before the open', f'{today:%a, %b} {today.day}'),
                part('🔔', f"{len(found)} thing{'' if len(found) == 1 else 's'} to act on today", trade_lines(found)),
                part('👀', 'Already above the line before the open', dots(
                    f"{b(r['t'])} ${px:,.2f}, over its {WALL[r['kind']]} ${r['level']:,.2f}. {esc(EARLY_NOTE)}" for r, px in over), 'Practice only, not tested.'),
                link('My trades', 'journal'))


def ready_now(snaps,st,close,today):
    import planning
    out = {}
    for t,d in snaps.items():
        s = d.get('optSetup') or {}
        m = s.get('main')
        if not m or s.get('verdict')!='Setup ready' or len(s.get('ranking') or [])!=len(selection.ALL):
            continue
        if (d.get('annualIV') or {}).get('asOf')!=str(close) or not planning.fresh_plan(d,close) or s['ranking'][0]['name']!=m['name'] or not s['ranking'][0]['ok']:
            continue
        v = (st.get('dirView') or {}).get(t)
        if (v and v!=s['bucket']) or (not v and s['direction'].get('app')):
            continue
        if ((st.get('scanPrefs') or {}).get(t) or {})!=s.get('prefs',{}):
            continue
        ctx=dict(selection.context(t,st,today,d),hold=planning.hold(st,today))
        if ctx['expired'] or ctx['basis']>m.get('basis',float('inf')) or m['exits']['review']<=str(today):
            continue
        if not selection.limit_size(m,planning.budget(t,snaps,st,today)[0],ctx):
            continue
        nxt = ((d.get('earn') or {}).get('next') or {}).get('d')
        if not d.get('etf') and (not day(nxt) or day(nxt)<today or (d.get('co') or {}).get('next') not in (None,'',nxt)):
            continue
        if nxt and nxt<=max(q['exp'] for q in m['legs']) and (not m.get('acrossReports') or day(nxt)<=today+dt.timedelta(days=7)
                or (m['name']==selection.DIAG and nxt<=m['exp'])):
            continue
        out[t] = m
    return out


def level_hits(st, quotes, today):
    """[(key, once, text)] for prices that reached a level now. The user's own price alerts fire once;
    a level on an open trade can repeat the next day."""
    out = []
    for x in st.get('journal') or []:
        q = quotes.get(x.get('t')) if isinstance(x, dict) and is_open(x) else None
        px = num((q or {}).get('p'))
        if not px:
            continue
        lo, hi, goal = num(x.get('wrongLo')), num(x.get('wrongHi')), num(x.get('goal'))
        start = num(x.get('entry')) if x.get('kind') == 'shares' else None
        stop, target = (num(x.get('stop')), num(x.get('target'))) if start else (None, None)
        hit = lambda name, text: out.append((f'{key(x)}:live-{name}', False, f'{label(x)}: {text}'))
        if lo and px < lo:
            hit('lo', f'now ${px:,.2f}, under your wrong level ${lo:,.2f}. Your plan counts the close: decide before 4 PM.')
        elif hi and px > hi:
            hit('hi', f'now ${px:,.2f}, over your wrong level ${hi:,.2f}. Your plan counts the close: decide before 4 PM.')
        if stop and px <= stop:
            hit('stop', f'now ${px:,.2f}, at or under your stop ${stop:,.2f}.')
        elif target and px >= target:
            hit('target', f'now ${px:,.2f}, at or over your target ${target:,.2f}.')
        if goal and ((lo and not hi and px >= goal) or (hi and not lo and px <= goal)):
            hit('goal', f'now ${px:,.2f}, reached your stock target ${goal:,.2f}. Check the profit exit.')
    for a in [a for a in st.get('priceAlerts') or [] if isinstance(a, dict)]:
        px, level = num((quotes.get(a.get('t')) or {}).get('p')), num(a.get('p'))
        if px and level and (px >= level if a.get('dir') == 'above' else px <= level):
            out.append((f"price|{a.get('id') or a['t'] + str(level)}", True,
                        f"{a['t']} is now ${px:,.2f}: {'at or over' if a.get('dir') == 'above' else 'at or under'} your alert ${level:,.2f}."))
    for r, px in early_over(st, {t: q.get('p') for t, q in quotes.items()}, today):
        out.append((f"early|{r['t']}|{r['kind']}|{r['asof']}", True,
                    f"{r['t']} is over its {WALL[r['kind']]} ${r['level']:,.2f} (now ${px:,.2f}). {EARLY_NOTE}"))
    for t, s in (st.get('optPlans') or {}).items():       # tonight's ready setups: the better entry price is here
        tm, px = (s or {}).get('timing') or {}, num((quotes.get(t) or {}).get('p'))
        if not px or s.get('verdict') != 'Setup ready' or (today - (day(s.get('asof')) or today)).days > 4:
            continue
        zone = tm.get('sup') if s.get('bucket') == 'Up' else tm.get('res') if s.get('bucket') == 'Down' else None
        if zone and zone[0] <= px <= zone[1]:
            out.append((f"entry|{t}|{s['asof']}", True, f"{t} is at its 1-hour {'support' if s['bucket'] == 'Up' else 'resistance'} "
                        f"(${px:,.2f}). Entry area for the ready {s['main']['name']}. Recheck the setup first."))
    return out


def live_levels(db, quotes, now):
    """Called by pulse.py every 15 minutes while the market is open. Returns how many alerts went out."""
    from sessions import xc
    today = now.date()
    if not xc.get_calendar('XNYS').is_open_on_minute(now.replace(second=0, microsecond=0)):
        return 0
    live = {t: q for t, q in quotes.items() if q.get('state') == 'REGULAR' and str(q.get('at', ''))[:16] >= (now - dt.timedelta(minutes=20)).isoformat()[:16]}
    uid, st = owner_rows(db)
    if not uid or not st:
        return 0
    sent = dict(st.get('levelSent') or {})
    new = [(k, text) for k, once, text in level_hits(st, live, today) if (k not in sent if once else sent.get(k) != str(today))]
    if not new:
        return 0
    sent.update({k: str(today) for k, _ in new})
    save(db, uid, 'levelSent', {k: v for k, v in sent.items() if (today - day(v)).days < 60 or k.startswith('price|')})
    from daily import telegram
    telegram(join(part('🔔', 'Price alert', dots(esc(text) for _, text in new), 'Prices can be 15 minutes late.'), link('Open Stock Desk', 'home')))
    return len(new)


def sunday(snaps, st, today):
    import planning
    from sessions import completed_session
    from events import ET
    close = completed_session(dt.datetime.combine(today, dt.time(18), ET))
    snaps = planning.personal_rows(snaps, st.get('optPlans') or {})
    setups = {t: d.get('optSetup') or {} for t, d in snaps.items()}
    ready = list(ready_now(snaps,st,close,today))
    p = process(st.get('journal') or [], today, st.get('optSettings'))
    near = sorted([(sum(not c['ok'] for c in s.get('checks') or []), t) for t, s in setups.items()
                   if s.get('verdict') == 'Wait' and s.get('checks')])[:3]
    end = today + dt.timedelta(days=7)
    earn = []
    for t, d in snaps.items():
        nxt = ((d.get('earn') or {}).get('next') or {}).get('d') or (d.get('co') or {}).get('next')
        if day(nxt) and today <= day(nxt) <= end:
            earn.append((nxt, t))
    econ = [e for e in (snaps.get('SPY') or {}).get('econ') or [] if e.get('impact') == 'High' and day(e.get('d'))
            and today <= day(e['d']) <= end]
    journal = st.get('journal') or []
    opened = [x for x in journal if is_open(x)]
    found = open_alerts(journal, snaps, today, Quotes())
    paper = st.get('paper') or {}
    return join(
        title('🗓', 'The week ahead', f'{today:%a, %b} {today.day}'),
        part('🎯', 'Option setups', [f"⏸ {esc(p['pause'])}. Skip new trades this week until you look at your last ones."] if p['pause'] else
             dots(f"{b(t)} {esc(setups[t]['main']['name'])}" for t in ready) or ['None is ready.'], 'The course routine, not tested.'),
        part('👀', 'Closest to ready', dots(f"{b(t)} still needs {esc(next(c['k'] for c in setups[t]['checks'] if not c['ok']).lower())}" for _, t in near)),
        part('📅', 'Earnings this week', dots(esc(report_line(t, snaps[t], nxt)) for nxt, t in sorted(earn)) or ['None on your list.']),
        part('🏛', 'Big economy days', dots(f"{b(format(day(e['d']), '%a'))} {esc(e['t'])}" for e in econ[:6])),
        part('🔔', f'Your open trades, {len(opened)}', trade_lines(found) or ['✅ Nothing to do.']),
        part('📝', 'Your own rules', dots(map(esc, process_lines(p)))),
        part('🧪', 'Practice trades', dots(map(esc, filter(None, [stats_line(paper.get('stats')), early_stats_line(paper.get('early'))])))),
        link('Open Stock Desk', 'home'))


def main():
    if '--demo' in sys.argv:
        here = os.path.dirname(os.path.abspath(__file__))
        snaps = json.load(open(os.path.join(here, '..', 'web', 'data.json')))
        today = dt.date.today()
        demo = [{'t': 'NVDA', 'kind': 'put', 'd': str(today - dt.timedelta(days=20)), 'qty': 1, 'entry': 2.1,
                 'strike': 170, 'expiry': str(today + dt.timedelta(days=5)), 'exit': ''}]
        import tell
        print(tell.plain(sunday(snaps, {'journal': demo}, today)))
        return
    from daily import db, telegram
    import events
    rows = {r['ticker']: r['data'] for r in db('snapshot?select=ticker,data')}
    snaps = {t: d for t, d in rows.items() if not t.startswith('_')}
    now = dt.datetime.now(events.ET)
    today = now.date()
    if '--morning' in sys.argv:
        text = morning(db, snaps, today, before_open(rows.get('_pulse'), now))
    else:
        uid, st = owner_rows(db)
        sent = dict(st.get('watchSent') or {})
        text = None
        if sent.get('_sunday') != str(today):            # the clock and GitHub's backup can both start this
            text = sunday(snaps, st, today)
            save(db, uid, 'watchSent', dict(sent, _sunday=str(today)))
    print('Trade review prepared.' if text else 'Nothing to send.')
    if text:
        telegram(text)


if __name__ == '__main__':
    main()
