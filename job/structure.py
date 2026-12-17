"""Daily structure for the chart only. No changes to screening or alerts."""

import math
from collections import deque

from rules import pivots

RADIUS = 5


def history(bars):
    """Yield each day's state. Pivots enter the level book after the closing check."""
    days, highs, lows, closes = (bars[k] for k in ("d", "h", "l", "c"))
    confirm_high = {i + RADIUS: i for i in pivots(highs, True, RADIUS)}
    confirm_low = {i + RADIUS: i for i in pivots(lows, False, RADIUS)}
    high = low = event = None
    for i, (day, close) in enumerate(zip(days, closes)):
        side = None
        wicks = []
        if high and close > high["price"]:
            side, level, high = "up", high, None
        elif high and highs[i] > high["price"]:
            wicks.append({"side": "up", "price": high["price"]})
        if low and close < low["price"]:
            side, level, low = "down", low, None
        elif low and lows[i] < low["price"]:
            wicks.append({"side": "down", "price": low["price"]})
        if side:
            kind = "first" if not event else "BOS" if side == event["side"] else "CHoCH"
            event = dict(level, day=day, close=close, side=side, kind=kind)
        if i in confirm_high:
            j = confirm_high[i]
            high = {"price": highs[j], "pivot": days[j], "known": day}
        if i in confirm_low:
            j = confirm_low[i]
            low = {"price": lows[j], "pivot": days[j], "known": day}
        yield {"asof": day, "high": high, "low": low, "last": event, "wicks": wicks}


def snapshot(bars, info):
    """Fail closed for incomplete charts, including symbols added during the day."""
    # Keep the hourly watchlist-only check independent of optional dependencies.
    from sessions import close_window, xc

    try:
        days = bars["d"]
        if len(days) < 2 * RADIUS + 1:
            return None
        if any(len(bars[k]) != len(days) for k in ("h", "l", "c")):
            return None
        if any(
            not (0 < low <= close <= high < math.inf)
            for low, close, high in zip(bars["l"], bars["c"], bars["h"])
        ):
            return None
        if not close_window(bars, info):
            return None
        sessions = xc.get_calendar("XNYS").sessions_in_range(days[0], days[-1])
        if days != sessions.strftime("%Y-%m-%d").tolist():
            return None
    except (KeyError, TypeError, ValueError, IndexError, OverflowError, OSError):
        return None
    return deque(history(bars), maxlen=1)[0]
