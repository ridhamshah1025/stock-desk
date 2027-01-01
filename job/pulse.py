"""Every 15 minutes: market news, analyst calls, SPY / QQQ hourly prices, economy results and live prices (live.py).

Saved as one extra row ('_pulse') in the snapshot table, so the nightly job and its
stock rows are never touched. Every source is free: CNBC and MarketWatch RSS, Yahoo
(per-stock headlines, hourly prices), Google News RSS
(analyst calls), Forex Factory (this week's calendar) and FRED (actual results; needs
the optional FRED_API_KEY). BLS, NY Fed, Fed Board and exchange hours work without a key.
"""

import datetime as dt
import email.utils
import json
import math
import os
import re
import sys
import time
import urllib.parse
import urllib.request
import xml.etree.ElementTree as ET_XML

import events
import awareness
from events import ET

ROW = '_pulse'
KEEP_HOURS = 48
MAX_ITEMS = 80
MAX_CALLS = 40
# Google News also lists reposts on small sites; keep known finance publishers only.
TRUSTED = re.compile(r'yahoo|reuters|bloomberg|cnbc|marketwatch|barron|wall street journal|wsj|investopedia|seeking alpha|'
                     r'benzinga|thestreet|investor.s business daily|barchart|motley fool|fool\.com|business insider|forbes|'
                     r'financial times|globe and mail|insider monkey|marketbeat|tipranks|gurufocus|zacks|nasdaq|investing\.com|'
                     r'fox business|axios|the information|streetinsider|24/7 wall|kiplinger|morningstar|cnn|associated press|'
                     r'ap news|fortune|the motley|quiver|stocktwits|fxstreet|cnbctv18|economic times|livemint|scmp', re.I)
FIRMS = ('Goldman OR "Morgan Stanley" OR JPMorgan OR "Bank of America" OR Citi OR UBS OR Barclays OR '
         'Wedbush OR Bernstein OR Jefferies OR "Wells Fargo" OR Evercore OR Mizuho')
UA = {'User-Agent': 'Mozilla/5.0 (StockDesk news reader)'}

CNBC = 'https://search.cnbc.com/rs/search/combinedcms/view.xml?partnerId=wrss01&id='
FEEDS = [
    ('CNBC', CNBC + '100003114'),       # top news
    ('CNBC', CNBC + '15839069'),        # investing / markets
    ('CNBC', CNBC + '19854910'),        # technology
    ('CNBC', CNBC + '20910258'),        # economy
    ('MarketWatch', 'https://feeds.content.dowjones.io/public/rss/mw_topstories'),
    ('MarketWatch', 'https://feeds.content.dowjones.io/public/rss/mw_marketpulse'),
]

# First match wins. Titles only; a story can still be about something else.
TOPICS = [
    ('Analyst', r'\bupgrade[sd]?\b|\bdowngrade[sd]?\b|price target|initiates?|initiated|reiterat|overweight|underweight|'
                r'outperform|underperform|buy rating|sell rating|(raises|cuts|lifts|lowers|boosts|trims) (its |the )?(price )?target|'
                r'year-end target|strategist'),
    ('Fed & economy', r'\bfed\b|fomc|powell|rate cuts?|rate hikes?|interest rates?|inflation|\bcpi\b|\bppi\b|\bpce\b|'
                      r'jobs report|payrolls?|unemployment|jobless|\bgdp\b|treasur|yields?|recession|economy|economic|'
                      r'tariffs?|trade (war|deal)|\becb\b|bank of japan|central bank'),
    ('Earnings', r'earnings|quarterly results|\bresults\b|guidance|outlook|revenue|\beps\b|beats? estimates|misses estimates'),
    ('Tech & AI', r'\bai\b|artificial intelligence|chips?|semiconductor|data cent(er|re)|cloud|software|openai|'
                  r'nvidia|apple|microsoft|alphabet|google|meta|amazon|tesla|\bamd\b|micron|intel|broadcom|oracle'),
    ('Retail & consumer', r'retail|consumer|shoppers?|spending|walmart|costco|target corp|holiday sales|e-commerce'),
    ('Energy', r'\boil\b|crude|opec|natural gas|energy'),
    ('Markets', r'stocks?|s&p|nasdaq|\bdow\b|wall street|market|futures|rally|sell-?off|bitcoin'),
]
TOPIC_RE = [(name, re.compile(rx, re.I)) for name, rx in TOPICS]

