"""US release windows from Yahoo's Eastern calendar, separate from the call."""

import datetime as dt

from events import ET

LABELS = {"before": "Before open", "during": "During trading", "after": "After close"}


def release_window(value):
    # Delay calendar import so daily --check still works without site packages.
    from sessions import close_at

    try:
        at = dt.datetime.strptime(value, "%Y-%m-%d %H:%M").replace(tzinfo=ET)
        close = close_at(at.date().isoformat())
    except (TypeError, ValueError, OverflowError):
        return None
    if at.time() == dt.time():
        return None  # Midnight is a common placeholder for an undated time.
    if at.time() < dt.time(9, 30):
        return "before"
    return "after" if at >= close else "during"


def local_time(info, field):
    try:
        return dt.datetime.fromtimestamp(info[field], ET)
    except (KeyError, TypeError, ValueError, OverflowError, OSError):
        return None


def schedule(row, info):
    day = row["date"][:10]
    window = release_window(row["date"])
    start = local_time(info, "earningsTimestampStart")
    end = local_time(info, "earningsTimestampEnd")
    # The standalone earningsTimestamp can still refer to last quarter.
    if (start or end) and (
        not (
            start
            and end
            and start <= end
            and str(start.date()) == str(end.date()) == day
        )
        or any(
            release_window(t.strftime("%Y-%m-%d %H:%M")) != window for t in (start, end)
        )
    ):
        window = None
    result = {
        "d": day,
        "est": row.get("EPS Estimate"),
        "session": window,
        "estimated": info.get("isEarningsDateEstimate") is not False,
    }
    call = local_time(info, "earningsCallTimestampStart")
    if call and str(call.date()) == day and call.time() != dt.time():
        result["callET"] = call.strftime("%I:%M %p").lstrip("0")
    return result


def message_time(stock):
    report = (stock.get("earn") or {}).get("next") or {}
    label = LABELS.get(report.get("session"), "Time unknown")
    if report.get("estimated"):
        label += " (estimated)"
    if report.get("callET"):
        label += f" · Call {report['callET']} ET"
    return label
