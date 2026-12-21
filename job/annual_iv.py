"""Annual near-90D IV scores. All prices and inferred IV stay in memory."""

import datetime as dt
import json
import math
import os
import re
import time
from collections import defaultdict
from urllib.error import HTTPError
from urllib.parse import quote, urlencode
from urllib.request import Request, urlopen


def estimate(row, pair, rate=0.04):
    # Approximate European IV from the mean of call and put last sales.
    if not all(pair):
        return
    c, p = pair
    s = row["spot"]
    t = row["days"] / 365
    k = row["k"] * math.exp(-rate * t)
    if min(c, p) <= 0 or abs(c - p - s + k) > 0.015 * s:
        return
    total = c + p
    if not abs(s - k) < total < s + k:
        return
    lo, hi = 0.001, 5
    for _ in range(48):
        v = (lo + hi) / 2 * math.sqrt(t)
        d = math.log(s / k) / v + v / 2
        value = s * math.erf(d / math.sqrt(2)) - k * math.erf((d - v) / math.sqrt(2))
        if value < total:
            lo = (lo + hi) / 2
        else:
            hi = (lo + hi) / 2
    return round(50 * (lo + hi), 4) if hi < 5 else None


def bars(symbols, start, end):
    key = os.environ["APCA_API_KEY_ID"]
    secret = os.environ["APCA_API_SECRET_KEY"]
    q = {
        "symbols": ",".join(symbols),
        "timeframe": "1Day",
        "start": start,
        "end": end + "T21:15:00Z",
        "limit": 10000,
    }
    while True:
        req = Request(
            "https://data.alpaca.markets/v1beta1/options/bars?" + urlencode(q),
            headers={"APCA-API-KEY-ID": key, "APCA-API-SECRET-KEY": secret},
        )
        for retry in range(4):
            time.sleep(0.32)
            try:
                with urlopen(req, timeout=35) as f:
                    data = json.load(f)
                break
            except HTTPError as e:
                if e.code != 429 and e.code < 500 or retry == 3:
                    raise
                time.sleep(12)
        for sym, bs in (data.get("bars") or {}).items():
            for b in bs:
                if b["v"] and b["c"] > 0:
                    yield (sym, b["t"][:10]), b["c"]
        if not data.get("next_page_token"):
            return
        q["page_token"] = data["next_page_token"]


