"""Nightly USD put screen. No account state or orders. Times are Eastern."""

import datetime as dt
import math

from earnings import local_time
from events import ET


def number(value):
    return type(value) in (float, int) and math.isfinite(value)


def capture(row, exp, delta, underlying, collected):
    """Keep pre-rounding inputs separate from the existing 25-delta helper."""

    def numeric(key):
        try:
            n = float(row.get(key))
            return n if math.isfinite(n) else None
        except (ValueError, TypeError):
            return None

    try:
        traded = row.get("lastTradeDate")
        if not traded.tzinfo:
            return None
        last = traded.astimezone(ET).isoformat()
    except (AttributeError, ValueError, TypeError):
        return None
    return {
        "exp": exp,
        "strike": numeric("strike"),
        "delta": delta,
        "contract": str(row.get("contractSymbol")),
        "size": str(row.get("contractSize")),
        "currency": str(row.get("currency")),
        "bid": numeric("bid"),
        "ask": numeric("ask"),
        "volume": numeric("volume"),
        "oi": numeric("openInterest"),
        "last": last,
        "collected": collected.isoformat(),
        "stockTime": underlying.get("regularMarketTime"),
        "stockPrice": underlying.get("regularMarketPrice"),
    }


def verified(q, ticker, price, opening, close, now):
    """Yahoo does not timestamp bid/ask. Require a same-session trade and matching chain close."""
    try:
        stamp = dt.datetime.fromtimestamp(q["stockTime"], ET)
        last = dt.datetime.fromisoformat(q["last"])
        collected = dt.datetime.fromisoformat(q["collected"])
        strike = q["strike"]
        root = ticker.replace("-", "").replace(".", "")
        code = root + q["exp"][2:].replace("-", "") + f"P{round(strike * 1000):08d}"
        return (
            q["size"] == "REGULAR"
            and q["currency"] == "USD"
            and q["contract"] == code
            and close <= stamp <= collected <= now
            and collected.date() == close.date()
            and opening <= last <= min(collected, close + dt.timedelta(minutes=15))
            and math.isclose(q["stockPrice"], price, abs_tol=0.0001)
            and number(q["bid"])
            and number(q["ask"])
            and 0 < q["bid"] < q["ask"] < strike
        )
    except (KeyError, TypeError, ValueError, OverflowError, OSError):
        return False


def context(s):
    n = len(s["d"])
    day = s["d"][-1]
    px = s["c"][-1]
    event = s["structure"].get("last")

    def support(chart):
        return next((z["lo"] for z in chart["zones"] if z["kind"] == "S"), None)

    daily, weekly = support(s), support(s["weekly"])
    if not daily or not 0 < daily < px:
        return None, "No daily support below price"
    if (
        s["knife"]
        or s.get("supBreak")
        or s["status"] == "failed"
        or (
            event
            and event["side"] == "down"
            and event["day"] >= s["d"][-5]
            and px < event["price"]
        )
    ):
        return None, "Recent breakdown or sharp decline"
    cap = daily
    breakout = s["group"] == "breakout"
    if breakout:
        line = s["fall"]
        cap = min(cap, line["a"] + line["slope"] * (line["brk"] - line["A"]))
    recent = [v["kind"] for v in s["divs"] if 0 <= n - 1 - (v["b"] + 5) < 20]
    if "Bear" in recent:
        return None, "Bearish RSI divergence"
    bottom = "Bullish RSI" if "Bull" in recent else None
    for bar in s["tails"] + s["candles"]:
        i = bar["i"]
        if i < n - 3:
            continue
        if bar["k"] in ("TT", "Tweezer top", "Doji") and s["h"][i] >= 0.98 * max(
            s["h"][i - 19 : i + 1]
        ):
            return None, "Reversal warning near a 20-day high"
        if bar["k"] in ("BT", "Tweezer bottom") and abs(s["l"][i] / daily - 1) <= 0.03:
            bottom = bottom or ("Bottoming tail" if bar["k"] == "BT" else bar["k"])
    return {
        "day": day,
        "daily": daily,
        "weekly": weekly,
        "cap": cap,
        "bottom": bottom,
        "breakout": breakout,
        "trend": s["weekly"]["momentum"],
    }, None


