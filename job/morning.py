"""Morning chart review. A local snapshot or --date is always a non-sending preview."""

import argparse
import datetime as dt
import json
import os
import time
from http.client import HTTPException
from pathlib import Path

import awareness
from daily import db, http, trend
from earnings import message_time
from events import ET, FEED, selected
from outcome import record, stop
from rules import CONFIRM_DAYS
from sessions import fresh, premarket, previous_close

BENCH = ("SPY", "QQQ")


def quote(info, now, close):
    q = premarket(info, now, close)
    return f"{q['pct']:+.1f}% ({q['at']})" if q else None


def live_inputs(data, now):
    events, quotes = None, {}
    try:
        events = http(FEED, headers={"User-Agent": "StockDesk/1.0"})
    except (OSError, ValueError, HTTPException):
        print("US calendar unavailable")
    import yfinance as yf
    from curl_cffi.requests.exceptions import RequestException
    from yfinance.exceptions import YFException

    for ticker in BENCH:
        try:
            info = yf.Ticker(ticker).get_info()
            quotes[ticker] = quote(info, now, data[ticker]["c"][-1])
        except (
            YFException,
            RequestException,
            OSError,
            ValueError,
            TypeError,
            KeyError,
            IndexError,
            AttributeError,
            OverflowError,
        ) as exc:
            print(type(exc).__name__, ticker, "premarket unavailable")
    return events, quotes


def calendar(events, now, cached=(), pulse=None, live=False):
    from pulse import retain_results, bls_results

    pulse = pulse or {}
    releases = selected(events)
    week = now.date() - dt.timedelta(days=(now.weekday() + 1) % 7)
    if releases is not None and not any(
        str(week) <= r["d"] < str(week + dt.timedelta(days=7)) for r in releases
    ):
        releases = None
    rows = awareness.merge(
        releases if releases is not None else cached, pulse.get("extra", [])
    )
    retain_results(rows, pulse.get("econ", []))
    if live:
        try:
            bls_results(rows, now)
        except Exception:
            print("BLS unavailable")
    lines = []
    today = str(now.date())
    if releases is None:
        if not any(r["d"] >= today for r in rows):
            return ["US calendar unavailable. Check releases separately."]
        lines.append("US calendar refresh failed • partial saved schedule")
    todays = [r for r in rows if r["d"] == today]

    def line(r, actual=False):
        value = r.get("act") if actual else None
        return (
            r["time"]
            + " "
            + r["t"][:45]
            + (" " + value if value else "")
            + (" (est. " + str(r["fc"])[:12] + ")" if r.get("fc") else "")
        )

    for status, title in [
        ("ahead", "Ahead"),
        ("reported", "Reported"),
        ("pending", "Time passed • results unverified"),
    ]:
        group = [
            r
            for r in todays
            if (
                "ahead"
                if r["time"] > now.strftime("%H:%M")
                else "reported"
                if r.get("act")
                else "pending"
            )
            == status
        ]
        if group:
            # Lead with major releases, then keep remaining items in time order.
            group.sort(key=lambda r: r.get("impact") != "High")
            entries = [line(r, status == "reported") for r in group[:5]]
            if len(group) > 5:
                entries.append(f"+{len(group) - 5} more")
            lines.append(title + " • " + ", ".join(entries))
    if not todays:
        lines.append("No selected US events today. Coverage is partial.")
    next_events = [
        r
        for r in rows
        if today < r["d"] <= str(now.date() + dt.timedelta(days=7))
        and r.get("impact") == "High"
    ]
    if next_events:
        names = []
        for r in next_events:
            label = awareness.family(r["t"]) or r["t"][:38]
            at = dt.date.fromisoformat(r["d"]).strftime("%a %d")
            item = at + (" " + r["time"] if r["time"] != "00:00" else "") + " " + label
            if item not in names:
                names.append(item)
        lines.append(
            "Next 7 days • " + ", ".join(names[:4]) + (" …" if len(names) > 4 else "")
        )
    return lines


def market_context(pulse, previous):
    ctx = pulse.get("context", {})
    if ctx.get("day") != str(previous):
        return []
    q = ctx.get("values", {})
    parts = []
    if "^VIX" in q:
        parts.append(f"VIX {q['^VIX']['v']:.2f}")
    if "^TNX" in q:
        parts.append(f"10Y yield {q['^TNX']['v']:.2f}%")
    if ctx.get("sectors"):
        parts.append(
            "Sector ETFs high/low "
            + " / ".join(f"{name} {pct:+.1f}%" for pct, name in ctx["sectors"])
        )
    return ["Prior close • " + " · ".join(parts)] if parts else []


