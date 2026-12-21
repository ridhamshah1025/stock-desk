"""Selected US events. The feed supplies forecasts, not confirmed results."""

import datetime as dt
from http.client import HTTPException
from zoneinfo import ZoneInfo

ET = ZoneInfo("America/Toronto")
FEED = "https://nfs.faireconomy.media/ff_calendar_thisweek.json"
INCLUDE = (
    "claims",
    "import prices",
    "export prices",
    "inflation",
    "payroll",
    "cpi",
    "ppi",
    "pce",
    "gdp",
    "federal funds rate",
    "fomc",
    "fed chair",
    "fomc member",
    "unemployment",
    "employment",
    "jolts",
    "retail sales",
    "pmi",
    "ism ",
    "confidence",
    "sentiment",
    "durable goods",
    "industrial production",
    "manufacturing index",
    "building permits",
    "housing starts",
    "home sales",
    "personal income",
    "personal spending",
    "crude oil inventories",
    "trade balance",
    "average hourly earnings",
    "bond auction",
    "note auction",
)


def selected(rows):
    """None means unusable feed. An empty list means no matching releases."""
    if not isinstance(rows, list):
        return None
    events, usable = {}, False
    for r in rows:
        try:
            if r["country"] != "USD":
                continue
            at = dt.datetime.fromisoformat(r["date"].replace("Z", "+00:00"))
            if at.tzinfo is None:
                continue
            at = at.astimezone(ET)
            title = " ".join(r["title"].split())[:100]
            impact = r["impact"]
            if not title or impact not in ("High", "Medium", "Low", "Holiday"):
                continue
            usable = True
            if impact not in ("High", "Medium") and not any(
                k in title.lower() for k in INCLUDE
            ):
                continue
            key = (at.date().isoformat(), at.strftime("%H:%M"), title)
            events[key] = {
                "d": key[0],
                "time": key[1],
                "t": title,
                "impact": impact,
                "fc": r.get("forecast"),
                "prev": r.get("previous"),
            }
        except (AttributeError, ValueError, KeyError, TypeError, OverflowError):
            continue
    return [events[k] for k in sorted(events)] if usable else None


def refresh(spy, request, now, next_week=False):
    """Replace the current week's calendar only on a successful read."""
    cached = spy.get("econ", [])
    start = now.date() - dt.timedelta(days=(now.weekday() + 1) % 7)
    end = start + dt.timedelta(days=7)
    try:
        rows = request(FEED, headers={"User-Agent": "StockDesk/1.0"})
        events = selected(rows)
        if events is None or not any(
            isinstance(r, dict)
            and r.get("country") == "USD"
            and start.isoformat() <= str(r.get("date"))[:10] < end.isoformat()
            for r in rows
        ):
            raise ValueError("missing current week")
    except (OSError, ValueError, HTTPException) as exc:
        print("US calendar unavailable", type(exc).__name__)
        spy["econCached"] = True
        spy["econ"] = cached
        return
    later = [r for r in cached if r["d"] >= end.isoformat()]
    if next_week:
        try:
            following = selected(
                request(
                    FEED.replace("thisweek", "nextweek"),
                    headers={"User-Agent": "StockDesk/1.0"},
                )
            )
            if following and all(r["d"] >= end.isoformat() for r in following):
                later = following
        except (OSError, ValueError, HTTPException):
            print("Next week unavailable")
    spy["econ"] = events + later
    spy["econAt"] = now.isoformat(timespec="minutes")
    spy["econCached"] = False