NAMES = {
    'AAPL': 'apple', 'MSFT': 'microsoft', 'NVDA': 'nvidia', 'AMZN': 'amazon', 'GOOGL': 'alphabet|google',
    'GOOG': 'alphabet|google', 'META': 'meta platforms|meta|facebook', 'TSLA': 'tesla', 'AMD': r'\bamd\b|advanced micro',
    'MU': 'micron', 'INTC': 'intel', 'ORCL': 'oracle', 'AVGO': 'broadcom', 'NFLX': 'netflix', 'CRM': 'salesforce',
    'SPY': r's&p 500|s&p500', 'QQQ': 'nasdaq',
    'JPM': 'jpmorgan', 'BAC': 'bank of america', 'XOM': 'exxon', 'COST': 'costco', 'WMT': 'walmart',
    'DIS': 'disney', 'BA': 'boeing', 'UBER': r'\buber\b', 'PLTR': 'palantir', 'COIN': 'coinbase', 'KO': 'coca-cola',
    'IWM': r'russell 2000|small[- ]caps?', 'DIA': r'dow jones|\bthe dow\b',
}

# Forex Factory title -> (FRED series, how to read it, how to show it)
FRED = {
    'Unemployment Claims': ('ICSA', 'level', 'K'),
    'CPI m/m': ('CPIAUCSL', 'mom', 'pct'),
    'Core CPI m/m': ('CPILFESL', 'mom', 'pct'),
    'CPI y/y': ('CPIAUCNS', 'yoy', 'pct'),
    'PPI m/m': ('PPIFIS', 'mom', 'pct'),
    'Core PPI m/m': ('PPICOR', 'mom', 'pct'),
    'Retail Sales m/m': ('RSAFS', 'mom', 'pct'),
    'Core Retail Sales m/m': ('RSFSXMV', 'mom', 'pct'),
    'Import Prices m/m': ('IR', 'mom', 'pct'),
    'Non-Farm Employment Change': ('PAYEMS', 'diff', 'Kth'),
    'Unemployment Rate': ('UNRATE', 'level', 'pct'),
    'Average Hourly Earnings m/m': ('CES0500000003', 'mom', 'pct'),
    'Philly Fed Manufacturing Index': ('GACDFSA066MSFRBPHI', 'level', 'num'),
    'Empire State Manufacturing Index': ('GACDINA066MSFRBNY', 'level', 'num'),
    'Building Permits': ('PERMIT', 'level', 'Mth'),
    'Housing Starts': ('HOUST', 'level', 'Mth'),
    'New Home Sales': ('HSN1F', 'level', 'Kth'),
    'Existing Home Sales': ('EXHOSLUSM495S', 'level', 'M'),
    'Durable Goods Orders m/m': ('DGORDER', 'mom', 'pct'),
    'Core Durable Goods Orders m/m': ('ADXTNO', 'mom', 'pct'),
    'Industrial Production m/m': ('INDPRO', 'mom', 'pct'),
    'Core PCE Price Index m/m': ('PCEPILFE', 'mom', 'pct'),
    'Advance GDP q/q': ('A191RL1Q225SBEA', 'level', 'pct'),
    'Prelim GDP q/q': ('A191RL1Q225SBEA', 'level', 'pct'),
    'Final GDP q/q': ('A191RL1Q225SBEA', 'level', 'pct'),
    'JOLTS Job Openings': ('JTSJOL', 'level', 'Mth'),
    'Federal Funds Rate': ('DFEDTARU', 'level', 'pct2'),
}


def get(url, timeout=20):
    req = urllib.request.Request(url, headers=UA)
    with urllib.request.urlopen(req, timeout=timeout) as r:
        return r.read()


CALL_CONTEXT = re.compile(r'stock|shares|rating|analyst|target|s&p|nasdaq|\$\d', re.I)


def topic(title, syms=()):
    for name, rx in TOPIC_RE:
        if rx.search(title):
            if name == 'Analyst' and not (syms or CALL_CONTEXT.search(title)):
                continue                                   # "urges upgrade to Node 26" is not an analyst call
            return name
    return None


def symbols(title, watch):
    found = []
    for t in watch:
        name = NAMES.get(t)
        if re.search(rf'(?<![A-Za-z]){re.escape(t)}(?![A-Za-z])', title) or (name and re.search(name, title, re.I)):
            found.append(t)
    return found


