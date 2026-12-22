"""Shared US equity session and quote validation for saved market data."""

import datetime as dt
import math

import exchange_calendars as xc
from events import ET


def close_at(day):
    return xc.get_calendar("XNYS").session_close(day).to_pydatetime().astimezone(ET)


def previous_close(day):
    cal = xc.get_calendar("XNYS")
    return (
        cal.previous_session(day.isoformat()).date()
        if cal.is_session(day.isoformat())
        else None
    )


def completed_session(now):
    """Latest US close available at this instant, including early closes."""
    cal = xc.get_calendar("XNYS")
    day = cal.date_to_session(
        now.astimezone(ET).date().isoformat(), direction="previous"
    )
    if now < close_at(day):
        day = cal.previous_session(day)
    return day.date()


def premarket_day(spy):
    """Last day a premarket refresh was saved. The evening job carries it past its own update."""
    brief = (spy or {}).get("brief") or {}
    if brief.get("mode") == "premarket":
        return brief.get("at", "")[:10]
    return (spy or {}).get("premarketOn")


def premarket(info, now, close):
    """Reject stale or future premarket prints. Never use post-market as a fallback."""
    stamp = dt.datetime.fromtimestamp(info["preMarketTime"], ET)
    price = info["preMarketPrice"]
    if (
        stamp.date() == now.date()
        and dt.time(4) <= stamp.time() < dt.time(9, 30)
        and dt.timedelta() <= now - stamp <= dt.timedelta(minutes=20)
        and math.isfinite(price)
        and price > 0
    ):
        return {
            "at": stamp.strftime("%H:%M"),
            "pct": round(100 * (price / close - 1), 1),
        }
    return None


def fresh(s, day):
    window = s.get("closeWindow") if isinstance(s, dict) else None
    return (
        isinstance(window, dict)
        and window.get("asOf") == close_at(day.isoformat()).strftime("%Y-%m-%dT%H:%M")
        and isinstance(s.get("d"), list)
        and s["d"][-1:] == [day.isoformat()]
        and isinstance(s.get("c"), list)
        and len(s["c"]) >= 200
        and len(s["d"]) == len(s["c"])
        and s["d"][-2] == str(previous_close(day))
        and all(
            isinstance(n, (float, int)) and math.isfinite(n) and n > 0
            for n in s["c"][-200:]
        )
    )


def close_window(bars, info):
    """ET validity interval for the latest verified close, including short days."""
    try:
        day = bars["d"][-1]
        price = bars["c"][-1]
        stamp = dt.datetime.fromtimestamp(info["regularMarketTime"], ET)
        if stamp.date().isoformat() != day or stamp < close_at(day):
            return None
        if not 0 < price < math.inf or not math.isclose(
            info["regularMarketPrice"], price, abs_tol=0.0001
        ):
            return None
        following = xc.get_calendar("XNYS").next_session(day)
        return {
            "currency": info.get("currency"),
            "asOf": close_at(day).strftime("%Y-%m-%dT%H:%M"),
            "until": close_at(following).strftime("%Y-%m-%dT%H:%M"),
        }
    except (KeyError, TypeError, ValueError, IndexError, OverflowError, OSError):
        return None
