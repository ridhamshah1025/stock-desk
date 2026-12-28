"""Earnings trades: a separate plan for stocks that report within a week.

Compare the move the options price in with the stock's own last moves, use limited-loss trades only,
half the normal size, and leave the first session after the report. No clear difference = wait until
after the report. A routine in our own words, not a tested edge: the paper log measures it.
"""

import datetime as dt
import math

import options_desk as od

PREFIX = "Earnings · "


def calendar():
    # Loaded late: daily.py --check runs before any package is installed.
    from sessions import xc

    return xc.get_calendar("XNYS")


def following(day):
    return str(calendar().next_session(str(day)).date())


def times(report):
    """(last session to enter, first session after the report) from the report day and its time."""
    cal = calendar()
    day, session = report["d"], report.get("session")
    name = lambda x: str(x.date())
    if not cal.is_session(day):
        return name(cal.date_to_session(day, direction="previous")), name(cal.date_to_session(day, direction="next"))
    enter = day if session == "after" else name(cal.previous_session(day))
    leave = day if session == "before" else name(cal.next_session(day))
    return enter, leave


def read(priced, past):
    """'small': it usually moves less than priced. 'big': it usually moves more. None: no clear difference."""
    last = past[:4]
    if len(last) < 4:
        return None
    if all(m < priced for m in last) and sum(m < priced for m in past) >= 0.75 * len(past):
        return "small"
    if all(m > priced for m in last):
        return "big"
    return None


def near_strike(qs, level, above):
    """First strike just outside the level."""
    side = [q for q in qs if (q["strike"] >= level if above else q["strike"] <= level)]
    return min(side, key=lambda q: abs(q["strike"] - level), default=None)


def shape(name, legs, b, spot, iv, credit):
    net = round(sum(q["side"] * q["mid"] for q in legs) * (-1 if credit else 1), 2)
    if net <= 0 or not od.liquid(legs):
        return None
    pay = lambda s: 100 * (sum(q["side"] * max(0, s - q["strike"] if q["type"] == "C" else q["strike"] - s) for q in legs)
                           + (net if credit else -net))
    ks = sorted({q["strike"] for q in legs})
    ends = [pay(s) for s in (0, *ks, ks[-1] * 10)]
    loss, open_top = -min(ends), pay(ks[-1] * 10) > pay(ks[-1]) + 1
    if loss <= 0:
        return None
    grid = [spot * (0.5 + i / 1000) for i in range(1001)]
    be = [round(x - pay(x) * (y - x) / (pay(y) - pay(x)), 2) for x, y in zip(grid, grid[1:]) if (pay(x) > 0) != (pay(y) > 0)]
    if not be:
        return None
    return {"name": PREFIX + name, "legs": legs, "credit": credit, "net": net, "maxLoss": round(loss),
            "maxProfit": None if open_top else round(max(ends)), "be": be, "cash": round(loss), "chance": None,
            "exp": b["exp"], "days": b["days"], "earnings": True}


def builds(kind, bucket, b, spot, em, iv, budget):
    """Limited-loss choices for the reading, best fit for the money first."""
    calls, puts = od.chain(b, spot, True), od.chain(b, spot, False)
    out = []
    if kind == "small":
        sp, sc = near_strike(puts, spot - em, False), near_strike(calls, spot + em, True)
        made = []
        if sp and sc:
            for lp in sorted((q for q in puts if q["strike"] < sp["strike"]), key=lambda q: -q["strike"])[:6]:
                lc = od.nearest([q for q in calls if q["strike"] > sc["strike"]], sc["strike"] + sp["strike"] - lp["strike"])
                if lc:
                    made.append(shape("Iron condor", [dict(lp, side=1), dict(sp, side=-1), dict(sc, side=-1), dict(lc, side=1)], b, spot, iv, True))
        made = [m for m in made if m]
        if made:
            out.append(od.fit(made, lambda m: m["maxLoss"], budget))
        by, mid = {q["strike"]: q for q in calls}, od.nearest(calls, spot)
        flies = []
        for low in sorted((q for q in calls if mid and q["strike"] < mid["strike"]), key=lambda q: -q["strike"])[:8]:
            high = by.get(2 * mid["strike"] - low["strike"])
            if high:
                flies.append(shape("Call butterfly", [dict(low, side=1), dict(mid, side=-1), dict(mid, side=-1), dict(high, side=1)], b, spot, iv, False))
        flies = [m for m in flies if m]
        if flies:
            out.append(od.fit(flies, lambda m: m["maxLoss"], budget))
    elif kind == "big":
        p, c = near_strike(puts, spot - em, False), near_strike(calls, spot + em, True)
        if p and c:
            out.append(shape("Long strangle", [dict(p, side=1), dict(c, side=1)], b, spot, iv, False))
    elif bucket in ("Up", "Down"):
        call = bucket == "Up"
        qs = calls if call else puts
        buy = od.nearest(qs, spot)
        far = sorted((q for q in qs if buy and 0 < (q["strike"] - buy["strike"]) * (1 if call else -1) <= 1.1 * em),
                     key=lambda q: abs(q["strike"] - buy["strike"]))
        made = [shape("Bull call spread" if call else "Bear put spread", [dict(buy, side=1), dict(q, side=-1)], b, spot, iv, False) for q in far]
        made = [m for m in made if m]
        if made:
            out.append(od.fit(made, lambda m: m["maxLoss"], budget))
    return [m for m in out if m]