def parse_rss(xml, src, watch, hint=(), every=False):
    """RSS 2.0 items -> our story dicts. Bad items are skipped, not fatal. `every` keeps stories without a market word."""
    out = []
    root = ET_XML.fromstring(xml)
    for it in root.iter('item'):
        try:
            title = ' '.join((it.findtext('title') or '').split())
            url = (it.findtext('link') or '').strip()
            when = email.utils.parsedate_to_datetime(it.findtext('pubDate'))
            if not title or not url.startswith('https://') or when.tzinfo is None:
                continue
            publisher = it.findtext('source') or src
            if src == 'Google News' and title.endswith(' - ' + publisher):
                title = title[: -len(' - ' + publisher)]
            syms = list(dict.fromkeys(list(hint) + symbols(title, watch)))
            kind = topic(title, syms)
            if not kind and not syms and not every:
                continue
            out.append({'t': title[:240], 'url': url, 'at': when.astimezone(ET).isoformat(timespec='seconds'),
                        'src': publisher.strip()[:60], 'topic': kind or 'Markets', 'symbols': syms})
        except (TypeError, ValueError, AttributeError):
            continue
    return out


def merge(old, new, now, hours=KEEP_HOURS, cap=MAX_ITEMS):
    """Newest first, one copy per headline, recent ones only."""
    cut = now - dt.timedelta(hours=hours)
    seen, out = set(), []
    for x in sorted(new + old, key=lambda r: r['at'], reverse=True):
        key = re.sub(r'\W', '', x['t'].casefold())[:90]
        try:
            fresh = cut < dt.datetime.fromisoformat(x['at']) <= now + dt.timedelta(minutes=5)
        except (ValueError, TypeError):
            fresh = False
        if key in seen or not fresh:
            continue
        seen.add(key)
        out.append(x)
    return out[:cap]


def news(watch, issues):
    items = []
    for src, url in FEEDS:
        try:
            items += parse_rss(get(url), src, watch)
        except Exception as e:
            issues.append(f'{src} feed unavailable')
            print(src, url, type(e).__name__, e, file=sys.stderr)
    stocks = [t for t in watch if t not in ('SPY', 'QQQ')]
    for t in stocks:                                       # one Yahoo feed per stock keeps the link to the symbol
        try:
            items += parse_rss(get(f'https://feeds.finance.yahoo.com/rss/2.0/headline?s={t}&region=US&lang=en-US'),
                               'Yahoo Finance', watch, hint=[t])
        except Exception as e:
            issues.append(f'{t} Yahoo feed unavailable')
            print(t, type(e).__name__, e, file=sys.stderr)
        time.sleep(0.3)
    words = '(upgrade OR downgrade OR upgrades OR downgrades OR "price target" OR initiates)'
    queries = []
    for i in range(0, len(stocks), 4):                     # short queries return more matches per stock
        names = ' OR '.join(f'"{NAMES[t].split("|")[0]}"' if t in NAMES and '\\' not in NAMES[t] else t
                            for t in stocks[i:i + 4])
        queries.append(f'{words} ({names}) when:2d')
    queries += [f'{words} ({FIRMS}) when:1d',               # big-firm calls on any stock
                '("S&P 500" OR Nasdaq) ("price target" OR "year-end target" OR strategist) when:3d']
    for q in queries:
        try:
            url = 'https://news.google.com/rss/search?' + urllib.parse.urlencode(
                {'q': q, 'hl': 'en-US', 'gl': 'US', 'ceid': 'US:en'})
            found = parse_rss(get(url), 'Google News', watch)
            items += [x for x in found if x['topic'] == 'Analyst' and TRUSTED.search(x['src'])]
        except Exception as e:
            issues.append('Google News unavailable')
            print('google', type(e).__name__, e, file=sys.stderr)
        time.sleep(0.5)
    return items