def screen(ticker, s, y, now):
    from sessions import close_at, fresh, xc

    day = s["d"][-1]
    date = dt.date.fromisoformat(day)
    close = close_at(day)
    cal = xc.get_calendar("XNYS")
    opening = cal.session_open(day).to_pydatetime()
    if (
        not fresh(s, date)
        or s["closeWindow"]["currency"] != "USD"
        or not s.get("structure")
        or s["structure"]["asof"] != day
        or not close <= now
        or now.date() != date
    ):
        return {"skip": "Waiting for a verified USD close"}
    report = None
    if not s["etf"]:
        report = (s.get("co") or {}).get("next")
        release = ((s.get("earn") or {}).get("next") or {}).get("d")
        stamps = [
            local_time(y["info"], "earningsTimestamp" + k) for k in ("Start", "End")
        ]
        if (
            not report
            or report != release
            or any(not t or str(t.date()) != report for t in stamps)
        ):
            return {"skip": "Earnings date missing or conflicting"}
        if report <= str(date + dt.timedelta(days=30)):
            return {"skip": "Earnings by expiry", "report": report}
    ctx, reason = context(s)
    if reason:
        return {"skip": reason}
    pool = []
    for q in y.get("options", {}).get("finder", []):
        if not q or not number(q.get("strike")) or not number(q.get("delta")):
            continue
        exp = dt.date.fromisoformat(q["exp"])
        if (
            30 <= (exp - date).days <= 45
            and -0.15 <= q["delta"] <= -0.07
            and cal.is_session(q["exp"])
        ):
            pool.append(q)
    if not pool:
        return {"skip": "No 30–45 day quotes in the delta range"}
    if report:
        pool = [q for q in pool if q["exp"] < report]
        if not pool:
            return {"skip": "Earnings by expiry", "report": report}
    pool = [
        q for q in pool if 0 < q["strike"] < ctx["daily"] and q["strike"] <= ctx["cap"]
    ]
    if not pool:
        return {"skip": "No strike below support within the limit"}
    pool = [q for q in pool if verified(q, ticker, s["c"][-1], opening, close, now)]
    if not pool:
        return {"skip": "No verified standard quote with a trade that session"}
    pool = [
        q
        for q in pool
        if number(q["volume"])
        and q["volume"] >= 10
        and number(q["oi"])
        and q["oi"] >= 100
    ]
    if not pool:
        return {"skip": "Volume or open interest too low or missing"}
    for q in pool:
        q["mid"] = (q["ask"] + q["bid"]) / 2
        q["spread"] = (q["ask"] - q["bid"]) / q["mid"]
    pool = [
        q
        for q in pool
        if q["mid"] + 1e-10 >= 0.003 * q["strike"] and q["spread"] <= 0.1 + 1e-10
    ]
    if not pool:
        return {"skip": "Credit below 0.3% or spread over 10%"}
    q = min(pool, key=lambda q: (q["spread"], abs(q["delta"]), q["exp"], q["strike"]))
    return dict(
        ctx,
        quote=q,
        report=report,
        belowWeekly=bool(ctx["weekly"] and q["strike"] < ctx["weekly"]),
    )


def snapshot(ticker, s, y, previous, now):
    """Keep one outcome per verified session. Never presume an order filled."""
    log = (previous or {}).get("history", [])
    try:
        result = screen(ticker, s, y, now)
        day = s["d"][-1]
        if (
            now.date().isoformat() == day
            and s.get("structure")
            and s["closeWindow"]
            and now.strftime("%Y-%m-%dT%H:%M") >= s["closeWindow"]["asOf"]
        ):
            q = result.get("quote")
            row = {
                "day": day,
                **(
                    {
                        k: q[k]
                        for k in ("exp", "strike", "mid", "bid", "ask", "contract")
                    }
                    if q
                    else {"skip": result["skip"]}
                ),
            }
            log = [r for r in log if r["day"] < day] + [row]
            closes = dict(zip(s["d"], s["c"]))
            for r in log:
                if r.get("exp") in closes and "close" not in r:
                    r["close"] = closes[r["exp"]]
        return dict(result, history=log[-65:])
    except (
        KeyError,
        ValueError,
        TypeError,
        IndexError,
        OverflowError,
        OSError,
        ArithmeticError,
    ):
        return {"skip": "Incomplete screening data", "history": log}