def report_day(s):
    try:
        return dt.date.fromisoformat((s.get("co") or {}).get("next"))
    except (TypeError, ValueError):
        return None


def live_break(s):
    """The newest breakout, falling line or flat resistance. Older saves only have the line's own checks."""
    return s.get("brk") or s.get("bo") or {}


def new_confirmation(s):
    # The first close above the breakout candle's high must be the last completed bar.
    bo = live_break(s)
    i = bo.get("i")
    c = s["c"]
    if not (
        bo.get("stage", s.get("status")) == "confirmed"
        and isinstance(i, int)
        and 0 <= i < len(c) - 1
        and len(c) - 1 - i <= CONFIRM_DAYS
        and len(s.get("h", [])) == len(c)
    ):
        return False
    level = s["h"][i]
    return c[-1] > level and max(c[i:-1]) <= level


def review_lines(valid, day):
    """Public chart and earnings checks shared with the dashboard. No account data."""
    lines = []
    ready = all(t in valid for t in BENCH)
    soon, unknown, review, near = [], [], [], []
    for t, s in sorted(valid.items()):
        earnings = report_day(s)
        if not s.get("etf"):
            alternate = ((s.get("earn") or {}).get("next") or {}).get("d")
            if (
                not earnings
                or earnings < day
                or (alternate and alternate != str(earnings))
            ):
                unknown.append(t)
                continue
            if (earnings - day).days <= 14:
                soon.append((earnings, t))
                continue
        if not ready or s.get("knife"):
            continue
        if (
            s.get("status") == "setting_up"
            and s.get("dist") is not None
            and 0 <= s["dist"] <= 3
        ):
            near.append((s["dist"], t))
        if not new_confirmation(s):
            continue
        clues = sum(1 for clue in (s.get("clues") or []) if clue.get("ok"))
        stretch = s.get("stretch") or {}
        if not (
            live_break(s).get("volOk") and clues >= 3 and stretch.get("pctile") is not None
        ):
            continue
        if stretch["pctile"] >= 97 and stretch.get("now", 1) > 0:
            continue
        if all(trend(valid[b]["c"]) == "Down" for b in BENCH):
            continue
        i = live_break(s)["i"]
        review.append(
            (
                -clues,
                t,
                f"{t} closed above ${s['h'][i]:.2f} • {clues}/5 checks, volume passed",
            )
        )
    if soon:
        lines.append(
            "Earnings • "
            + ", ".join(
                t
                + (" today" if d == day else f" {d:%b %d}")
                + " · "
                + message_time(valid[t])
                for d, t in sorted(soon)[:7]
            )
            + (" …" if len(soon) > 7 else "")
        )
    if unknown:
        lines.append(
            "Earnings date unknown or conflicting • "
            + ", ".join(unknown[:7])
            + (" …" if len(unknown) > 7 else "")
        )
    if not ready:
        lines.append("Chart review paused. Benchmark data incomplete.")
    elif review:
        lines.append("New chart confirmations to review")
        lines.extend(r[-1] for r in sorted(review)[:3])
        lines.append(
            "Check valuation, current price, invalidation and personal risk in Stock Desk."
        )
    else:
        lines.append("No new setups passed the chart and risk filters.")
    if near:
        distance, t = min(near)
        lines.append(
            f"Watch only • {t} was {distance:.1f}% from the trendline at the close. Unconfirmed."
        )
    return lines


def headlines(brief, previous, now):
    """Only a saved, timestamped window since the prior trading close is eligible."""
    if not brief:
        return ["Overnight news unavailable."]
    try:
        at = dt.datetime.fromisoformat(brief["at"])
        start = dt.datetime.fromisoformat(brief["since"])
        if (
            start.date() != previous
            or not start <= at <= now
            or at.tzinfo is None
            or start.tzinfo is None
        ):
            return ["Overnight news unavailable."]
    except (ValueError, TypeError, KeyError):
        return ["Overnight news unavailable."]
    fresh_update = (
        brief.get("mode") == "premarket"
        and at.date() == now.date()
        and now - at <= dt.timedelta(minutes=45)
    )
    tag = "Overnight" if fresh_update else "Saved news only"
    lines = [
        f"{tag} • through {at:%b %d %H:%M} ET"
        + (" · partial" if brief.get("issues") else "")
    ]
    for item in brief.get("items", []):
        try:
            published = dt.datetime.fromisoformat(item["at"])
            title = " ".join(item["t"].split())
            if (
                not title
                or not start < published < at + dt.timedelta(minutes=1)
                or published > now
            ):
                continue
            source = " ".join(item["src"].split())[:30]
            if item.get("filing"):
                source = ", ".join(item["symbols"][:3]) + " · " + source
            lines.append(
                "• "
                + source
                + " — "
                + (title[:117] + "…" if len(title) > 120 else title)
            )
        except (ValueError, KeyError, TypeError, AttributeError):
            continue
        if len(lines) == 3:
            break
    if len(lines) == 1:
        lines.append("No matching stories saved.")
    if not fresh_update:
        lines.append("Check for newer releases before trading.")
    return lines