# The three news boxes of the Today page. Real news only, so no "3 stocks to buy now" stories.
GOOGLE = 'https://news.google.com/rss/search?hl=en-US&gl=US&ceid=US:en&q='
DESKS = {
    'ai': [('TechCrunch', 'https://techcrunch.com/category/artificial-intelligence/feed/'),
           ('Google News', GOOGLE + urllib.parse.quote('("artificial intelligence" OR OpenAI OR Anthropic OR Nvidia) when:1d'))],
    'tech': [('CNBC', CNBC + '19854910'), ('BBC', 'https://feeds.bbci.co.uk/news/technology/rss.xml'),
             ('TechCrunch', 'https://techcrunch.com/feed/'), ('The Guardian', 'https://www.theguardian.com/technology/rss')],
    'world': [('CNBC', CNBC + '100727362'), ('BBC', 'https://feeds.bbci.co.uk/news/world/rss.xml'),
              ('New York Times', 'https://rss.nytimes.com/services/xml/rss/nyt/World.xml')],
}
AI_WORDS = re.compile(r"\bai\b|\ba\.i\.|artificial intelligence|openai|chatgpt|anthropic|\bclaude\b|gemini|copilot|nvidia|chatbot|\bllms?\b|deepseek|machine learning", re.I)
FLUFF = re.compile(r"stocks? to (buy|own|sell)|\ba buy\b|buy (now|before)|better buy|here'?s how much|millionaire|hand over fist|prediction:|share your|"
                   r"horoscope|_[A-Z]+_|best deals?|\bdeals? of\b|how to (watch|turn|get)|price prediction", re.I)
DESK_MOST, DESK_SOURCE, DESK_HOURS = 8, 3, 48


def desk_news(now, prev, issues, load=get):
    """{'ai': [...], 'tech': [...], 'world': [...]}: the newest stories, at most three from one publisher. A story about AI goes
    to the AI box. When nothing comes in, a box keeps its last stories."""
    found = {k: [] for k in DESKS}
    for box, feeds in DESKS.items():
        for src, url in feeds:
            try:
                got = parse_rss(load(url), src, [], every=True)
            except Exception as e:
                issues.append(f'{src} {box} news unavailable')
                print(src, box, type(e).__name__, file=sys.stderr)
                continue
            for x in got:
                if FLUFF.search(x['t']) or src == 'Google News' and (not TRUSTED.search(x['src']) or 'motley' in x['src'].lower()):
                    continue
                about_ai = bool(AI_WORDS.search(x['t']))
                if box == 'ai' and not about_ai:
                    continue
                found['ai' if about_ai and box == 'tech' else box].append({k: x[k] for k in ('t', 'url', 'at', 'src')})
    out, seen = {}, set()
    for box in DESKS:
        many, out[box] = {}, []
        for x in merge([], found[box], now, DESK_HOURS, 99):
            key = re.sub(r'\W', '', x['t'].casefold())[:60]
            if key in seen or many.get(x['src'], 0) >= DESK_SOURCE or len(out[box]) == DESK_MOST:
                continue
            seen.add(key)
            many[x['src']] = many.get(x['src'], 0) + 1
            out[box].append(x)
        out[box] = out[box] or (prev or {}).get(box, [])
    return out


def desk_safe(now, prev, issues):
    """News is never a reason to lose the prices and the economy results of this run."""
    try:
        return desk_news(now, prev, issues)
    except Exception as e:
        issues.append('News boxes unavailable')
        print('News boxes', type(e).__name__, file=sys.stderr)
        return prev or {}


def hourly(issues):
    """Last 5 sessions of regular-hours hourly closes for the 1W chart."""
    import yfinance as yf
    out = {}
    for t in ('SPY', 'QQQ'):
        try:
            h = yf.Ticker(t).history(period='5d', interval='60m', auto_adjust=False)['Close'].dropna()
            out[t] = [[i.tz_convert(ET).isoformat(timespec='minutes'), round(float(v), 2)] for i, v in h.items()]
        except Exception as e:
            issues.append(f'{t} hourly prices unavailable')
            print(t, 'hourly', type(e).__name__, e, file=sys.stderr)
    return out


def pick_report(rows, day):
    """The earnings row for `day` from get_earnings_dates rows: (est, act, surprise %) or None."""
    for when, est, act, sp in rows:
        if str(when)[:10] == day:
            ok = lambda v: None if v is None or v != v else round(float(v), 2)
            return ok(est), ok(act), ok(sp)
    return None


