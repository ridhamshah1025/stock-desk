"""Daily research only. No personal data or integration with alert scoring."""

import math
from statistics import mean

import structure

WINDOW = 10
COST = 0.0005
CHECK = 252
WARMUP = 50
RULES = ("pivot", "early", "swept", "filtered", "leg5", "leg50")


def protected(bars, initial=0):
    """One continuous session. Pass an opening bias only for intraday cross-checks."""
    highs, lows, closes = (bars[k] for k in "hlc")
    bias = initial
    ref = extreme = base = guard = 0
    target = 0 if bias else None
    valid = []
    pending = None
    sweep = None

    # Mirror prices for downtrends so the same tests apply on both sides.
    def high(i):
        return highs[i] if bias > 0 else -lows[i]

    def low(i):
        return lows[i] if bias > 0 else -highs[i]

    def inside(i, previous):
        return highs[i] <= highs[previous] and lows[i] >= lows[previous]

    def pullback(i, previous):
        nonlocal pending, base
        if pending is None and low(i) < low(previous):
            pending = max(high(j) for j in range(base, i)), i
        if pending is None:
            return None
        hurdle, bottom = pending
        if low(i) < low(bottom):
            bottom = i
        pending = hurdle, bottom
        if bias * closes[i] > hurdle:
            valid.append(bottom)
            base, pending = bottom, None
            return bias * hurdle

    def advance(i):
        nonlocal ref, bias, extreme, base, guard, target, pending, sweep
        if not i or inside(i, ref):
            return None
        previous, ref = ref, i
        close = closes[i]
        if not bias:
            bias = 1 if close > highs[0] else -1 if close < lows[0] else 0
            if bias:
                guard = base = min(range(i + 1), key=low)
                extreme = max(range(i + 1), key=high)
                return "first", bias * high(0)
            return None
        if bias * close < low(guard):
            price = bias * low(guard)
            guard = target if target is not None else extreme
            bias = -bias
            extreme, target, pending, sweep = i, None, None, None
            valid.clear()
            # Rebuild pullbacks since the new protected extreme, never relabel past bars.
            base = last = guard
            for j in range(guard + 1, i + 1):
                if inside(j, last):
                    continue
                valid[:] = [k for k in valid if low(k) <= low(j)]
                pullback(j, last)
                last = j
            return "CHoCH", price
        if target is not None and bias * close > high(target):
            price = bias * high(target)
            guard = base = min(range(target, i + 1), key=low)
            extreme, target, pending, sweep = i, None, None, None
            valid.clear()
            return "BOS", price
        if high(i) > high(extreme):
            extreme = i
        if target is None:
            if valid and low(i) < max(map(low, valid)):
                price = bias * max(map(low, valid))
                target, pending, sweep = extreme, None, i
                valid.clear()
                return "IDM", price
            price = pullback(i, previous)
            if price is not None:
                return "BOS*", price

    for i in range(len(closes)):
        before = sweep
        event = advance(i)
        yield {
            "bias": bias,
            "kind": event[0] if event else None,
            "price": event[1] if event else None,
            "protected": bias * low(guard) if bias else None,
            "target": bias * high(target) if target is not None else None,
            "sweep": before if event and event[0] == "BOS" else sweep,
        }


def leg_breaks(bars, length):
    """Independent leg-length comparison inspired by LuxAlgo SMC, no chart overlays."""
    h, l, c = (bars[k] for k in "hlc")
    leg = bias = 0
    upper = lower = None
    for i in range(len(c)):
        j = i - length
        if j >= 0:
            if h[j] > max(h[j + 1 : i + 1]):
                if leg == 1:
                    upper = h[j]
                leg = 0
            elif l[j] < min(l[j + 1 : i + 1]):
                if leg == 0:
                    lower = l[j]
                leg = 1
        continuation = False
        if upper is not None and c[i - 1] <= upper < c[i]:
            continuation = bias == 1
            bias, upper = 1, None
        elif lower is not None and c[i - 1] >= lower > c[i]:
            bias, lower = -1, None
        yield continuation


def readings(bars):
    d, o, h, l, c, v = (bars[k] for k in "dohlcv")
    streams = zip(
        structure.history(bars),
        protected(bars),
        leg_breaks(bars, 5),
        leg_breaks(bars, 50),
    )
    for i, (pivot, state, short, long) in enumerate(streams):
        e = pivot["last"]
        keys = []
        if e and e["day"] == d[i] and e["kind"] == "BOS" and e["side"] == "up":
            keys.append("pivot")
        if state["bias"] == 1:
            if state["kind"] == "BOS*":
                keys.append("early")
            if state["kind"] == "BOS" and state["sweep"] is not None:
                keys.append("swept")
                if (
                    i >= 20
                    and c[i] > o[i]
                    and 2 * (c[i] - o[i]) >= h[i] - l[i] - 1e-9
                    and v[i] > sum(v[i - 20 : i]) / 20
                ):
                    keys.append("filtered")
        if short:
            keys.append("leg5")
        if long:
            keys.append("leg50")
        yield state, keys


