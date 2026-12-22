"""Compare real contracts. Public scans get no journal or saved intent.
These are deterministic filters, never a forecast or a broker instruction.
"""

import datetime as dt
import math

import options_desk as od

CORE = (
    "Bull call spread",
    "Bear put spread",
    "Bull put spread",
    "Bear call spread",
    "Iron condor",
    "Iron butterfly",
    "Call butterfly",
    "Long call",
    "Long put",
)
LEAP, CSP, COVER, PUT, COLLAR = "LEAPS call", "Cash-secured put", "Covered call", "Protective put", "Collar"
STRADDLE, STRANGLE, CAL, DIAG = "Long straddle", "Long strangle", "Calendar spread", "Diagonal spread"
MOVES, SHARES, MIXED = (STRADDLE, STRANGLE), (PUT, COLLAR, COVER), (CAL, DIAG)
# Limited by set-aside cash or by shares you own, not by the risk-per-trade percentage.
OWN = (CSP, *SHARES)
ALL = (*CORE, LEAP, CSP, *SHARES, *MOVES, *MIXED)


# Independent of the displayed order. A rejected strategy cannot win by score.
def candidates(board, px, info, report, ctx):
    near = od.expiry(board, od.SELL, report)
    far = od.expiry(board, od.BUY, report)
    horizon = ctx.get("horizon", 0)
    long = min(
        (b for b in board if max(365, horizon + 90) <= b["days"] <= 1095),
        key=lambda b: abs(b["days"] - 730),
        default=None,
    )
    rows = []

    def chain(b, call):
        if not b:
            return []
        return [q for q in od.chain(b, px, call) if od.liquid([q]) and q["mid"] > 0]

    def add(name, *items):
        if any(not q for q, _ in items):
            return
        legs = [dict(q, side=s) for q, s in items]
        days = min(q["days"] for q in legs)
        expiry = min(q["exp"] for q in legs)
        signed = round(sum(q["mid"] * s for q, s in items), 2)
        if not signed or (name != COLLAR and (signed < 0) != (name in (CSP, COVER))):
            return
        # Be conservative on stock overlays, using the higher of the close and logged cost.
        net = abs(signed)
        k = legs[0]["strike"]
        basis = max(px, ctx.get("basis", 0))
        loss, gain, be, cash = net, None, [], net
        if name == CSP:
            loss, gain, be, cash = k - net, net, [k - net], k
        elif name == COVER:
            loss, gain, be, cash = basis - net, k - basis + net, [basis - net], basis
        elif name in (PUT, COLLAR):
            loss, be, cash = basis + signed - k, [basis + signed], basis + signed
            if name == COLLAR:
                gain = legs[1]["strike"] - basis - signed
        elif name in MOVES:
            be = [k - net, legs[1]["strike"] + net]
        elif name == LEAP:
            be = [k + net]
        if loss <= 0 or (gain is not None and gain <= 0):
            return
        rows.append(
            dict(
                name=name,
                legs=legs,
                days=days,
                exp=expiry,
                net=net,
                credit=signed < 0,
                cash=round(cash * 100, 2),
                maxLoss=round(loss * 100, 2),
                chance=None,
                maxProfit=None if gain is None else round(gain * 100, 2),
                be=[round(p, 2) for p in be],
                earnings=bool(report and report <= expiry),
                **({"basis": basis} if name in SHARES else {}),
            )
        )

    lower = info.get("support") or info.get("lo") or px * 0.95
    upper = info.get("resistance") or info.get("hi") or px * 1.05

    def short(b, call, level):
        options = [q for q in chain(b, call) if (q["strike"] >= level if call else q["strike"] <= level)]
        return next(iter(od.in_band(options, 0.15, 0.30, 0.25)), None)

    add(CSP, (short(near, False, min(lower, px)), -1))
    add(COVER, (short(near, True, max(px, upper, ctx.get("basis", 0))), -1))
    calls, puts = chain(far, True), chain(far, False)
    kput = od.nearest([q for q in puts if q["strike"] < px], min(lower, px * 0.98))
    add(PUT, (kput, 1))
    add(COLLAR, (kput, 1), (short(far, True, max(upper, px, ctx.get("basis", 0))), -1))
    common = {q["strike"]: q for q in puts}
    atm = od.nearest([c for c in calls if c["strike"] in common and abs(c["strike"] / px - 1) <= 0.025], px)
    if atm:
        add(STRADDLE, (common[atm["strike"]], 1), (atm, 1))
    add(
        STRANGLE,
        (od.nearest([q for q in puts if q["strike"] < px], px * 0.95), 1),
        (od.nearest([q for q in calls if q["strike"] > px], px * 1.05), 1),
    )
    deep = next(iter(od.in_band([q for q in chain(long, True) if q["strike"] < px], 0.80, 0.99, 0.85)), None)
    add(LEAP, (deep, 1))
    front = chain(near, True)
    back = {q["strike"]: q for q in calls}
    same = od.nearest([q for q in front if q["strike"] in back and abs(q["strike"] / px - 1) <= 0.025], px)
    if same and back[same["strike"]]["exp"] > same["exp"]:
        add(CAL, (same, -1), (back[same["strike"]], 1))
    sold = short(near, True, max(px, upper))
    if deep and sold and sold["strike"] > deep["strike"]:
        add(DIAG, (sold, -1), (deep, 1))
    return rows


