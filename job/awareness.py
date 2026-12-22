"""Extra US release dates and market context shared by the app and morning job."""

import datetime as dt
import json
import math
import re

from events import ET
from sessions import xc, close_at, completed_session

NY = "https://www.newyorkfed.org/research/calendars/"
BOARD = "https://www.federalreserve.gov/json/calendar.json"

# Match families only within the same release slot. Keep individual forecasts.
FAMILIES = {
    "Jobs": r"employment situation|non.farm employment|nonfarm payroll|average hourly earnings|unemployment rate",
    "Claims": r"initial claims|unemployment claims|jobless claims",
    "Hiring": r"jolts",
    "Private jobs": r"adp",
    "Consumer prices": r"consumer price index|\bcpi\b",
    "Producer prices": r"producer price index|\bppi\b",
    "PCE inflation": r"\bpce\b",
    "GDP": r"gross domestic product|\bgdp\b",
    "Retail": r"retail sales",
    "Manufacturing": r"ism manufacturing",
    "Services": r"ism (non.manufacturing|services)",
    "Durable goods": r"durable goods",
    "Housing": r"new residential sales|new home sales",
    "Home building": r"new residential construction|housing starts|building permits",
    "Existing homes": r"existing home sales",
    "Consumers": r"consumer confidence",
    "Sentiment": r"michigan consumer survey|uom consumer sentiment",
    "Industry": r"industrial production",
    "Trade": r"trade balance",
    "Fed decision": r"federal funds rate|fomc (statement|meeting$|economic projections)",
    "Fed minutes": r"fomc (meeting )?minutes",
    "Fed Q&A": r"fomc press conference",
    "Fed remarks": r"fomc member|fed chair|speech - |testimony - |discussion - |remarks - ",
}
BIG = {
    "Jobs",
    "Consumer prices",
    "Producer prices",
    "PCE inflation",
    "GDP",
    "Fed decision",
    "Fed minutes",
    "Fed Q&A",
    "Retail",
    "Manufacturing",
    "Services",
}
REASONS = [
    (
        r"fomc|fed chair|federal funds|speech - |testimony - |discussion - |remarks - ",
        "Rate signals can move bond yields and growth stocks.",
    ),
    (
        r"price index|cpi|ppi|pce|inflation|import prices",
        "Inflation surprises can change expectations for interest rates.",
    ),
    (
        r"jobs|jolts|employment|claims|earnings|payroll",
        "Hiring and wages give clues about demand and rate pressure.",
    ),
    (r"oil|gas storage", "Supply surprises can affect energy and transport costs."),
    (r"auction|treasury", "Weak demand for bonds can put upward pressure on yields."),
    (
        r"housing|home sales|residential|building permits",
        "Housing activity shows how buyers are coping with borrowing costs.",
    ),
    (
        r"retail|consumer|personal spending|personal income",
        "Spending and confidence matter for retailers and consumer stocks.",
    ),
    (
        r"gdp|gross domestic|pmi|ism |durable|industrial|manufacturing",
        "A surprise in growth can shift expectations for company profits.",
    ),
]


def family(title):
    return next((k for k, p in FAMILIES.items() if re.search(p, title, re.I)), None)


def decorate(row):
    row = dict(row)
    key = family(row["t"])
    if key in BIG:
        row["impact"] = "High"
    row["why"] = row.get("why") or next(
        (why for pattern, why in REASONS if re.search(pattern, row["t"], re.I)), ""
    )
    return row


def ny_dates(raw, month):
    from lxml import html

    page = html.fromstring(raw)
    if month.strftime("%B %Y") not in page.text_content():
        raise ValueError("Wrong release month")
    out = []
    for cell in page.xpath('//td/div[span[contains(@class,"ts-accordion-content")]]'):
        day = (cell.text or "").strip()
        if not day.isdigit():
            continue
        date = month.replace(day=int(day))
        for link in cell.xpath(".//a"):
            name = " ".join(link.text_content().split())
            if not family(name):
                continue
            # Only selected morning indicators. Do not infer AM/PM from ambiguous times.
            after = link.xpath("following-sibling::text()[normalize-space()][1]")
            match = (
                re.fullmatch(r"\(((?:08|09|10|11):[0-5]\d)\)", after[0].strip())
                if after
                else None
            )
            if match:
                out.append(
                    dict(
                        d=str(date),
                        time=match[1],
                        t=name,
                        source="NY Fed",
                        impact="Medium",
                    )
                )
    if not out:
        raise ValueError("No matching releases")
    return out


def board_dates(raw):
    rows = []
    for e in json.loads(raw)["events"]:
        if e.get("type") not in ("FOMC", "Speeches", "Testimony"):
            continue
        try:
            day = dt.date.fromisoformat(e["month"] + "-" + e["days"].zfill(2))
            when = dt.datetime.strptime(e["time"].replace(".", ""), "%I:%M %p")
            title = " ".join(e["title"].split())[:100]
        except (KeyError, TypeError, ValueError, AttributeError):
            continue
        important = e["type"] == "FOMC" or " - Chair " in title
        rows.append(
            dict(
                d=str(day),
                time=when.strftime("%H:%M"),
                t=title,
                source="Fed",
                impact="High" if important else "Medium",
            )
        )
    if not rows:
        raise ValueError("No Fed dates")
    return rows