def front(board, leave, today):
    """The first expiry that covers the report, with only the quotes that traded today."""
    b = min((b for b in board or [] if b["exp"] >= leave and b["days"] <= 20), key=lambda b: b["days"], default=None)
    return b and dict(b, **{s: [r for r in b[s] if len(r) > 6 and r[6] == str(today)] for s in ("calls", "puts")})


def expected_move(d, board, today):
    """(report day, % move the options price in) at tonight's close. Saved every night until the report, so the last value
    is the one from the close before the news. From the report day on, the price already knows."""
    report = (d.get("earn") or {}).get("next") or {}
    if d.get("etf") or not report.get("d") or not 0 < (dt.date.fromisoformat(report["d"]) - today).days <= 10:
        return None
    b = front(board, times(report)[1], today)
    iv = od.atm_iv(b, d["c"][-1]) if b else None
    return (report["d"], round(100 * iv * math.sqrt(max(b["days"], 1) / 365), 1)) if iv else None


def straddle(d, board, today):
    """What a call plus a put costs at the strike nearest the price, for the first expiry after the report: the move
    traders pay for. Shown on the calendar and in the messages. The trade plan keeps its own estimate (expected_move)."""
    report = (d.get("earn") or {}).get("next") or {}
    if d.get("etf") or not report.get("d") or not 0 < (dt.date.fromisoformat(report["d"]) - today).days <= 10:
        return None
    leave, spot = times(report)[1], d["c"][-1]
    b = front(board, leave, today)
    if not b:
        return None
    base = {"d": report["d"], "at": str(today)}
    if (dt.date.fromisoformat(b["exp"]) - dt.date.fromisoformat(leave)).days > 10:
        return dict(base, none=True)                    # no weekly options: the price holds much more than the report
    mid = {s: {r[0]: (r[1] + r[2]) / 2 for r in b[s] if r[1] and r[2] and r[2] >= r[1]} for s in ("calls", "puts")}
    k = min(mid["calls"].keys() & mid["puts"].keys(), key=lambda x: abs(x - spot), default=None)
    if k is None or abs(k / spot - 1) > 0.05:
        return None                                     # no price near the stock: say "not found", never guess
    usd = mid["calls"][k] + mid["puts"][k]
    return dict(base, usd=round(usd, 2), pct=round(100 * usd / spot, 1), exp=b["exp"])


def straddle_text(d):
    now = d.get("earnNow") or {}
    if now.get("d") != ((d.get("earn") or {}).get("next") or {}).get("d"):
        now = {}
    return ("no weekly options" if now.get("none") else
            f"options expect ±${now['usd']:,.2f} (±{now['pct']}%) by {now['exp']}, prices of {now['at']}" if now else
            "options move not found")


def report_line(t, d, when):
    """One stock for the "reports this week" messages: day, time, price, the move the options price in, the last moves."""
    from earnings import message_time

    earn = d.get("earn") or {}
    planned = (earn.get("next") or {}).get("d")
    time = message_time(d) if planned == when else f"another source says {planned}, check it" if planned else "time unknown"
    past = [f"{r['day']:+.1f}%" for r in (earn.get("rows") or [])[:4] if r.get("day") is not None]
    return ' · '.join([f"{t} {dt.date.fromisoformat(when):%a %b} {int(when[8:])}", time, f"${d['c'][-1]:,.2f}", straddle_text(d),
                       *([f"last {len(past)} moves {', '.join(past)}"] if past else [])])