def earnings_now(nexts, now, prev, issues):
    """Results for stocks whose saved next report is in the last 4 days.

    The nightly job saves Yahoo's schedule once a day; a report released after that
    run would otherwise wait a full day. Kept for 7 days so the page can show it until
    the nightly job has the row itself."""
    import yfinance as yf
    today = now.date()
    out = {t: e for t, e in (prev or {}).items() if (today - dt.date.fromisoformat(e['d'])).days <= 7}
    for t, n in nexts.items():
        d = (n or {}).get('d')
        if not d or not 0 <= (today - dt.date.fromisoformat(d)).days <= 4 or out.get(t, {}).get('act') is not None:
            continue
        if d == str(today) and n.get('session') == 'after' and now.hour < 16:
            continue
        try:
            tk = yf.Ticker(t)
            ed = tk.get_earnings_dates(limit=4)
            got = pick_report([(i.tz_convert(ET) if i.tzinfo else i, r.get('EPS Estimate'), r.get('Reported EPS'),
                                r.get('Surprise(%)')) for i, r in ed.iterrows()], d) if ed is not None else None
            if not got:
                continue
            est, act, sp = got
            row = {'d': d, 'session': n.get('session'), 'est': est if est is not None else n.get('est'), 'act': act, 'sp': sp,
                   'at': now.isoformat(timespec='minutes')}
            I = tk.info
            for kind, p, pct in (('after hours', 'postMarketPrice', 'postMarketChangePercent'),
                                 ('pre-market', 'preMarketPrice', 'preMarketChangePercent')):
                if I.get(p) and I.get(pct) is not None:
                    row['px'] = {'kind': kind, 'p': round(I[p], 2), 'pct': round(I[pct], 1)}
                    break
            out[t] = row
            time.sleep(0.3)
        except Exception as e:
            issues.append(f'{t} earnings result unavailable')
            print(t, 'earnings', type(e).__name__, e, file=sys.stderr)
    return out


def extended(info):
    """Pre-market or after-hours move from Yahoo's quote, or None during regular hours."""
    state = info.get('marketState') or ''
    keys = ([('pre-market', 'preMarketPrice', 'preMarketChangePercent')] if state.startswith('PRE') else
            [] if state == 'REGULAR' else [('after hours', 'postMarketPrice', 'postMarketChangePercent')])
    for kind, p, pct in keys:
        if info.get(p) and info.get(pct) is not None:
            return {'kind': kind, 'p': round(float(info[p]), 2), 'pct': round(float(info[pct]), 2)}
    return None


def pick_expiries(exps, today):
    """(closest expiry to 90 days within 60–120 days, the LEAPS expiry closest to 1 year) from Yahoo's list."""
    days = [(e, (dt.date.fromisoformat(e) - today).days) for e in exps]
    quarter = min((x for x in days if 60 <= x[1] <= 120), key=lambda x: abs(x[1] - 90), default=None)
    leaps = min((x for x in days if x[1] >= 300), key=lambda x: abs(x[1] - 365), default=None)
    return quarter and quarter[0], leaps and leaps[0]


def atm_iv(calls, puts, spot):
    """Average call and put implied volatility (%) at the strike nearest the price."""
    ivs = []
    for rows in (calls, puts):
        if rows is None or not len(rows):
            continue
        r = rows.iloc[(rows.strike - spot).abs().argsort()[:1]]
        v = float(r.impliedVolatility.iloc[0])
        if 0.01 < v < 5:
            ivs.append(v)
    return round(sum(ivs) / len(ivs) * 100, 1) if ivs else None


def checker_quotes(chain, spot, expiry, now):
    """Attach a valid market for each side at the closest strike only."""
    result = {'exp': expiry, 'at': now.isoformat(timespec='minutes'), 'spot': spot}
    for side, table in [('call', chain.calls), ('put', chain.puts)]:
        if table is None or not len(table):
            continue
        r = table.iloc[(table.strike - spot).abs().argmin()]
        strike, bid, ask, iv = (float(r.get(k, 0) or 0) for k in ('strike', 'bid', 'ask', 'impliedVolatility'))
        if (all(math.isfinite(v) for v in (strike, bid, ask, iv)) and 0 < bid <= ask
                and .01 < iv < 5 and abs(strike / spot - 1) <= .05):
            result[side] = {'strike': strike, 'ask': ask, 'iv': round(100 * iv, 2)}
    # Same expiration, approximately 5% out of the money on each side.
    wings = {}
    for side, table, target in [('put', chain.puts, .95), ('call', chain.calls, 1.05)]:
        if table is None or not len(table):
            continue
        r = table.iloc[(table.strike - target * spot).abs().argmin()]
        strike, bid, ask, iv = (float(r.get(k, 0) or 0) for k in ('strike', 'bid', 'ask', 'impliedVolatility'))
        if (abs(strike / spot - target) <= .015 and 0 < bid <= ask <= 1.25 * bid
                and .01 < iv < 5 and math.isfinite(ask)):
            wings[side] = {'strike': strike, 'iv': round(100 * iv, 2)}
    if len(wings) == 2 and abs(wings['put']['strike'] + wings['call']['strike'] - 2 * spot) <= .015 * spot:
        result['skew'] = wings
    result['version'] = 2
    return result


