"""Matched option last sales compared with the underlying close on expiration.
No imputation, re-selection on the outcome, simulated execution, or portfolio returns.
"""

import datetime as dt
import math


def replay(rows):
    outcomes = []
    for day, row in sorted(rows.items()):
        exp = row.get("exp")
        if not exp or exp not in rows or exp <= day:
            continue
        pair = row.get("pair") or []
        at, k, spot = rows[exp].get("spot"), row.get("k"), row.get("spot")
        if len(pair) != 2 or not all(
            isinstance(v, (int, float)) and v > 0 and math.isfinite(v) for v in [at, k, spot, *pair]
        ):
            continue
        days = (dt.date.fromisoformat(exp) - dt.date.fromisoformat(day)).days
        if not 60 <= days <= 90 or abs(k / spot - 1) > 0.025 or days != row.get("days"):
            continue
        call = max(0, at - k) - pair[0]
        put = max(0, k - at) - pair[1]
        outcomes.append((day, exp, call, put, call + put))
    if not outcomes:
        return None
    strategies = {}
    for i, name in enumerate(["Long call", "Long put", "Long straddle"], start=2):
        pnl = [round(o[i] * 100, 2) for o in outcomes]
        strategies[name] = {"above": sum(v > 0 for v in pnl), "avg": round(sum(pnl) / len(pnl), 2)}
    return {
        "start": outcomes[0][0],
        "through": max(r[1] for r in outcomes),
        "n": len(outcomes),
        "expiries": len({o[1] for o in outcomes}),
        "strategies": strategies,
    }
