"""Private limits are applied after building a separate public, example-sized setup."""

import math
from collections import Counter

import annual_iv
import earn_trade
import history
import hour_chart
import options_desk as od
import selection
import watch


def completed_bars(rows, close):
    clean = [
        r
        for r in rows or []
        if isinstance(r, list)
        and len(r) >= 5
        and r[0][:10] <= close
        and all(isinstance(v, (int, float)) and math.isfinite(v) and v > 0 for v in r[1:5])
    ]
    return hour_chart.bars(clean) if clean and clean[-1][0][:10] == close else None


def ensure_rank(t, d, cal):
    if (d.get("annualIV") or {}).get("asOf") != d["d"][-1]:
        d.pop("annualIV", None)
        try:
            result, pairs = annual_iv.evaluate(t, d, cal)
            if result:
                d["annualIV"] = dict(result, replay=history.replay(pairs))
        except Exception as e:
            print(t, "annual IV unavailable", type(e).__name__)
    return d.get("annualIV")


def fresh_plan(d, close):
    return (d.get("optSetup") or {}).get("asof") == str(close) == d["d"][-1]


def loss(x):
    """Conservative budget. Only recognized paired-call structures can use a two-date debit."""
    qty, e = watch.num(x.get("qty")), watch.num(x.get("entry"))
    k = x.get("kind")
    if not qty or qty <= 0 or not e or e <= 0 or not math.isfinite(qty * e):
        return None
    if k == "shares":
        return qty * e
    if not qty.is_integer():
        return None
    if k in ("call", "longput"):
        return qty * 100 * e
    if k == "cc":
        return 0  # inventory checked in budget, full share cost already included
    if k == "put":
        strike = watch.num(x.get("strike"))
        return qty * 100 * (strike - e) if strike and strike > e else None
    if k != "multi" or x.get("net") not in ("credit", "debit"):
        return None
    ls = watch.legs(x)
    if (
        len(ls) < 2
        or len(ls) != len(x.get("legs") or [])
        or any(q["strike"] <= 0 for q in ls)
        or any(str(q.get("side")) not in ("1", "-1", "buy", "sell") for q in x["legs"])
    ):
        return None
    name = x.get("strategy")
    if len({q["exp"] for q in ls}) != 1:
        if len(ls) != 2:
            return None
        first, last = sorted(ls, key=lambda q: q["exp"])
        valid = (
            name in selection.MIXED
            and len(ls) == 2
            and first["side"] == -1
            and last["side"] == 1
            and first["type"] == last["type"] == "C"
            and not watch.credit(x)
            and (
                first["strike"] == last["strike"] if name == selection.CAL else first["strike"] > last["strike"]
            )
        )
        return qty * 100 * e if valid else None
    if name == selection.COLLAR:
        if len(ls) != 2 or sorted((q["side"], q["type"]) for q in ls) != [(-1, "C"), (1, "P")]:
            return None
        call, put = sorted(ls, key=lambda q: q["side"])
        if call["strike"] <= put["strike"]:
            return None
        return 0 if watch.credit(x) else qty * 100 * e  # share cost counted separately
    if sum(q["side"] for q in ls if q["type"] == "C") < 0:
        return None
    low = min(watch.intrinsic(ls, s) for s in [0] + [q["strike"] for q in ls])
    risk = (-e if watch.credit(x) else e) - low
    return qty * 100 * risk if risk > 0 else None


def group(d):
    return "Funds" if d.get("etf") else d.get("sector") or "Unknown"


def hold(st, today):
    """A reason to add nothing at all: unreadable journal, pause rule, unknown risk or uncovered calls."""
    rows = st.get("journal", [])
    if not isinstance(rows, list) or any(not isinstance(x, dict) for x in rows):
        return "Journal unavailable"
    paused = watch.process(rows, today, watch.settings(st.get("optSettings")))["pause"]
    if paused:
        return "Paused · " + paused
    held = Counter()
    for x in rows:
        if not watch.is_open(x):
            continue
        amt, ticker = loss(x), x.get("t")
        if amt is None or not ticker or not math.isfinite(amt):
            return "Review open risk in the journal"
        if x["kind"] in ("cc", "shares") or x.get("strategy") in (selection.COLLAR, selection.PUT):
            held[ticker] += float(x["qty"]) * (1 if x["kind"] == "shares" else -100)
    if any(n < 0 for n in held.values()):
        return "Check covered call share count"
    return None