def sessions(today, end):
    cal = xc.get_calendar("XNYS")
    while today <= end:
        if today.weekday() < 5:
            if not cal.is_session(str(today)):
                yield dict(
                    d=str(today),
                    time="00:00",
                    t="NYSE closed",
                    impact="High",
                    source="NYSE",
                    why="No regular session or morning alert.",
                )
            elif (hour := close_at(str(today)).strftime("%H:%M")) < "16:00":
                yield dict(
                    d=str(today),
                    time=hour,
                    t="NYSE early close",
                    impact="High",
                    source="NYSE",
                    why="Less time to manage positions. Verify option hours separately.",
                )
        today += dt.timedelta(days=1)


def official(now, get, prev):
    start = now.date()
    end = start + dt.timedelta(days=14)
    saved, issues = {}, []
    sources = {"Federal Reserve": (BOARD, board_dates)}
    for month in sorted({start.replace(day=1), end.replace(day=1)}):
        path = (
            "nationalecon_cal"
            if month.month == start.month
            else month.strftime("i-%b%y.html").lower()
        )
        sources["NY Fed " + str(month)[:7]] = (
            NY + path,
            lambda raw, m=month: ny_dates(raw, m),
        )
    rows = list(sessions(start, end))
    for key, (url, parse) in sources.items():
        data = prev.get(key, {})
        try:
            age = now - dt.datetime.fromisoformat(data["at"]) if data else None
            if age is None or not dt.timedelta() <= age < dt.timedelta(hours=4):
                data = {
                    "at": now.isoformat(timespec="minutes"),
                    "rows": parse(get(url, timeout=7)),
                }
        except Exception as exc:
            print(key, type(exc).__name__)
            issues.append(key)
        if data:
            items = [
                dict(r, cached=key in issues)
                for r in data["rows"]
                if str(start) <= r["d"] <= str(end)
            ]
            saved[key] = dict(at=data["at"], rows=items)
            rows.extend(items)
    return saved, rows, issues


def merge(primary, extra):
    """Suppress duplicate umbrella entries but retain each distinct forecast."""
    out = {}
    slots = set()
    for r in primary:
        slot = (r["d"], r["time"], family(r["t"]))
        if slot[2]:
            slots.add(slot)
        out[r["d"], r["time"], r["t"]] = decorate(r)
    for r in extra:
        slot = (r["d"], r["time"], family(r["t"]))
        if slot in slots and r.get("source") != "NYSE" and slot[2] != "Fed remarks":
            continue
        out.setdefault((r["d"], r["time"], r["t"]), decorate(r))
    return [out[k] for k in sorted(out)]


SECTORS = dict(
    XLK="Tech",
    XLF="Financials",
    XLV="Health",
    XLE="Energy",
    XLY="Discretionary",
    XLP="Staples",
    XLU="Utilities",
    XLRE="Real estate",
    XLI="Industrials",
    XLB="Materials",
    XLC="Communication",
)


def sector_moves(day, load):
    """The 11 sector funds, best 5-day change against SPY first. None when a close is missing: never rank half a list
    or mix dates."""
    days = [str(x.date()) for x in xc.get_calendar("XNYS").sessions_window(str(day), -21)]
    closes = load(["SPY", *SECTORS])
    move = lambda s, n: (closes[s][days[-1]] / closes[s][days[-1 - n]] - 1) * 100
    try:
        rows = [{"k": s, "name": name, "p5": round(move(s, 5), 2), "p20": round(move(s, 20), 2), "vs": round(move(s, 5) - move("SPY", 5), 2)}
                for s, name in SECTORS.items()]
        return {"asof": days[-1], "spy": round(move("SPY", 5), 2), "rows": sorted(rows, key=lambda r: -r["vs"])}
    except KeyError:
        return None


def context(now, previous, issues):
    """Once per completed session. Never mix dates in the sector comparison."""
    import yfinance as yf

    day = str(completed_session(now))
    if previous.get("day") == day and previous.get("complete"):
        return previous
    sectors = SECTORS
    symbols = ["^VIX", "^TNX", *sectors]
    values = dict(previous.get("values", {})) if previous.get("day") == day else {}
    before = str(xc.get_calendar("XNYS").previous_session(day).date())
    try:
        frame = yf.download(
            [s for s in symbols if s not in values],
            period="5d",
            auto_adjust=False,
            progress=False,
            threads=3,
            timeout=5,
            multi_level_index=True,
        )["Close"]
        for symbol in frame:
            prices = {
                str(k.date()): float(v)
                for k, v in frame[symbol].items()
                if math.isfinite(v) and v > 0
            }
            if before in prices and day in prices:
                values[symbol] = {
                    "v": round(prices[day], 3),
                    "pct": round((prices[day] / prices[before] - 1) * 100, 2),
                }
    except Exception as exc:
        print("Context", type(exc).__name__)
    complete = all(s in values for s in symbols)
    if not complete:
        issues.append("Some market indicators unavailable")
    order = sorted(
        (values[s]["pct"], name) for s, name in sectors.items() if s in values
    )
    return dict(
        day=day,
        values=values,
        complete=complete,
        sectors=[order[-1], order[0]] if len(order) == len(sectors) else [],
    )
