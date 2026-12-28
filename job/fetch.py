"""Free Yahoo data for one ticker (from tools/fetch_yahoo_v1.py)."""
import json, math, os, sys, time, datetime as dt
from zoneinfo import ZoneInfo
from put_finder import capture
from events import ET
import yfinance as yf
import pandas as pd



def clean(v):
    if v is None:
        return None
    if isinstance(v, (float, int)):
        return None if (isinstance(v, float) and (math.isnan(v) or math.isinf(v))) else v
    if isinstance(v, (pd.Timestamp, dt.date, dt.datetime)):
        return str(v)[:10]
    try:
        f = float(v)
        return None if math.isnan(f) else f
    except Exception:
        return str(v)


def frame(df):
    """financial statement frame (rows = items, cols = dates) -> {item: {date: value}}"""
    if df is None or len(df) == 0:
        return {}
    out = {}
    for item, row in df.iterrows():
        out[str(item)] = {str(c)[:10]: clean(v) for c, v in row.items() if clean(v) is not None}
    return out


def ncdf(x):
    return 0.5 * (1 + math.erf(x / math.sqrt(2)))


def bs_delta(S, K, T, iv, call=True, r=0.04):
    if not (S and K and T > 0 and iv and iv > 0):
        return None
    d1 = (math.log(S / K) + (r + iv * iv / 2) * T) / (iv * math.sqrt(T))
    return ncdf(d1) if call else ncdf(d1) - 1


def board(exp, days, calls, puts, spot):
    """Strikes within 30% of the stock: [strike, bid, ask, iv, open interest, volume, last trade date]. Memory only."""
    side = {}
    for key, rows in (("calls", calls), ("puts", puts)):
        side[key] = [[float(r.strike), clean(r.bid), clean(r.ask), clean(r.impliedVolatility),
                      clean(r.openInterest), clean(r.volume), clean(getattr(r,'lastTradeDate',None))]
                     for _, r in rows.iterrows() if spot and abs(r.strike / spot - 1) <= 0.3]
    return {"exp": exp, "days": days, **side}


