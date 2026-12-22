"""Read-only local replay by default. A scheduled refresh updates only SPY context."""

import argparse
import datetime as dt
import json
import os
import re
import time
from http.client import HTTPException
from pathlib import Path
from urllib.parse import quote as encode

import events
import sec
import yfinance as yf
from curl_cffi.requests.exceptions import RequestException
from daily import db, http
from events import ET
from fetch import news
from morning import review_lines
from outcome import record, stop
from sessions import close_at, fresh, premarket, premarket_day, previous_close
from yfinance.exceptions import YFException

FEED_ERRORS = (
    OSError,
    HTTPException,
    ValueError,
    TypeError,
    AttributeError,
    KeyError,
    IndexError,
    OverflowError,
    RequestException,
    YFException,
)
FORMS = {"8-K", "10-Q", "10-K", "6-K", "20-F", "S-1", "S-3", "S-3ASR", "424B5", "424B3"}
TOPICS = re.compile(
    r"\b(earnings|guidance|outlook|forecast|offering|merger|acquisition|fed|"
    r"tariffs?|exports?|inflation|payrolls?|treasur(y|ies)|yields?|oil|futures)\b",
    re.IGNORECASE,
)


def filings(cik, recent):
    rows = []
    for form, stamp, number in zip(
        recent["form"], recent["acceptanceDateTime"], recent["accessionNumber"]
    ):
        if form.removesuffix("/A") not in FORMS or not re.fullmatch(
            r"\d{10}-\d{2}-\d{6}", number
        ):
            continue
        url = f"https://www.sec.gov/Archives/edgar/data/{int(cik)}/{number.replace('-', '')}/{number}-index.html"
        rows.append(
            {
                "at": stamp,
                "t": f"Form {form}",
                "src": "SEC EDGAR",
                "url": url,
                "filing": True,
            }
        )
    return rows


def stories(raw, start, now):
    """Group feed associations, which need not imply a company is named in a story."""
    grouped = {}
    for symbol, items in raw.items():
        for item in items:
            try:
                stamp = dt.datetime.fromisoformat(item["at"].replace("Z", "+00:00"))
                title = " ".join(item["t"].split())[:240]
                url = item["url"]
                if (
                    not title
                    or not url.startswith("https://")
                    or stamp.tzinfo is None
                    or not start < stamp <= now
                ):
                    continue
            except (ValueError, KeyError, TypeError, AttributeError):
                continue
            filing = bool(item.get("filing"))
            key = url if filing else re.sub(r"\W", "", title.casefold())
            if key not in grouped:
                grouped[key] = {
                    "t": title,
                    "at": stamp.astimezone(ET).isoformat(timespec="seconds"),
                    "src": item.get("src") or "Yahoo Finance",
                    "url": url,
                    "filing": filing,
                    "symbols": [],
                }
            if symbol not in grouped[key]["symbols"]:
                grouped[key]["symbols"].append(symbol)
    return sorted(
        grouped.values(),
        key=lambda r: (r["filing"], bool(TOPICS.search(r["t"])), r["at"]),
        reverse=True,
    )[:20]


def collect(data, start, now, live=True):
    """Read a bounded list, preserving dated evening headlines on a failed fetch."""
    raw, prints, issues = {}, {}, []
    symbols = sorted(data, key=lambda t: (t not in ("SPY", "QQQ"), t))
    if len(symbols) > 30:
        issues.append("First 30 symbols only")
    use_sec = bool(os.environ.get("SEC_USER_AGENT")) and live
    if not use_sec:
        issues.append("SEC filings unavailable")
    for t in symbols[:30]:
        s = data[t]
        raw[t] = list(s.get("news") or [])
        if not live:
            if not raw[t]:
                issues.append(t + " news unavailable")
            continue
        ticker = yf.Ticker(t)
        try:
            latest = news(ticker, strict=True)
            if not latest:
                raise ValueError
            raw[t] += latest
        except FEED_ERRORS:
            issues.append(t + " news unavailable")
        if now.time() < dt.time(9, 30) and fresh(s, start.date()):
            try:
                change = premarket(ticker.get_info(), now, s["c"][-1])
                if change:
                    prints[t] = change
            except FEED_ERRORS:
                print(t, "premarket quote unavailable")
        if use_sec and not s.get("etf"):
            try:
                cik = sec.company_id(t)
                if not cik:
                    raise ValueError
                recent = sec.get(
                    f"https://data.sec.gov/submissions/CIK{cik:010d}.json"
                )["filings"]["recent"]
                raw[t] += filings(cik, recent)
            except FEED_ERRORS:
                issues.append(t + " filings unavailable")
        time.sleep(0.3)
    return {
        "mode": "premarket" if live and now.time() < dt.time(9, 30) else "evening",
        "at": now.isoformat(timespec="minutes"),
        "since": start.isoformat(timespec="minutes"),
        "items": stories(raw, start, now),
        "quotes": prints,
        "issues": issues,
    }