def render(data, now, previous, events=None, quotes=None, pulse=None, live=False):
    pulse = pulse or {}
    day = now.date()
    lines = [f"Stock Desk • {now:%a %b %d, %H:%M} ET"]
    valid = {t: s for t, s in data.items() if fresh(s, previous)}
    missing = sorted(set(data).difference(valid) | (set(BENCH) - set(valid)))
    if missing:
        lines.append(
            "Stale or missing • "
            + ", ".join(missing[:12])
            + (" …" if len(missing) > 12 else "")
        )
    ready = all(t in valid for t in BENCH)
    if ready:

        def move(t):
            c = valid[t]["c"]
            return f"{t} {(c[-1] / c[-2] - 1) * 100:+.1f}% (trend {trend(c).lower()})"

        lines.append(f"{previous:%b %d} close • " + " · ".join(map(move, BENCH)))
        lines.append(
            "Premarket vs close • "
            + " · ".join(
                t + " " + ((quotes or {}).get(t) or "unavailable") for t in BENCH
            )
        )
    spy = data.get("SPY", {})
    lines.append("")
    saved = (
        pulse.get("econ", [])
        if (pulse.get("econAt") or "") >= (spy.get("econAt") or "")
        else spy.get("econ", [])
    )
    lines.extend(calendar(events, now, saved, pulse, live))
    lines.extend(market_context(pulse, previous))
    lines.append("")
    lines.extend(headlines(spy.get("brief"), previous, now))
    lines.append("")
    lines.extend(review_lines(valid, day))
    return "\n".join(lines)[:3650] + "\nhttps://stock-desk-smoky.vercel.app/#calendar"


def check_destination():
    token, chat = os.environ.get("MORNING_BOT_TOKEN"), os.environ.get("MORNING_CHAT_ID")
    if (
        not token
        or not chat
        or not chat.isascii()
        or not chat.isdecimal()
        or chat.startswith("0")
    ):
        stop("Configure a private Telegram bot and personal chat ID")
    base = f"https://api.telegram.org/bot{token}/"
    try:
        check = http(base + "getChat", {"chat_id": chat})
        target = check.get("result") or {}
        if (
            not check.get("ok")
            or target.get("type") != "private"
            or str(target.get("id")) != chat
        ):
            stop("Private Telegram destination could not be verified.")
        return base, chat
    except (OSError, ValueError, AttributeError, HTTPException):
        stop("Private Telegram destination could not be verified.")


def claim(day):
    """Atomic insert. Retain an uncertain claim rather than send twice."""
    reserved = db(
        "morning_delivery?on_conflict=session_day&select=session_day",
        {"session_day": str(day)},
        "resolution=ignore-duplicates,return=representation",
    )
    return reserved == [{"session_day": str(day)}]


def deliver(text, now):
    base, chat = check_destination()
    try:
        current = dt.datetime.now(ET)
        if current.date() != now.date() or not dt.time(9) <= current.time() < dt.time(
            9, 30
        ):
            stop("Outside the pre-open delivery window")
        if not claim(current.date()):
            record("Already claimed today. No duplicate delivery.")
            return
        current = dt.datetime.now(ET)
        if current.date() != now.date() or not dt.time(9) <= current.time() < dt.time(
            9, 30
        ):
            stop("Outside the pre-open delivery window")
        result = http(
            base + "sendMessage",
            {
                "chat_id": chat,
                "text": text,
                "link_preview_options": {"is_disabled": True},
            },
        )
        receipt = result.get("result") or {}
        recipient = receipt.get("chat") or {}
        if (
            result.get("ok") is not True
            or recipient.get("type") != "private"
            or str(recipient.get("id")) != chat
            or not receipt.get("message_id")
        ):
            raise ValueError
    except (OSError, ValueError, AttributeError, HTTPException):
        # Avoid logging HTTP exceptions, which may contain the bot token.
        failure = (
            "Telegram acceptance unverified. Check the private chat before retrying."
        )
        record(failure)
        raise SystemExit(failure) from None
    try:
        db(
            "morning_delivery?session_day=eq." + str(current.date()),
            {"accepted_at": dt.datetime.now(ET).isoformat()},
            method="PATCH",
        )
    except (OSError, ValueError, HTTPException):
        record("Receipt log unavailable. Reservation retained.")
    record(f"Telegram accepted the private brief at {current:%Y-%m-%d %H:%M} ET.")