def options(t, spot, report=None):
    res = {"expiries": [], "atm": [], "leaps": [], "puts": [], "finder": []}
    try:
        exps = list(t.options)
    except Exception as e:
        res["error"] = str(e)
        return res
    res["expiries"] = exps
    today = dt.datetime.now(ET).date()
    days = [(e, (dt.date.fromisoformat(e) - today).days) for e in exps]
    pick = set()
    for target in (30, 90, 180, 365):
        if days:
            pick.add(min(days, key=lambda x: abs(x[1] - target))[0])
    leaps = [e for e, d in days if d >= 300]
    pick.update(leaps)
    pick.update([e for e, d in days if 20 <= d <= 60])
    # Options engine: expiries 21-100 days out (selling 30-45, buying 60-90, with room to dodge earnings)
    pick.update([e for e, d in days if 21 <= d <= 100])
    # First expiry after a report that is close: the earnings plan needs it.
    event = min((x for x in days if report and x[0] > report and x[1] <= 20), key=lambda x: x[1], default=None)
    if event:
        pick.add(event[0])
    res["board"] = []
    # one expiry of 60-105 days for the trade plan card
    swing = min([x for x in days if 60 <= x[1] <= 105], key=lambda x: abs(x[1] - 75), default=None)
    if swing:
        pick.add(swing[0])
    for e, d in days:
        if e not in pick:
            continue
        try:
            ch = t.option_chain(e)
        except Exception:
            continue
        collected = dt.datetime.now(ET)
        T = d / 365
        calls, puts = ch.calls, ch.puts
        # ATM IV: average of call and put IV at the strike nearest spot
        try:
            k = calls.iloc[(calls.strike - spot).abs().argsort()[:1]]
            p = puts.iloc[(puts.strike - spot).abs().argsort()[:1]]
            ivs = [float(x) for x in (k.impliedVolatility.iloc[0], p.impliedVolatility.iloc[0]) if x and x > 0.01]
            res["atm"].append({"exp": e, "days": d, "strike": float(k.strike.iloc[0]),
                               "iv": round(sum(ivs) / len(ivs) * 100, 1) if ivs else None})
        except Exception:
            pass
        if 21 <= d <= 100 or d >= 365 or (event and e == event[0]):
            res["board"].append(board(e, d, calls, puts, spot))
        if swing and e == swing[0]:
            s = {"exp": e, "days": d, "calls": [], "puts": []}
            for key, rows, is_call in (("calls", calls, True), ("puts", puts, False)):
                for _, r in rows.iterrows():
                    bid, ask, iv = clean(r.bid), clean(r.ask), clean(r.impliedVolatility)
                    if not bid or not ask:
                        continue
                    de = bs_delta(spot, r.strike, T, iv, call=is_call)
                    if de is None or not (0.45 <= abs(de) <= 0.75):
                        continue
                    mid = (bid + ask) / 2
                    s[key].append({"strike": float(r.strike), "mid": round(mid, 2), "delta": round(de, 2),
                                   "oi": clean(r.openInterest), "spread_pct": round((ask - bid) / mid * 100, 1)})
            res["swing"] = s
        if 20 <= d <= 60:
            for _, r in puts.iterrows():
                bid, ask, iv = clean(r.bid), clean(r.ask), clean(r.impliedVolatility)
                if not bid or not ask:
                    continue
                de = bs_delta(spot, r.strike, T, iv, call=False)
                if de is not None and 30 <= d <= 45 and -0.15 <= de <= -0.07:
                    quote = capture(r, e, de, getattr(ch, "underlying", None) or {}, collected)
                    if quote:
                        res["finder"].append(quote)
                if de is None or not (-0.4 <= de <= -0.1):
                    continue
                mid = (bid + ask) / 2
                res["puts"].append({"exp": e, "days": d, "strike": float(r.strike), "mid": round(mid, 2),
                                    "delta": round(de, 2), "iv": round(iv * 100, 1),
                                    "spread_pct": round((ask - bid) / mid * 100, 1)})
        if e in leaps:
            for _, r in calls.iterrows():
                bid, ask, iv = clean(r.bid), clean(r.ask), clean(r.impliedVolatility)
                if not ask or ask <= 0:
                    continue
                mid = (bid + ask) / 2 if bid else ask
                de = bs_delta(spot, r.strike, T, iv)
                if de is None or not (0.55 <= de <= 0.9):
                    continue
                res["leaps"].append({"exp": e, "days": d, "strike": float(r.strike), "bid": bid, "ask": ask,
                                     "mid": round(mid, 2), "iv": round(iv * 100, 1), "delta": round(de, 2),
                                     "oi": clean(r.openInterest), "be": round(r.strike + mid, 2),
                                     "be_pct": round((r.strike + mid) / spot * 100 - 100, 1),
                                     "spread_pct": round((ask - bid) / mid * 100, 1) if bid else None})
    return res


def news(t, *, strict=False):
    """Latest Yahoo headlines. Text comes from outside: the page escapes it."""
    out = []
    try:
        for x in t.news or []:
            c = x.get("content") or x
            url = ((c.get("canonicalUrl") or {}).get("url") or (c.get("clickThroughUrl") or {}).get("url") or "")
            if c.get("title") and url.startswith("https://"):
                out.append({"t": c["title"], "src": (c.get("provider") or {}).get("displayName"),
                            "at": str(c.get("pubDate") or ""), "url": url})
    except Exception as e:
        if strict:
            raise
        print("news failed:", e, file=sys.stderr)
    return sorted(out, key=lambda n: n["at"], reverse=True)[:8]


def fill_last(h, info):
    """In the evening Yahoo can leave today's daily row blank: take it from the quote of the same day."""
    at = info.get("regularMarketTime")
    if len(h) == 0 or not at or not pd.isna(h["Close"].iloc[-1]):
        return
    if str(dt.datetime.fromtimestamp(at, ZoneInfo("America/New_York")).date()) != str(h.index[-1])[:10]:
        return
    for col, key in (("Open", "regularMarketOpen"), ("High", "regularMarketDayHigh"), ("Low", "regularMarketDayLow"),
                     ("Close", "regularMarketPrice"), ("Volume", "regularMarketVolume")):
        if info.get(key):
            h.loc[h.index[-1], col] = info[key]


def next_report(d):
    """The next report day when it is within 10 days, else None."""
    today = dt.datetime.now(ET).date()
    rows = d["earn_dates"] if isinstance(d.get("earn_dates"), list) else []
    ahead = sorted(r["date"][:10] for r in rows if r.get("Reported EPS") is None and r["date"][:10] >= str(today))
    return ahead[0] if ahead and (dt.date.fromisoformat(ahead[0]) - today).days <= 10 else None