def outcome(bars, i):
    entry = bars["o"][i + 1]
    exit_price = bars["c"][i + WINDOW]
    return {
        "day": bars["d"][i],
        "entryDay": bars["d"][i + 1],
        "entry": entry,
        "exitDay": bars["d"][i + WINDOW],
        "exit": exit_price,
        "gap": 100 * (entry / bars["c"][i] - 1),
        "net": 100 * (exit_price * (1 - COST) / (entry * (1 + COST)) - 1),
    }


def observations(bars, signals, start, end):
    """The signal and all ten later bars must lie in [start, end)."""
    for i in range(max(start, WARMUP), end - WINDOW):
        yield dict(outcome(bars, i), rules=signals[i][1])


def summarize(rows):
    # Weight each symbol's all-start mean by that rule's number of events.
    groups = {}
    for r in rows:
        groups.setdefault(r.get("ticker"), []).append(r["net"])
    controls = {t: mean(values) for t, values in groups.items()}
    result = {}
    for rule in RULES:
        selected = [r for r in rows if rule in r["rules"]]
        if not selected:
            result[rule] = {"n": 0}
            continue
        values = [r["net"] for r in selected]
        result[rule] = {
            "n": len(values),
            "losses": sum(n < 0 for n in values),
            "avg": round(mean(values), 6),
            "worst": round(min(values), 6),
            "gap": round(mean(abs(r["gap"]) for r in selected), 6),
            "baseline": round(mean(controls[r.get("ticker")] for r in selected), 6),
        }
    return result


def validate(bars):
    from sessions import xc

    days = bars["d"]
    if len(days) <= WARMUP or any(len(bars[k]) != len(days) for k in "ohlcv"):
        return False
    if (
        days
        != xc.get_calendar("XNYS")
        .sessions_in_range(days[0], days[-1])
        .strftime("%Y-%m-%d")
        .tolist()
    ):
        return False
    return all(
        0 < low <= min(op, c) <= max(op, c) <= hi < math.inf
        and math.isfinite(c)
        and math.isfinite(op)
        and 0 < v < math.inf
        for op, hi, low, c, v in zip(*(bars[k] for k in "ohlcv"))
    )


def paper_log(bars, keys, old, now):
    """Freeze only observations captured before the next open. No backfill."""
    from events import ET
    from sessions import close_at, xc

    days = bars["d"]
    today = days[-1]
    cal = xc.get_calendar("XNYS")
    log = [dict(row) for row in old]
    follows = cal.next_session(today)
    if (
        keys
        and close_at(today) <= now < cal.session_open(follows).to_pydatetime()
        and not any(r["day"] == today for r in log)
    ):
        log.append(
            {
                "day": today,
                "rules": keys,
                "captured": now.astimezone(ET).isoformat(timespec="minutes"),
                "due": cal.session_offset(today, WINDOW).date().isoformat(),
                "close": bars["c"][-1],
            }
        )
    for row in log:
        if "net" in row or row["due"] > today or row["day"] not in days:
            continue
        i = days.index(row["day"])
        if (
            bars["c"][i] != row["close"]
            or i + WINDOW >= len(days)
            or days[i + WINDOW] != row["due"]
        ):
            continue
        row.update(outcome(bars, i))
    return log[-100:]


def snapshot(bars, chart, previous, now=None):
    """The daily job passes a verified chart and untrimmed history. Offline runs never enroll."""
    log = (previous or {}).get("paper", [])
    empty = {"paper": log}
    try:
        d = bars["d"]
        if (
            not chart
            or chart["asof"] != d[-1]
            or len(d) < CHECK + WARMUP + WINDOW + 1
            or not validate(bars)
        ):
            return empty
        signals = list(readings(bars))
        last = next(
            (
                dict(
                    s, day=d[i], sweep=d[s["sweep"]] if s["sweep"] is not None else None
                )
                for i, (s, _) in reversed(list(enumerate(signals)))
                if s["kind"]
            ),
            None,
        )
        split = len(d) - CHECK

        def period(start, end):
            rows = list(observations(bars, signals, start, end))
            return {
                "start": d[start],
                "end": d[end - 1],
                "starts": len(rows),
                "results": summarize(rows),
            }

        if now is not None:
            log = paper_log(bars, signals[-1][1], log, now)
        return {
            "asof": d[-1],
            "prior": period(WARMUP, split),
            "recent": period(split, len(d)),
            "last": last,
            "today": signals[-1][1],
            "paper": log,
        }
    except (KeyError, ValueError, TypeError, IndexError, OverflowError):
        return empty