def exit_rule(name, cr, price, legs):
    """Net premium review levels per share and calendar days before first expiry."""
    if name in (CSP, COVER):
        return price / 2, price * 2, 10
    if name == "Iron butterfly":  # large credit, so: keep a quarter, or stop at half of the most it can lose
        width = abs(legs[0]["strike"] - legs[1]["strike"])
        return price * 0.75, price + max(width - price, 0) / 2, 21
    if name == LEAP:
        return price * 1.75, price / 2, 90
    if name in MIXED:
        return price * 1.5, price / 2, 10
    if name in MOVES:
        return price * 1.5, price / 2, 30
    if name in (PUT, COLLAR):
        return (price / 2, price * 2, 14) if cr else (price * 1.5, price / 2, 14)
    if cr:
        return price / 2, price * 2, 21
    if len(legs) == 1:
        return price * 1.75, price / 2, 30
    width = abs(legs[0]["strike"] - legs[1]["strike"])
    return (price + width) / 2 if width > price else price * 1.5, price / 2, 21


GUIDE = {
    "Iron butterfly": "Both short options sit at the middle price. Take a quarter of the credit early and check assignment near expiry.",
    LEAP: "Recheck the long-term thesis and each report. Review the remaining premium 90 days before expiry.",
    CSP: "Keep cash reserved. Near the strike, confirm you still want 100 shares. Review assignment or buy back.",
    COVER: "Keep the shares available. Check dividends and whether selling them at the strike still fits.",
    PUT: "Check the stock and insurance together. Review the protection date before selling the put.",
    COLLAR: "Check the floor and upside cap against the shares. Reconcile assignment before changing either leg.",
    STRADDLE: "Compare the move with both premiums. Reprice both legs after a volatility change.",
    STRANGLE: "Review both break-evens and time decay. Check the bid on both legs before exiting.",
    CAL: "Review the near call before it expires. Reprice the later call separately and check assignment.",
    DIAG: "Check short-call assignment and the cost of closing both dates before rolling the short call.",
}


def expiry_weeks(rows):
    """Open option trades per expiry week, so a new one does not pile onto the same Friday."""
    from watch import day, legs

    out = {}
    for r in rows:
        for wk in {day(q["exp"]).isocalendar()[:2] for q in legs(r)}:
            out[wk] = out.get(wk, 0) + 1
    return out


