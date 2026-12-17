"""Once only. Add verified studies to unchanged Dec 16 snapshots without replacing prices."""
import datetime as dt
import hashlib
import json
import os
from urllib.parse import quote
import daily
import events
import market

DIGEST = "3c848006387de7c10a381b399fb0dd7cadeef81db4bb0cd83524485c6e9bc0f0"


def main():
    payload = os.environ["PATCH"]
    if hashlib.sha256(payload.encode()).hexdigest() != DIGEST:
        raise SystemExit("Unreviewed payload")
    patch = json.loads(payload)
    rows = daily.db("snapshot?select=ticker,data,updated_at")
    data = {r["ticker"]: r["data"] for r in rows if r["ticker"] in patch}
    versions = {r["ticker"]: r["updated_at"] for r in rows}
    for t, (version, additions) in patch.items():
        d = data[t]
        if versions[t] != version or d["d"][-1] != "2026-12-16" or any(
            k in d for k in ("smc", "structure", "closeWindow", "brief")
        ):
            raise SystemExit("Snapshot changed")
        if "next" in additions:
            nxt = additions.pop("next")
            if d["earn"]["next"]["d"] != nxt["d"]:
                raise SystemExit("Earnings date changed")
            d["earn"]["next"] = nxt
        d.update(additions)
    now = dt.datetime.now(events.ET)
    if now.date() != dt.date(2026, 12, 17) or now.time() >= dt.time(16):
        raise SystemExit("Outside rollout window")
    spy = data["SPY"]
    events.refresh(spy, daily.http, now, next_week=True)
    spy["brief"] = market.collect(data, market.close_at(spy["d"][-1]), now)
    print("Market context", len(spy["brief"]["items"]), "stories",
          len(spy["brief"]["issues"]), "coverage warnings")
    for t, d in data.items():
        saved = daily.db("snapshot?ticker=eq." + t + "&updated_at=eq."
                         + quote(versions[t], safe="") + "&select=ticker",
                         {"data": d, "updated_at": now.isoformat()},
                         "return=representation", method="PATCH")
        if saved != [{"ticker": t}]:
            raise SystemExit("Concurrent update")
        print("Added studies", t)


if __name__ == "__main__":
    main()