def quotes(watch, now, prev, issues):
    """Price, today's move, pre-market / after-hours move, and option IV (about 90 days, LEAPS) per stock.

    IV is read only while options trade (09:30-16:15 ET weekdays); otherwise the last value is kept."""
    import yfinance as yf
    out, prev = {}, prev or {}
    trading = now.weekday() < 5 and (9, 30) <= (now.hour, now.minute) <= (16, 15)
    failed = []
    for t in watch:
        old = prev.get(t, {})
        try:
            tk = yf.Ticker(t)
            I = tk.info
            p, pct = I.get('regularMarketPrice'), I.get('regularMarketChangePercent')
            row = {'p': round(float(p), 2) if p else old.get('p'), 'pct': round(float(pct), 2) if pct is not None else old.get('pct'),
                   'state': I.get('marketState'), 'ext': extended(I), 'at': now.isoformat(timespec='minutes')}
            for k in ('iv90', 'iv90Exp', 'ivL', 'ivLExp', 'iv90At', 'ivLAt', 'checker'):
                if k in old: row[k] = old[k]
            if (trading or 'iv90At' not in old or old.get('checker', {}).get('version') != 2) and row['p']:
                quarter, leaps = pick_expiries(tk.options, now.date())
                for key, e in (('iv90', quarter), ('ivL', leaps)):
                    if not e: continue
                    ch = tk.option_chain(e)
                    if key == 'iv90':
                        row['checker'] = checker_quotes(ch, row['p'], e, now)
                    v = atm_iv(ch.calls, ch.puts, row['p'])
                    if v is not None:
                        row[key], row[key + 'Exp'], row[key + 'At'] = v, e, now.isoformat(timespec='minutes')
            out[t] = row
        except Exception as e:
            failed.append(t)
            if old: out[t] = old
            print(t, 'quote', type(e).__name__, e, file=sys.stderr)
        time.sleep(0.2)
    if failed:
        issues.append('Live quotes unavailable: ' + ', '.join(failed))
    return out


def ideas(watch, now, prev, issues, screen=None):
    """Large US stocks outside the list that are moving or busy today (Yahoo's free lists). A place to look, not a signal."""
    prev = prev or {}
    try:
        if prev.get('at') and now - dt.datetime.fromisoformat(prev['at']) < dt.timedelta(hours=1):
            return prev
    except (TypeError, ValueError):
        pass
    if screen is None:
        import yfinance as yf
        screen = lambda name: yf.screen(name, count=100)['quotes']
    rows = {}
    try:
        for name in ('most_actives', 'day_gainers', 'day_losers'):
            for q in screen(name):
                t, px, cap = q.get('symbol'), q.get('regularMarketPrice'), q.get('marketCap')
                if (q.get('quoteType') != 'EQUITY' or t in watch or not re.fullmatch('[A-Z]{1,5}', t or '')
                        or not px or px < 15 or not cap or cap < 1e10 or q.get('exchange') not in ('NMS', 'NYQ', 'NGM', 'ASE', 'BTS')):
                    continue
                pct = q.get('regularMarketChangePercent') or 0
                usual = q.get('averageDailyVolume3Month') or 0
                busy = (q.get('regularMarketVolume') or 0) / usual if usual else 0
                hi, lo = q.get('fiftyTwoWeekHigh'), q.get('fiftyTwoWeekLow')
                why = ([f"{'up' if pct > 0 else 'down'} {abs(pct):.0f}% today"] if abs(pct) >= 4 else []) + (
                    [f'volume {busy:.1f}× normal'] if busy >= 1.5 else []) + (
                    ['near its 1-year high'] if hi and px >= 0.98 * hi else ['near its 1-year low'] if lo and px <= 1.02 * lo else [])
                if why:
                    rows[t] = {'t': t, 'name': str(q.get('shortName') or t)[:40], 'p': round(px, 2), 'pct': round(pct, 1), 'why': why,
                               'score': len(why) * 10 + min(abs(pct), 20) + min(busy, 5)}
    except Exception as e:
        issues.append('Ideas outside your list unavailable')
        print('ideas', type(e).__name__, file=sys.stderr)
        return prev
    top = sorted(rows.values(), key=lambda r: -r.pop('score'))[:8]
    return {'at': now.isoformat(timespec='minutes'), 'rows': top}