def one(sym):
    t = yf.Ticker(sym)
    d = {"ticker": sym, "fetched": str(dt.datetime.now())[:16]}
    h = t.history(period="10y", interval="1d", auto_adjust=False)
    try:
        d["info"] = {k: clean(v) for k, v in t.info.items() if not isinstance(v, (list, dict))}
    except Exception as e:
        d["info"] = {"error": str(e)}
    fill_last(h, d["info"])
    h = h.dropna(subset=["Open", "High", "Low", "Close"])   # Yahoo sometimes sends a blank row for today
    h["Volume"] = h["Volume"].fillna(0)
    rows = [[str(i)[:10], round(r.Open, 4), round(r.High, 4), round(r.Low, 4), round(r.Close, 4), int(r.Volume)]
            for i, r in h.iterrows()]
    # Every rule reads the last five years. The older rows are only for the 200-week line.
    start = str((h.index[-1] - pd.DateOffset(years=5)).date())
    d["daily"], d["older"] = [r for r in rows if r[0] >= start], [r for r in rows if r[0] < start]
    spot = d["daily"][-1][4]
    for name, attr in [("income_a", "income_stmt"), ("income_q", "quarterly_income_stmt"),
                       ("cash_a", "cashflow"), ("cash_q", "quarterly_cashflow"),
                       ("bal_a", "balance_sheet"), ("bal_q", "quarterly_balance_sheet")]:
        try:
            d[name] = frame(getattr(t, attr))
        except Exception as e:
            d[name] = {"error": str(e)}
    for name, attr in [("earn_est", "earnings_estimate"), ("rev_est", "revenue_estimate"),
                       ("eps_trend", "eps_trend"), ("growth_est", "growth_estimates"),
                       ("rec_summary", "recommendations_summary"), ("targets", "analyst_price_targets")]:
        try:
            v = getattr(t, attr)
            if isinstance(v, pd.DataFrame):
                v = {str(i): {str(c): clean(x) for c, x in row.items()} for i, row in v.iterrows()}
            elif isinstance(v, dict):
                v = {k: clean(x) for k, x in v.items()}
            d[name] = v
        except Exception as e:
            d[name] = {"error": str(e)}
    try:
        ud = t.upgrades_downgrades
        ud = ud[ud.index >= pd.Timestamp(dt.date.today() - dt.timedelta(days=180))] if ud is not None else None
        d["updown"] = [{"date": str(i)[:10], **{c: clean(v) for c, v in r.items()}} for i, r in ud.iterrows()] if ud is not None else []
    except Exception as e:
        d["updown"] = {"error": str(e)}
    try:
        ed = t.get_earnings_dates(limit=12)
        d["earn_dates"] = [
            {"date": i.tz_convert("America/New_York").strftime("%Y-%m-%d %H:%M") if i.tzinfo else str(i)[:10],
             **{c: clean(v) for c, v in r.items()}}
            for i, r in ed.iterrows() if pd.notna(i)
        ]
    except Exception as e:
        d["earn_dates"] = {"error": str(e)}
    d["hourly"] = hourly(t)
    d["news"] = news(t)
    d["options"] = options(t, spot, next_report(d))
    return d


SECTOR = {'Technology': 'XLK', 'Communication Services': 'XLC', 'Consumer Cyclical': 'XLY', 'Consumer Defensive': 'XLP',
          'Healthcare': 'XLV', 'Financial Services': 'XLF', 'Industrials': 'XLI', 'Energy': 'XLE', 'Utilities': 'XLU',
          'Real Estate': 'XLRE', 'Basic Materials': 'XLB'}


def closes(sym):
    return [round(x, 4) for x in yf.Ticker(sym).history(period="2y", interval="1d", auto_adjust=False)["Close"].dropna()]


def dated_closes(symbols):
    """{symbol: {day: close}} for the last two months, with tonight's close filled in when Yahoo leaves it blank."""
    out = {}
    for sym in symbols:
        t = yf.Ticker(sym)
        h = t.history(period="2mo", interval="1d", auto_adjust=False)
        if len(h) and pd.isna(h["Close"].iloc[-1]):
            fill_last(h, t.info)
        out[sym] = {str(i)[:10]: round(float(x), 4) for i, x in h["Close"].dropna().items()}
    return out


def hourly(t):
    try:
        hh = t.history(period="1mo", interval="60m", auto_adjust=False).dropna(subset=["Open","High","Low","Close"])
        return [[i.tz_convert("America/New_York").strftime("%Y-%m-%d %H:%M"),
                 *[round(float(row[k]), 4) for k in ("Open","High","Low","Close")]] for i,row in hh.iterrows()]
    except Exception:
        return []