def good_to_own(d):
    """May the app pick this stock for a sold put by itself? A fund, or a company that passes at least
    4 of 5 checks. The same rule as verdicts() in web/index.html. Not after it closed under its support."""
    if not d or d.get("supBreak"):
        return False
    if d.get("etf"):
        return True
    c = d.get("co") or {}
    quarters, years = c.get("q") or [], c.get("years") or []
    growth = quarters[-1].get("yoy") if quarters and quarters[-1].get("yoy") is not None else years[-1].get("g") if years else None
    flags = d.get("flags") or []
    tests = [
        growth is not None and growth >= 10,
        c.get("om") is not None and c["om"] >= 15,
        c.get("fcf") is not None and c["fcf"] > 0,
        c.get("ocf") is not None and c.get("ni") is not None and c["ocf"] >= c["ni"],
        bool(flags) and sum(not f.get("ok") for f in flags) <= 1,
    ]
    return sum(tests) >= 4


def context(t, state, today, d=None):
    """Only approved nightly inputs. Lab sliders and unsaved scenarios are never read."""
    from watch import day, is_open, num

    pref = (state.get("scanPrefs") or {}).get(t) or {}
    rows = [r for r in state.get("journal") or [] if isinstance(r, dict) and is_open(r)]
    settings = state.get("optSettings") or {}
    pool = cash = min(num(settings.get("cash")) or 0, num(settings.get("account", 10000)) or 0)
    held = basis = 0
    for r in rows:
        n = num(r.get("qty")) or 0
        kind = r.get("kind")
        if kind == "put":
            cash -= n * 100 * (num(r.get("strike")) or 0)
        if r.get("t") != t:
            continue
        if kind == "shares":
            held += n
            basis = max(basis, num(r.get("entry")) or 0)
        if kind == "cc" or r.get("strategy") in (COLLAR, PUT):
            held -= 100 * n
    when = day(pref.get("date"))
    price = num(pref.get("price"))
    active = bool(price and 0 < price < 1e10 and when and today < when <= today + dt.timedelta(days=1095))
    return dict(
        shares=max(0, held),
        basis=basis,
        cash=max(0, min(cash, 1e12)),
        pool=max(0, min(pool, 1e12)),
        weeks=expiry_weeks(rows),
        account=num(settings.get("account", 10000)) or 0,
        allowBuy=pref.get("buy") is True or (settings.get("autoPuts") is True and good_to_own(d)),
        allowSell=pref.get("sell") is True,
        events=pref.get("events") is True,
        view=pref.get("view") if active else None,
        price=price if active else None,
        horizon=(when - today).days if active else 0,
        expired=bool(pref.get("date") and not active),
    )