def options_line(data,previous,today):
    """Only the private destination can receive an owner's approved scan."""
    import planning
    import watch
    uid,st = watch.owner_rows(db)
    if not uid:
        return ''
    snaps = planning.personal_rows(data,st.get('optPlans') or {})
    ready = watch.ready_now(snaps,st,previous,today)
    if not ready:
        return 'Options • No confirmed setups at the last close.'
    picks = [f"{t} {m['name']} · first expiry {m['exp']}" for t,m in sorted(ready.items())[:3]]
    return f"Options • {len(ready)} to review at the last close. Verify live quotes.\n"+'\n'.join(picks)+'\nhttps://stock-desk-smoky.vercel.app/#setups'


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--snapshot", type=Path)
    parser.add_argument("--date", type=dt.date.fromisoformat)
    parser.add_argument(
        "--calendar", type=Path, help="Raw Forex Factory JSON for an offline preview"
    )
    parser.add_argument("--send", action="store_true")
    parser.add_argument(
        "--check", action="store_true", help="Read-only connection and log check"
    )
    args = parser.parse_args()
    if args.check:
        if args.send:
            parser.error("A check cannot send")
        check_destination()
        db("morning_delivery?select=session_day&limit=1")
        record(
            "Private Telegram destination and reservation table verified. No message sent."
        )
        return
    if args.send and (args.snapshot or args.date or args.calendar):
        parser.error("Preview inputs cannot be used for delivery")
    now = dt.datetime.now(ET)
    if os.getenv("CLOCK_DAY") and os.environ["CLOCK_DAY"] != str(now.date()):
        stop("Expired clock request")
    if args.date:
        now = dt.datetime.combine(args.date, dt.time(9), ET)
    previous = previous_close(now.date())
    if previous is None:
        record("Exchange closed. No brief scheduled.")
        return
    if args.send:
        if dt.time(8, 54) <= now.time() < dt.time(9):
            start = now.replace(hour=9, minute=0, second=0, microsecond=0)
            time.sleep((start - now).total_seconds())
            now = dt.datetime.now(ET)
            if now.date() != start.date():
                stop("Missed the trading day")
        if not dt.time(9) <= now.time() < dt.time(9, 30):
            if os.getenv("GITHUB_ACTIONS") and db(
                "morning_delivery?select=accepted_at&session_day=eq."
                + str(now.date())
                + "&accepted_at=not.is.null"
            ):
                record("Telegram already accepted today's brief. Late backup skipped.")
                return
            stop("Outside the pre-open delivery window")
    pulse = {}
    if args.snapshot:
        data = json.loads(args.snapshot.read_text())
    else:
        data = {r["ticker"]: r["data"] for r in db("snapshot?select=ticker,data")}
        pulse = data.pop("_pulse", {})
        requested = {r["ticker"] for r in db("tickers?select=ticker")}
        if requested:
            data = {t: data.get(t, {}) for t in requested}
    if args.snapshot or args.date or args.calendar:
        events, quotes = None, {}
        if args.calendar:
            try:
                events = json.loads(args.calendar.read_text())
            except (ValueError, OSError):
                print("Calendar file unavailable")
    else:
        events, quotes = live_inputs(data, now)
    text = render(
        data,
        now,
        previous,
        events,
        quotes,
        pulse,
        live=not (args.snapshot or args.date or args.calendar),
    )
    count = sum(fresh(s, previous) for s in data.values())
    record(f"Verified {count}/{len(data)} charts for the {previous} close.")
    if not all(fresh(data.get(t), previous) for t in BENCH):
        record("Chart review paused. Check benchmark prices.")
    if not args.send:
        record("Preview only. No Telegram message sent.")
        print(text)
        return
    if all(fresh(data.get(t),previous) for t in BENCH):
        try:
            extra = options_line(data,previous,now.date())
            if extra:
                text += "\n"+extra
        except Exception as exc:
            record("Options review unavailable · "+type(exc).__name__)
    deliver(text, now)


if __name__ == "__main__":
    main()