def fmt(v, how):
    if how == 'K':
        return f'{round(v / 1000)}K'
    if how == 'Kth':
        return f'{round(v)}K'
    if how == 'Mth':
        return f'{v / 1000:.2f}M'
    if how == 'M':
        return f'{v / 1e6:.2f}M'
    if how == 'pct2':
        return f'{v:.2f}%'
    if how == 'pct':
        return f'{v:.1f}%'
    return f'{v:.1f}'


def reading(obs, kind):
    """obs: newest first [(date, value)]. Returns (period, value) or None."""
    if not obs:
        return None
    d0, v0 = obs[0]
    if kind == 'level':
        return d0, v0
    if kind in ('mom', 'diff') and len(obs) > 1:
        v1 = obs[1][1]
        return d0, (v0 - v1) if kind == 'diff' else (v0 / v1 - 1) * 100
    if kind == 'yoy' and len(obs) > 12:
        return d0, (v0 / obs[12][1] - 1) * 100
    return None


def fred_series(sid, key):
    base = 'https://api.stlouisfed.org/fred/'
    q = {'series_id': sid, 'api_key': key, 'file_type': 'json'}
    info = json.loads(get(base + 'series?' + urllib.parse.urlencode(q)))['seriess'][0]
    rows = json.loads(get(base + 'series/observations?' + urllib.parse.urlencode(
        {**q, 'sort_order': 'desc', 'limit': 14})))['observations']
    obs = [(r['date'], float(r['value'])) for r in rows if r['value'] not in ('.', '')]
    return info['last_updated'][:10], obs


def actuals(econ, now, key, issues, fetch=fred_series):
    """Fill 'act' on passed events that FRED has updated since the release day."""
    if not key:
        issues.append('Economy results need the FRED key')
        return
    cache = {}
    for e in econ:
        spec = FRED.get(e['t'])
        if not spec or f"{e['d']} {e['time']}" > now.strftime('%Y-%m-%d %H:%M'):
            continue
        sid, kind, how = spec
        try:
            if sid not in cache:
                cache[sid] = fetch(sid, key)
            updated, obs = cache[sid]
            got = reading(obs, kind)
            if got and updated >= e['d']:
                e['act'], e['actFor'] = fmt(got[1], how), got[0]
        except Exception as ex:
            issues.append(f"{e['t']} result unavailable")
            print(sid, type(ex).__name__, ex, file=sys.stderr)


# Public BLS monthly series. Batch requests and match the observation period,
# so last month's release cannot be presented as a newly reported number.
BLS = {
    "CPI m/m": "CUSR0000SA0", "Core CPI m/m": "CUSR0000SA0L1E", "CPI y/y": "CUUR0000SA0",
    "PPI m/m": "WPSFD4", "Core PPI m/m": "WPSFD49104",
    "Non-Farm Employment Change": "CES0000000001", "Unemployment Rate": "LNS14000000",
    "Average Hourly Earnings m/m": "CES0500000003",
}


def bls_results(econ, now, fetch=None):
    due = [r for r in econ if r["t"] in BLS and not r.get("act") and
           r["d"] == str(now.date()) and r["time"] <= now.strftime("%H:%M")]
    if not due:
        return
    if fetch is None:
        def fetch(ids):
            req = urllib.request.Request("https://api.bls.gov/publicAPI/v1/timeseries/data/",
                data=json.dumps({"seriesid":ids}).encode(),headers={"Content-Type":"application/json"})
            with urllib.request.urlopen(req,timeout=6) as response:
                return json.load(response)
    response = fetch(sorted({BLS[r["t"]] for r in due}))
    if response["status"] != "REQUEST_SUCCEEDED":
        raise ValueError("BLS unavailable")
    period = (now.date().replace(day=1)-dt.timedelta(days=1)).replace(day=1)
    for series in response["Results"]["series"]:
        for row in due:
            if BLS[row["t"]] != series["seriesID"]:
                continue
            obs = {item["year"]+"-"+item["period"][1:]:float(item["value"])
                   for item in series["data"] if item["value"] not in ("-", "", ".") and item["period"].startswith("M") and item["period"]!="M13"}
            _, kind, how = FRED[row["t"]]
            month = period.strftime("%Y-%m")
            if not obs or max(obs)!=month:
                continue
            value = obs[month]
            if kind!="level":
                old = period.replace(year=period.year-1) if kind=="yoy" else period-dt.timedelta(days=1)
                prior = obs.get(old.strftime("%Y-%m"))
                if not prior:
                    continue
                value = value-prior if kind=="diff" else 100*(value/prior-1)
            if math.isfinite(value):
                row.update(act=fmt(value,how),actFor=str(period),actSource="BLS")