def limit_size(m, room, ctx):
    """Sold puts: cash set aside, at most a quarter of it in one stock (one contract is always allowed).
    Covered calls, protective puts, collars: 100 shares each. Everything else: the risk limits."""
    if m["name"] in OWN:
        if ctx.get("hold"):
            return 0
        if m["name"] != CSP:
            return max(0, int(ctx.get("shares", 0) // 100))
        fits = math.floor(ctx.get("cash", 0) / m["cash"])
        return max(0, min(fits, max(1, math.floor(0.25 * ctx.get("pool", 0) / m["cash"]))))
    return max(0, math.floor((room + 1e-7) / m["maxLoss"])) if m["maxLoss"] > 0 else 0


def evaluate(d, info, rank, choices, today, room, ctx, common):
    """Give each strategy a reason, including ones without an eligible quote."""
    spot = d["c"][-1]
    bucket = info["bucket"]
    high, low = rank is not None and rank > od.DEAR, rank is not None and rank < od.CHEAP
    pref, horizon, target = ctx.get("view"), ctx.get("horizon", 0), ctx.get("price")
    by_name = {c["name"]: c for c in choices}
    nxt = ((d.get("earn") or {}).get("next") or {}).get("d")
    second = (d.get("co") or {}).get("next")
    valid_report = bool(nxt and nxt >= str(today) and (not second or second == nxt))
    # An optional, user-confirmed move thesis can replace a quiet range thesis.
    move = pref == "big"
    hedge = pref == "protect"
    long = pref == "up" and horizon >= 180
    fit = {
        "Bull call spread": ("Up", not high, 85, "Upside with a cap on cost and profit"),
        "Bear put spread": ("Down", not high, 85, "Downside with a cap on cost and profit"),
        "Bull put spread": ("Up Range", high, 85, "Higher IV with support below the stock"),
        "Bear call spread": ("Down Range", high, 85, "Higher IV with resistance above the stock"),
        "Long call": ("Up", low, 75, "Low IV and a bullish trend"),
        "Long put": ("Down", low, 75, "Low IV and a bearish trend"),
        "Call butterfly": ("Range", low, 83, "Low IV with a narrow price range"),
        "Iron condor": ("Range", high, 86, "Higher IV with both short strikes beyond the range"),
        "Iron butterfly": ("Range", high, 80, "Higher IV and a tight range around the middle price"),
        LEAP: ("Up", not high, 96, "Long horizon and a deep in-the-money call"),
        CSP: ("Up Range", high, 88, "Higher IV with cash reserved to buy at support"),
        COVER: ("Up Range", high, 89, "Income on available shares above their cost"),
        PUT: ("Down Range Up", not high, 92, "Protect existing shares and keep the upside"),
        COLLAR: ("Down Range Up", True, 95 if high else 87, "Protect shares in exchange for an upside cap"),
        STRADDLE: ("Range Up Down", low, 97, "Large move thesis with both options near the money"),
        STRANGLE: ("Range Up Down", low, 95, "Large move thesis with wider break-evens"),
        CAL: ("Range", low, 81, "Quiet range and two expirations at the same strike"),
        DIAG: ("Up", not high, 90, "Long bullish exposure with a nearer short call"),
    }

    def reason(name, c):
        sides, vol, _, _ = fit[name]
        if ctx.get("expired"):
            return "Update or clear your expired scan target"
        if d.get("knife") or bucket == "Don't know":
            return "Wait for a clear stock setup"
        if info.get("early") and name in OWN:
            return "Early ideas use limited-loss trades only"
        if rank is None:
            return "Missing IV rank for this close"
        if move and name not in MOVES:
            return (
                "Needs a directional target"
                if sides in ("Up", "Down")
                else "Needs a stable range"
                if sides == "Range"
                else "Designed for share ownership or income"
            )
        if hedge and name not in (PUT, COLLAR):
            return "Does not provide the requested stock protection"
        if long and name not in (LEAP, DIAG):
            return "Your target needs a longer expiration"
        if name in MOVES and not move:
            return "Set a big move target and date in Test my idea"
        if name in SHARES and ctx.get("shares", 0) < 100:
            return "Needs 100 available shares in Journal"
        if name in (COVER, COLLAR) and not ctx.get("allowSell"):
            return "Confirm willingness to sell the shares"
        if name in (PUT, COLLAR) and not hedge and bucket != "Down":
            return "Choose share protection or wait for downside risk"
        if name == CSP and not ctx.get("allowBuy"):
            return "Confirm willingness to buy 100 shares"
        if name in (LEAP, DIAG) and not long:
            return "Needs a bullish target at least 180 days away"
        if bucket not in sides.split():
            return "Needs " + " or ".join(sides.lower().split())
        if not vol:
            return (
                "Needs IV rank above 50"
                if name in (COVER, CSP, "Bull put spread", "Bear call spread", "Iron condor", "Iron butterfly")
                else "Needs IV rank below 25"
                if name in (*MOVES, CAL, "Long call", "Long put", "Call butterfly")
                else "IV rank above 50"
            )
        if pref in ("up", "down", "flat") and (
            dict(up="Up", down="Down", flat="Range")[pref] != bucket
            or (pref == "up" and target <= spot)
            or (pref == "down" and target >= spot)
            or (pref == "flat" and not info["lo"] <= target <= info["hi"])
        ):
            return "Target conflicts with the direction or range"
        if bucket == "Range" and name in ("Bull put spread", "Bear call spread") and not od.at_edge(info, name):
            return "Wait for the price to reach the " + ("bottom" if name.startswith("Bull") else "top") + " of the range"
        if not c:
            return "No qualifying strikes and expirations with usable quotes"
        if not od.liquid(c["legs"]):
            return "Wide spread or too few open contracts"
        if any(q.get("traded") != str(today) for q in c["legs"]):
            return "A leg has no confirmed trade at this close"
        if any(q.get("iv") is None or not 0.01 < q["iv"] < 5 for q in c["legs"]):
            return "Verify implied volatility for each leg"
        if not d.get("etf") and not valid_report:
            return "Verify missing, past or conflicting earnings date"
        if nxt and nxt <= max(q["exp"] for q in c["legs"]):
            if (
                name not in (LEAP, DIAG)
                or not ctx.get("events")
                or nxt <= str(today + dt.timedelta(days=7))
                or (name == DIAG and nxt <= c["exp"])
            ):
                return (
                    "Confirm long-term earnings reviews"
                    if name in (LEAP, DIAG) and not ctx.get("events")
                    else "Earnings before the planned exit"
                )
        if name == DIAG and c["net"] >= c["legs"][0]["strike"] - c["legs"][1]["strike"]:
            return "Debit consumes the full distance between strikes"
        if name == CSP and ctx.get("cash", 0) < c["cash"]:
            return f"Reserve ${c['cash']:,.0f} for assignment"
        if name == "Long put" and len(d["c"]) >= 6 and spot < 0.90 * d["c"][-6]:
            return "Sharp recent drop · avoid chasing a put"
        if name in MOVES:
            distance = abs(target - spot)
            iv = sum(q["iv"] for q in c["legs"]) / 2
            if distance <= max(spot * iv * math.sqrt(horizon / 365), *(abs(p - spot) for p in c["be"])):
                return "Move must clear implied movement and both break-evens"
        if name in ("Long call", "Long put"):
            q = c["legs"][0]
            if abs(c["be"][0] - spot) > spot * q["iv"] * math.sqrt(q["days"] / 365):
                return "Break-even outside the implied move"
        if target and name in ("Long call", "Long put", "Bull call spread", "Bear put spread", LEAP):
            if (target - c["be"][0]) * (1 if bucket == "Up" else -1) <= 0:
                return "Your target falls short of break-even"
        review = c["exits"]["review"]
        if review <= str(today):
            return "Already inside the exit window"
        if horizon and name != DIAG and str(today + dt.timedelta(days=horizon)) > review:
            return "Target date is after the planned review"
        if not c["size"] and name in OWN:
            return ctx.get("hold") or "Check set-aside cash or available shares"
        if not c["size"]:
            return f"Needs ${c['maxLoss']:,.2f} per set within risk limits"
        return next((q["txt"] for q in common if not q["ok"]), None)

    results = []
    for name in ALL:
        c = by_name.get(name)
        if c:
            c["size"] = limit_size(c, room, ctx)
            c["exits"] = od.exits(c, today)
            c["acrossReports"] = bool(
                name in (LEAP, DIAG) and ctx.get("events") and nxt and nxt <= max(q["exp"] for q in c["legs"])
            )
        block = reason(name, c)
        _, _, score, why = fit[name]
        if not block:
            if (
                target
                and name in ("Long call", "Long put")
                and abs(target - spot) > spot * c["legs"][0]["iv"] * math.sqrt(horizon / 365)
            ):
                score += 15
            if name == STRANGLE and c["net"] < 0.65 * by_name.get(STRADDLE, c)["net"]:
                score += 3
            score -= min(8, round(50 * max(q["gap"] for q in c["legs"])))
            if room and name not in OWN:
                score -= round(3 * c["maxLoss"] / room)
        results.append(
            {"name": name, "ok": not block, "why": block or why, "priority": score if not block else 0}
        )
    results.sort(key=lambda r: -r["priority"])
    return results, by_name.get(results[0]["name"]) if results[0]["ok"] else None