def monthly(day, cal):
    """Nearest standard monthly, then a second choice if the first has no valid pair."""
    target = day + dt.timedelta(days=90)
    choices = []
    for i in [-1, 0, 1]:
        m = target.month - 1 + i
        first = dt.date(target.year + m // 12, m % 12 + 1, 15)
        friday = first + dt.timedelta(days=(4 - first.weekday()) % 7)
        expiry = cal.date_to_session(str(friday), direction="previous").date()
        if 60 <= (expiry - day).days <= 120:
            choices.append(expiry)
    return sorted(choices, key=lambda e: abs((e - target).days))


def candidates(p):
    steps = [5, 10]
    if p < 220:
        steps.append(2.5)
    if p < 120:
        steps.append(1)
    return sorted(
        {
            step * (round(p / step) + j)
            for step in steps
            for j in range(-3, 4)
            if abs(step * (round(p / step) + j) / p - 1) <= 0.025
        },
        key=lambda k: (abs(k - p), k),
    )


def collect(t, days, cal, fetch=bars):
    if not re.fullmatch("[A-Z]{1,6}", t):
        raise ValueError("Unsupported ticker")
    choices = {day: monthly(dt.date.fromisoformat(day), cal) for day in days}
    results = {}
    for priority in (0, 1):
        groups = defaultdict(dict)
        for day, exps in choices.items():
            if day not in results and len(exps) > priority:
                groups[exps[priority]][day] = days[day]
        for exp, spots in groups.items():

            def sym(k, x, exp=exp):
                return f"{t}{exp:%y%m%d}{x}{round(k * 1000):08d}"

            strikes = {d: candidates(p) for d, p in spots.items()}
            syms = sorted(
                {sym(k, x) for ks in strikes.values() for k in ks for x in "CP"}
            )
            book = {}
            for i in range(0, len(syms), 90):
                book.update(fetch(syms[i : i + 90], min(spots), max(spots)))
            for day, p in spots.items():
                for k in strikes[day]:
                    pair = [book.get((sym(k, x), day)) for x in "CP"]
                    row = {
                        "spot": p,
                        "days": (exp - dt.date.fromisoformat(day)).days,
                        "k": k,
                    }
                    v = estimate(row, pair)
                    if v and math.isfinite(v):
                        results[day] = dict(**row, iv=v, exp=str(exp), pair=pair)
                        break
    return results


def score(results, sessions):
    end = sessions[-1]
    prior = [results[d]["iv"] for d in sessions[:-1] if d in results]
    if end not in results or len(prior) < max(225, 0.90 * (len(sessions) - 1)):
        return None
    if any(
        not any(d in results for d in sessions[i : i + 10])
        for i in range(len(sessions) - 9)
    ):
        return None
    v = results[end]["iv"]
    lo, hi = min(prior + [v]), max(prior + [v])
    if hi <= lo:
        return None
    return {
        "asOf": end,
        "start": min(results),
        "count": len(prior),
        "total": len(sessions) - 1,
        "rank": round(100 * (v - lo) / (hi - lo), 1),
        "percentile": round(100 * sum(x < v for x in prior) / len(prior), 1),
    }


def evaluate(t, s, cal):
    end = dt.date.fromisoformat(s["d"][-1])
    try:
        begin = end.replace(year=end.year - 1)
    except ValueError:
        begin = end.replace(year=end.year - 1, day=28)
    sessions = [str(x.date()) for x in cal.sessions_in_range(str(begin), str(end))]
    prices = dict(zip(s["d"], s["c"]))
    results = collect(t, {d: prices[d] for d in sessions if prices.get(d, 0) > 0}, cal)
    return score(results, sessions), results


def main():
    import exchange_calendars as xc
    from daily import db
    from outcome import record

    cal = xc.get_calendar("XNYS")
    rows = db("snapshot?select=ticker,data,updated_at&ticker=neq._pulse")
    import planning
    import fetch
    import watch
    uid, state = watch.owner_rows(db)
    plans = dict(state.get('optPlans') or {})
    snaps = {r['ticker']: r['data'] for r in rows}
    done = skipped = errors = hours = 0
    for row in rows:
        t, s = row["ticker"], row["data"]
        if not re.fullmatch("[A-Z]{1,6}", t) or not s.get("d"):
            skipped += 1
            continue
        try:
            day = s['d'][-1]
            if not planning.ensure_rank(t,s,cal):
                skipped += 1
            if not s.get('h1'):
                s['h1'] = planning.completed_bars(fetch.hourly(fetch.yf.Ticker(t)),day)
            hours += bool(s.get('h1'))
            s['planAt'] = dt.datetime.now(dt.timezone.utc).isoformat()
            s['optSetup'], private = planning.prepare(t,s,None,dt.date.fromisoformat(day),snaps,state)
            saved = db(
                "snapshot?ticker=eq."
                + t
                + "&updated_at=eq."
                + quote(row["updated_at"], safe="")
                + "&select=ticker",
                {"data": s, "updated_at": dt.datetime.now(dt.timezone.utc).isoformat()},
                "return=representation",
                method="PATCH",
            )
            if not saved:
                raise RuntimeError("Snapshot changed")
            plans[t] = private
            done += bool(s.get('annualIV'))
        except (
            RuntimeError,
            OSError,
            ValueError,
            TypeError,
            KeyError,
            ArithmeticError,
        ) as e:
            print(t, type(e).__name__, getattr(e, "code", ""), flush=True)
            errors += 1
    watch.save(db, uid, 'optPlans', plans)
    record(f"Hourly charts {hours}/{len(rows)}. Saved setup refresh only. No alerts or paper entries.")
    record(
        f"Annual IV scores current for {done}/{len(rows)} symbols. Insufficient history {skipped}. Errors {errors}."
    )
    if errors or not done:
        raise SystemExit(1)


if __name__ == "__main__":
    main()
