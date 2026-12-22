"""Things to watch before a trade. Warnings only: they never change the nine checks.

The cut-offs (VIX 25, 2x reward, three trades in one week) are common rules of thumb, not tested ones.
"""

import datetime as dt
import re

BIG_DAYS = re.compile(
    r"federal funds|fomc (statement|meeting|press|economic)|\bcpi\b|non-farm|nonfarm|employment situation", re.I
)


def market_mood(pulse, vix, sessions):
    """Public market facts shared by every stock: VIX and the big economy days in the next three sessions."""
    out = {"events": []}
    if vix and len(vix) >= 50:
        out["vix"] = {
            "v": round(vix[-1], 1),
            "chg5": round((vix[-1] / vix[-6] - 1) * 100),
            "avg": round(sum(vix[-50:]) / 50, 1),
        }
    seen = set()
    for e in (pulse or {}).get("econ") or []:
        if e.get("d") not in sessions or not BIG_DAYS.search(e.get("t") or ""):
            continue
        name = (
            "Fed decision" if re.search("federal funds|fomc", e["t"], re.I)
            else "Inflation (CPI)" if re.search("cpi", e["t"], re.I) else "Jobs report"
        )
        if (e["d"], name) not in seen:
            seen.add((e["d"], name))
            out["events"].append({"d": e["d"], "t": name})
    return out


def ex_dividend(info, today):
    try:
        day = dt.datetime.fromtimestamp(info["exDividendDate"], dt.timezone.utc).date()
    except (KeyError, TypeError, ValueError, OverflowError, OSError):
        return None
    return str(day) if day >= today else None


def peers(t, snaps, today):
    """Stocks in the same sector that just reported or report within a week."""
    me = snaps.get(t) or {}
    out = []
    if me.get("etf") or not me.get("sector"):
        return out
    for k, d in snaps.items():
        if k == t or d.get("etf") or d.get("sector") != me["sector"]:
            continue
        earn = d.get("earn") or {}
        nxt = (earn.get("next") or {}).get("d")
        if nxt and 0 <= (dt.date.fromisoformat(nxt) - today).days <= 7:
            out.append({"t": k, "d": nxt})
        for r in (earn.get("rows") or [])[:1]:
            if r.get("day") is not None and 0 <= (today - dt.date.fromisoformat(r["d"])).days <= 3:
                out.append({"t": k, "d": r["d"], "move": r["day"]})
    return sorted(out, key=lambda r: r["d"])[:3]


def reward_risk(px, info):
    """Room to the next wall divided by the distance to the level that proves the idea wrong."""
    goal, wrong = (info.get("resistance"), info.get("wrong")) if info.get("bucket") == "Up" else (
        info.get("support"), info.get("wrong")) if info.get("bucket") == "Down" else (None, None)
    if not goal or not wrong or abs(px - wrong) < 0.001 * px:
        return None
    return round(abs(goal - px) / abs(px - wrong), 1)


def warnings(d, main, info, ctx, today):
    out = []
    add = lambda k, txt: out.append({"k": k, "txt": txt})
    mood = d.get("mood") or {}
    for e in mood.get("events") or []:
        add("event", f"{e['t']} on {dt.date.fromisoformat(e['d']):%a %b %-d}. The whole market can jump: waiting for it is fine.")
    v = mood.get("vix")
    if v and (v["v"] >= 25 or v["chg5"] >= 30):
        add("vix", f"VIX {v['v']} ({v['chg5']:+d}% in 5 days): the market is nervous. Trade smaller or wait.")
    px, side = d["c"][-1], info.get("bucket")
    st = d.get("stretch") or {}
    if st.get("now") is not None and st.get("p90") and abs(st["now"]) >= st["p90"] and side == ("Up" if st["now"] > 0 else "Down"):
        add("stretch", f"Already {abs(st['now']):.0f}% {'above' if st['now'] > 0 else 'below'} its 21-day average, further than on 90% of days. Wait for a pullback.")
    lost = d.get("supBreak")
    if lost and side in ("Up", "Range"):
        add("support", f"It closed under its support ${lost['level']:,.2f} on {dt.date.fromisoformat(lost['date']):%b %-d}"
            + (" with heavy volume" if lost.get("heavy") else "") + (", then lower again" if lost["stage"] == "confirmed" else "")
            + f", and it is not back above ${lost['top']:,.2f}. Waiting is fine.")
    if not main:
        return out
    if not main["credit"]:
        rr = reward_risk(px, info)
        if rr is not None and rr < 2:
            wall = info["resistance"] if side == "Up" else info["support"]
            add("reward", f"Room to the next wall (${wall:,.2f}) is {rr:g}× the distance to your wrong level. Aim for 2× or more.")
    if main["name"] == "Cash-secured put" and ctx.get("account"):
        share = main["cash"] * max(main.get("size", 1), 1) / ctx["account"]
        if share >= 0.25:
            add("big", f"This ties up {min(share, 9.99):.0%} of your account in one stock. A crash in {d.get('t') or 'it'} would hurt a lot: a cheaper stock spreads the risk.")
    first = main["exp"]
    if d.get("exDiv") and d["exDiv"] <= max(q["exp"] for q in main["legs"]):
        if any(q["side"] < 0 and q["type"] == "C" for q in main["legs"]):
            add("dividend", f"Ex-dividend day {d['exDiv']} is before expiry. A sold call in the money can be assigned the day before.")
        elif main["name"] == "LEAPS call":
            add("dividend", f"Ex-dividend day {d['exDiv']}: a call gets no dividend.")
    same = (ctx.get("weeks") or {}).get(dt.date.fromisoformat(first).isocalendar()[:2], 0)
    if same >= 2:
        add("week", f"You already have {same} trades ending the week of {first}. Pick another week if you can.")
    return out