def plan(d, board, today, room, setup):
    """The plan for one stock, or None when no report is close. `room` is the normal risk room in dollars."""
    report = (d.get("earn") or {}).get("next") or {}
    if d.get("etf") or not report.get("d") or not 0 <= (dt.date.fromisoformat(report["d"]) - today).days <= 8:
        return None
    enter, leave = times(report)
    if enter <= str(today):                         # tonight's run is already past the last chance to enter
        return None
    b = fresh = front(board, leave, today)
    past = [abs(r["day"]) for r in d["earn"].get("rows") or [] if r.get("day") is not None][:8]
    out = {"asof": str(today), "report": report["d"], "session": report.get("session"), "enterBy": enter, "exitOn": leave,
           "past": past[:4], "checks": [], "main": None}
    chk = lambda k, ok, txt: out["checks"].append({"k": k, "ok": bool(ok), "txt": txt})
    spot = d["c"][-1]
    iv = od.atm_iv(fresh, spot) if fresh else None
    sure = report.get("session") in ("before", "after") and not report.get("estimated")
    chk("Date", sure, f"{report['d']} {report.get('session') or 'time unknown'}" + ("" if sure else " · confirm it with the company first"))
    if not iv:
        chk("Prices", False, "No usable option prices for the first expiry after the report")
        return dict(out, verdict="Wait", why=out["checks"][-1]["txt"])
    em = spot * iv * math.sqrt(max(b["days"], 1) / 365)
    priced = 100 * em / spot
    kind = read(priced, past)
    word = {"small": "It usually moves less than priced in", "big": "It usually moves more than priced in"}.get(kind)
    # An early breakout is practice only: it never gives an earnings trade its direction.
    bucket = setup.get("bucket") if not setup.get("early") and any(c["k"] == "Reason" and c["ok"] for c in setup.get("checks") or []) else None
    out.update(priced=round(priced, 1), move=round(em, 2), kind=kind, exp=b["exp"])
    text = f"Options price in ±{priced:.0f}% (±${em:,.2f}). Last {len(past[:4])} reports: " + ", ".join(f"{m:.0f}%" for m in past[:4])
    ok = bool(kind or bucket in ("Up", "Down")) and len(past) >= 4
    chk("Move", ok, text + (f". {word}." if word else ". No clear difference" + (f": only the {bucket.lower()} idea is left." if bucket in ("Up", "Down") else ".")))
    # Both sides bought right before the report cost the most: leave at least one session in between.
    late = kind == "big" and following(today) >= enter
    made = builds(kind, bucket, fresh, spot, em, iv, room / 2) if ok and not late else []
    if late:
        chk("Timing", False, "Too close to the report to buy both sides: options are at their most expensive")
    m = made[0] if made else None
    if m:
        m["size"] = math.floor((room / 2 + 1e-7) / m["maxLoss"])
        m["exits"] = {"review": leave, "time": f"Out on the morning of {leave}, win or lose"}
        out["main"], out["choices"] = m, made
        chk("Trade", True, "Loss is limited and every leg is easy to trade")
        chk("Half size", m["size"] >= 1, f"{m['size']} contract{'s' * (m['size'] != 1)} · half your normal risk is ${room / 2:,.0f} · one can lose ${m['maxLoss']:,}")
    elif ok and not late:
        chk("Trade", False, "No limited-loss trade with easy-to-trade strikes")
    bad = next((c for c in out["checks"] if not c["ok"]), None)
    out["verdict"] = "Wait" if bad else "Earnings setup"
    out["why"] = (bad["txt"] if bad["k"] != "Move" else text + ". No clear difference: wait until after the report.") if bad else text + (f". {word}." if word else ".")
    return out


def resize(p, room):
    """Same close, new risk room: only the number of contracts can change."""
    if not p or not p.get("main"):
        return p
    m = dict(p["main"], size=math.floor((room / 2 + 1e-7) / p["main"]["maxLoss"]))
    checks = [dict(c, ok=m["size"] >= 1, txt=f"{m['size']} contract{'s' * (m['size'] != 1)} · half your normal risk is ${room / 2:,.0f} · one can lose ${m['maxLoss']:,}")
              if c["k"] == "Half size" else c for c in p["checks"]]
    bad = next((c for c in checks if not c["ok"]), None)
    return dict(p, main=m, checks=checks, verdict="Wait" if bad else "Earnings setup", why=bad["txt"] if bad else p["why"])


def digest_line(t, p):
    m = p["main"]
    legs = " / ".join(f"{'+' if q['side'] > 0 else '-'}{q['strike']:g}{q['type']}" for q in m["legs"])
    return (f"{t} · {m['name']} {legs} {m['exp']} · {'collect' if m['credit'] else 'pay'} ${100 * m['net']:,.0f} · most it can lose ${m['maxLoss']:,} · "
            f"{m['size']} at half size\n  {p['why']}\n  Enter by the close on {p['enterBy']}. Out on the morning of {p['exitOn']}.")