def puts_covered(rows, st):
    """Sold puts leave the risk limits only while the set-aside cash can buy every assigned share."""
    s = st.get("optSettings") or {}
    pool = min(watch.num(s.get("cash")) or 0, watch.settings(s)["account"])
    need = sum(x["qty"] * 100 * x["strike"] for x in (
        {k: watch.num(x.get(k)) or 0 for k in ("qty", "strike")} for x in rows
        if watch.is_open(x) and x.get("kind") == "put"))
    return need <= pool


def budget(t, snaps, st, today):
    """Room under the risk limits for bought options and spreads. Owned shares and cash-covered puts
    have their own limits (selection.limit_size), so they do not use up this room."""
    s = watch.settings(st.get("optSettings"))
    stop = hold(st, today)
    if stop:
        return 0, stop
    rows = st.get("journal", [])
    covered = puts_covered(rows, st)
    total = symbol = sector = 0
    group_t = group(snaps.get(t, {}))
    for x in rows:
        if not watch.is_open(x) or x["kind"] == "shares" or (x["kind"] == "put" and covered):
            continue
        amt, ticker = loss(x), x.get("t")
        total += amt
        if ticker == t:
            symbol += amt
        if group(snaps.get(ticker, {})) in (group_t, "Unknown") or group_t == "Unknown":
            sector += amt
    caps = [
        ("Trade", "risk", 0),
        ("Account", "maxOpen", total),
        ("Stock", "maxSymbol", symbol),
        ("Sector", "maxSector", sector),
    ]
    room, name = min((s["account"] * s[key] / 100 - used, name) for name, key, used in caps)
    return max(0, math.floor(room * 100 + 1e-7) / 100), name + " limit"


def rebuild(t, d, today, room=200, view=None, ctx=None):
    """Rescore the saved, previously quoted candidates without inventing new closing quotes."""
    old = d.get("optSetup") or {}
    info = od.own_view(d, od.direction(d), view)
    same = info["bucket"] == old.get("bucket") and old.get("asof") == d["d"][-1]
    choices = old.get("choices") if same else []
    return dict(
        savedOnly=True,
        **od.build(
            dict(d, t=t),
            [],
            today,
            account=room,
            risk=1,
            view=view,
            saved=[
                c
                for c in choices or []
                if c["name"] not in selection.SHARES or not ctx or ctx["basis"] <= c["basis"]
            ],
            ctx=ctx,
        ),
    )


def prepare(t, d, raw, today, snaps, state):
    def plan(room, view=None, ctx=None):
        if raw is None:
            old = (d.get("optSetup") or {}).get("earnPlan")
            x = rebuild(t, d, today, room, view, ctx)
            event = earn_trade.resize(old, room) if (old or {}).get("asof") == str(today) else None
        else:
            x = od.snapshot(dict(d, t=t), raw, today, view, budget=room, ctx=ctx)
            try:
                event = earn_trade.plan(d, (raw.get("options") or {}).get("board") or [], today, room, x)
            except (KeyError, ValueError, TypeError, IndexError, ArithmeticError) as e:
                print(t, "earnings plan unavailable", type(e).__name__)
                event = None
        return dict(x, earnPlan=event) if event else x

    public = plan(200)
    room, reason = budget(t, snaps, state, today)
    ctx = dict(selection.context(t, state, today, d), hold=hold(state, today))
    private = plan(room, (state.get("dirView") or {}).get(t), ctx)
    private["prefs"] = (state.get("scanPrefs") or {}).get(t) or {}
    private["portfolio"] = {"room": room, "limit": reason, "cash": ctx["cash"]}
    if private.get("main") and private["main"]["size"] == 0 and private["main"]["name"] not in selection.OWN:
        private["why"] = f"{reason} · ${room / 2 if private.get('early') else room:,.2f} available"
    return public, private


def personal_rows(snaps, plans):
    # Never send shared/default plans in place of unavailable personal plans.
    out = {}
    for t, d in snaps.items():
        x = plans.get(t) or {}
        matches = (
            bool(d.get("d"))
            and x.get("asof") == d["d"][-1]
            and x.get("ivRank") == (d.get("annualIV") or {}).get("rank")
            and x.get("revision") == (d.get("optSetup") or {}).get("revision")
        )
        out[t] = dict(d, optSetup=x if matches else {})
    return out