def scheduled():
    now = dt.datetime.now(ET)
    if os.getenv("CLOCK_DAY") and os.environ["CLOCK_DAY"] != str(now.date()):
        stop("Expired clock request")
    previous = previous_close(now.date())
    if not previous:
        record("Exchange closed. No refresh scheduled.")
        return
    rows = db("snapshot?select=ticker,data,updated_at&ticker=neq._pulse")
    data = {r["ticker"]: r["data"] for r in rows}
    spy = data.get("SPY")
    # GitHub starts its backup timer hours late. That is only a failure when nothing was saved today.
    if premarket_day(spy) == str(now.date()):
        record("Already refreshed today. No duplicate write.")
        return
    if not dt.time(8, 30) <= now.time() < dt.time(9, 30):
        stop("Missed premarket window. No refresh saved.")
    if not fresh(spy, previous):
        stop("SPY close missing or stale. No refresh saved.")
    version = next(r["updated_at"] for r in rows if r["ticker"] == "SPY")
    events.refresh(spy, http, now)
    spy["brief"] = collect(data, close_at(str(previous)), now)
    valid = {t: s for t, s in data.items() if fresh(s, previous)}
    spy["brief"]["review"] = review_lines(valid, now.date())
    end = dt.datetime.now(ET)
    if end.date() != now.date() or end.time() >= dt.time(9, 30):
        stop("Skipped late refresh")
    saved = db(
        "snapshot?ticker=eq.SPY&updated_at=eq."
        + encode(version, safe="")
        + "&select=ticker",
        {"data": spy, "updated_at": end.isoformat()},
        "return=representation",
        method="PATCH",
    )
    if not saved:
        stop("Snapshot changed during refresh")
    brief = spy["brief"]
    record(
        f"Dashboard saved {end:%Y-%m-%d %H:%M} ET. {len(valid)}/{len(data)} charts verified for {previous}. "
        f"{len(brief['items'])} stories, {len(brief.get('quotes', {}))} premarket prices."
    )
    if brief.get("issues") or spy.get("econCached"):
        record("Partial feed coverage. Check timestamps on Today.")


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--snapshot", type=Path)
    parser.add_argument("--output", type=Path)
    parser.add_argument("--feed", type=Path)
    parser.add_argument(
        "--live", action="store_true", help="Fetch news for local preview"
    )
    parser.add_argument("--scheduled", action="store_true")
    args = parser.parse_args()
    if args.scheduled:
        if args.snapshot or args.output or args.feed or args.live:
            parser.error("Preview parameters cannot be used with --scheduled")
        scheduled()
        return
    if not args.snapshot or not args.output or args.output.exists():
        parser.error("Use --snapshot and a new --output file")
    data = json.loads(args.snapshot.read_text())
    spy = data["SPY"]
    start = close_at(spy["d"][-1])
    now = dt.datetime.now(ET) if args.live else start + dt.timedelta(hours=3)
    if args.feed:
        events.refresh(spy, lambda *a, **kw: json.loads(args.feed.read_text()), now)
    spy["brief"] = collect(data, start, now, args.live)
    with args.output.open("x") as f:
        json.dump(data, f, separators=(",", ":"))


if __name__ == "__main__":
    main()