def retain_results(rows, cached):
    lookup = {(r["d"],r["time"],r["t"]):r for r in cached if r.get("act")}
    for r in rows:
        old = lookup.get((r["d"],r["time"],r["t"]))
        if old:
            r.update({k:old[k] for k in ("act","actFor","actSource") if k in old})


def calendar(now, key, issues, prev):
    cached = prev.get("econ",[])
    box = {"econ":[r for r in cached if not r.get("source")], "econAt":prev.get("econAt")}
    events.refresh(box, lambda url, headers=None: json.loads(get(url)), now)
    if box.get("econCached"):
        issues.append("Weekly calendar unavailable")
    official, extra, gaps = awareness.official(now,get,prev.get("official",{}))
    rows = awareness.merge(box["econ"],extra)
    retain_results(rows,cached)
    if key:
        actuals(rows,now,key,issues)
    attempted = prev.get("blsAt")
    if any(r["t"] in BLS and not r.get("act") and r["d"]==str(now.date()) and
           r["time"]<=now.strftime("%H:%M") for r in rows):
        if not attempted or now-dt.datetime.fromisoformat(attempted)>=dt.timedelta(hours=1):
            attempted = now.isoformat(timespec="minutes")
            try:
                bls_results(rows,now)
            except Exception:
                issues.append("BLS update unavailable")
    return dict(econ=rows, econAt=box.get("econAt"), econCached=bool(box.get("econCached")),
                official=official, extra=extra, calendarGaps=gaps, blsAt=attempted)


def main():
    from daily import db
    now = dt.datetime.now(ET)
    watch = [r['ticker'] for r in db('tickers?select=ticker&order=created_at')] or open(
        os.path.join(os.path.dirname(__file__), 'tickers.txt')).read().split()
    prev = db(f'snapshot?ticker=eq.{ROW}&select=data')
    prev = prev[0]['data'] if prev else {}
    issues = []
    schedule = calendar(now, os.environ.get('FRED_API_KEY'), issues, prev)
    fresh = news(watch, issues)
    nexts = {r['ticker']: r['next'] for r in db('snapshot?select=ticker,next:data->earn->next&ticker=neq._pulse')}
    pulse = {
        'at': now.isoformat(timespec='minutes'),
        'items': merge(prev.get('items', []), [x for x in fresh if x['topic'] != 'Analyst'], now),
        'calls': merge(prev.get('calls', []), [x for x in fresh if x['topic'] == 'Analyst'], now, 24 * 7, MAX_CALLS),
        'desk': desk_safe(now, prev.get('desk'), issues),
        'hourly': hourly(issues) or prev.get('hourly', {}),
        **schedule,
        'context': awareness.context(now, prev.get('context', {}), issues),
        'earn': earnings_now(nexts, now, prev.get('earn'), issues),
        'quotes': quotes(watch, now, prev.get('quotes'), issues),
        'ideas': ideas(watch, now, prev.get('ideas'), issues),
    }
    pulse['issues'] = sorted(set(issues))
    db('snapshot?on_conflict=ticker', [{'ticker': ROW, 'data': pulse, 'updated_at': dt.datetime.now(dt.timezone.utc).isoformat()}],
       'resolution=merge-duplicates')
    try:
        import watch as trade_watch
        trade_watch.live_levels(db, pulse['quotes'], now)
    except Exception as e:                       # the news job must never fail because of an alert
        print('Level alerts unavailable', type(e).__name__, file=sys.stderr)
    try:                                         # the whole market, for the Today, Breakout and Falling Knife pages
        import live
        print(live.refresh(db, now))
    except Exception as e:
        print('Live prices unavailable', type(e).__name__, file=sys.stderr)
    acts = sum(1 for e in pulse['econ'] if e.get('act'))
    print(f"Saved {now:%Y-%m-%d %H:%M} ET: {len(pulse['items'])} stories, "
          f"{len(pulse['calls'])} analyst calls, {acts} economy results, "
          f"earnings {', '.join(t + ' ' + str(e['act']) for t, e in pulse['earn'].items()) or 'none'}, "
          f"quotes {len(pulse['quotes'])} (IV {sum('iv90' in q for q in pulse['quotes'].values())}). Issues: {pulse['issues'] or 'none'}")


if __name__ == '__main__':
    main()
