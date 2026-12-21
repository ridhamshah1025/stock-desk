"""Synthetic quotes exercise both the first choice and the reasons to wait."""

import datetime as dt
import unittest
from unittest.mock import patch

import options_desk as od
import planning
import selection as sel
import watch
from test_options_desk import TODAY, board, price, stock


def fixtures():
    for name in sel.ALL:
        rich = name in ("Bull put spread", "Bear call spread", "Iron condor", sel.COVER, sel.CSP, sel.COLLAR)
        down = name.startswith("Bear") or name == "Long put"
        d = stock(up=not down, annualIV={"rank": 65 if rich else 15, "asOf": str(TODAY)}, planAt="sample")
        quotes = board()
        x, room, view = {}, 30000, None
        if name in ("Iron condor", "Call butterfly", sel.CAL):
            view = "Range"
            d["h"][-40:] = [100.5] * 40
            d["l"][-40:] = [99.5] * 40
            if name == "Iron condor":
                # A put skew lets a short put stay beyond the implied move and in the delta band.
                for r in quotes[0]["puts"]:
                    if r[0] <= 89:
                        iv = 0.44
                        p = price(100, r[0], 38, iv, False)
                        r[1:4] = [round(p - 0.02, 2), round(p + 0.02, 2), iv]
            if name == sel.CAL:
                quotes[1]["calls"] = [r for r in quotes[1]["calls"] if r[0] == 100]
        if name in ("Long call", "Long put"):
            x = dict(horizon=20, price=60 if down else 140, view="down" if down else "up")
        if name in (sel.LEAP, sel.DIAG):
            x = dict(view="up", price=155, horizon=240, events=True)
            day = 730
            rows = []
            for k in range(70, 131):
                p = price(100, k, day, 0.35, True)
                rows.append([k, round(p - 0.03, 2), round(p + 0.03, 2), 0.35, 2000, 50, str(TODAY)])
            quotes.append(dict(days=day, exp=str(TODAY + dt.timedelta(days=day)), calls=rows, puts=[]))
            if name == sel.DIAG:
                room = sel.candidates(quotes, 100, od.direction(d), None, x)[-1]["maxLoss"] + 50
        if name == sel.CSP:
            x = dict(allowBuy=True, cash=10000)
        if name in sel.SHARES:
            x = dict(allowSell=True, shares=100, basis=98, view="protect" if name != sel.COVER else None)
        if name in sel.MOVES:
            x = dict(horizon=20, price=145, view="big")
            if name == sel.STRANGLE:
                room = 1000
        yield name, d, quotes, x, room, view


class Selection(unittest.TestCase):
    def test_every_strategy_can_win(self):
        seen = set()
        for name, d, quotes, x, room, view in fixtures():
            with self.subTest(name=name):
                setup = od.build(d, quotes, TODAY, account=room, risk=1, view=view, ctx=x)
                ranks = setup["ranking"]
                self.assertEqual(len(set(r["name"] for r in ranks)), 17)
                self.assertEqual(
                    setup["verdict"], "Setup ready", (setup["why"], next(r for r in ranks if r["name"] == name))
                )
                self.assertEqual(ranks[0]["name"], name, next(r for r in ranks if r["name"] == name))
                self.assertEqual(setup["main"]["name"], name)
                self.assertTrue(all(q["ok"] for q in setup["checks"]))
                setup["portfolio"] = {"room": room, "cash": x.get("cash", 0)}
                entry = watch.paper_open("ABC", setup, TODAY)
                self.assertTrue(entry, setup["main"])
                self.assertEqual(setup["main"]["exits"]["review"], entry["timeStop"])
                self.assertIn(name, od.digest_lines({"ABC": {"optSetup": setup}})[0])
                seen.add(name)
        self.assertEqual(seen, set(sel.ALL))

    def test_no_quote_no_approval(self):
        for name, d, quotes, x, room, view in fixtures():
            for broken in ([], board(oi=9)):
                s = od.build(d, broken, TODAY, account=room, risk=1, view=view, ctx=x)
                self.assertFalse(any(r["ok"] for r in s["ranking"]), name)
                self.assertNotEqual(s["verdict"], "Setup ready")

    def test_inventory_and_permissions(self):
        rows = [
            dict(kind="shares", t="ABC", entry=90, qty=150),
            dict(kind="cc", t="ABC", entry=1, qty=1),
            dict(kind="put", t="DEF", entry=1, qty=1, strike=95),
        ]
        st = {"optSettings": {"cash": 10000}, "journal": rows}
        c = sel.context("ABC", st, TODAY)
        self.assertEqual((c["shares"], c["cash"]), (50, 500))
        st["scanPrefs"] = {"ABC": {"buy": True, "sell": True}}
        st["optSettings"]["account"] = 2000000
        pub, own = planning.prepare("ABC", stock(), {"options": {"board": board()}}, TODAY, {}, st)
        self.assertFalse({"portfolio", "prefs"} & pub.keys())
        fail = {r["name"]: r["why"] for r in own["ranking"] if not r["ok"]}
        self.assertIn("shares", fail[sel.COVER])
        self.assertIn("Reserve", fail[sel.CSP])

    def test_expired_intent(self):
        st = {"scanPrefs": {"ABC": dict(view="big", price=150, date=str(TODAY))}}
        x = od.build(stock(), board(), TODAY, ctx=sel.context("ABC", st, TODAY))
        self.assertFalse(any(q["ok"] for q in x["ranking"]))

    def test_mixed_never_expires_together(self):
        p = {
            "t": "ABC",
            "name": sel.CAL,
            "legs": [
                dict(type="C", strike=100, side=i, exp=str(TODAY + dt.timedelta(days=n)))
                for n, i in [(0, -1), (40, 1)]
            ],
        }
        out, _ = watch.paper_step({"trades": [p]}, {"ABC": {"c": [110]}}, TODAY, watch.Quotes(live=False))
        self.assertTrue(out["trades"][0]["unresolved"])
        self.assertEqual(out["stats"]["n"], 0)
        self.assertEqual(out["byStrategy"][sel.CAL]["unresolved"], 1)

    def test_morning_rechecks_owner(self):
        d = stock(planAt="test", annualIV={"rank": 60, "asOf": str(TODAY)})
        st = {"optSettings": {"account": 1000000, "cash": 10000}, "scanPrefs": {"ABC": {"buy": True}}}
        pub, own = planning.prepare("ABC", d, {"options": {"board": board()}}, TODAY, {"ABC": d}, st)
        self.assertEqual(own["main"]["name"], sel.CSP)
        st["optPlans"] = {"ABC": own}
        import morning

        with patch("watch.owner_rows", return_value=("owner", st)):
            line = lambda: morning.options_line(
                {"ABC": dict(d, optSetup=pub)}, TODAY, TODAY + dt.timedelta(days=3)
            )
            self.assertIn(sel.CSP, line())
            st["optSettings"]["cash"] = 0
            self.assertNotIn(sel.CSP, line())

    def test_expiration_observations(self):
        import history

        a = {
            "2026-01-02": {"exp": "2026-03-13", "spot": 100, "days": 70, "k": 100, "pair": [5, 4]},
            "2026-03-13": {"spot": 115},
        }
        r = history.replay(a)
        self.assertEqual((r["n"], r["expiries"]), (1, 1))
        self.assertEqual([v["avg"] for v in r["strategies"].values()], [1000, -400, 600])
        self.assertIsNone(history.replay({"2026-01-02": a["2026-01-02"]}))
        a["2026-01-02"]["pair"] = [0, 5]
        self.assertIsNone(history.replay(a))

    def test_contract_trade_and_earnings(self):
        quotes = board()
        for b in quotes:
            for q in b["calls"] + b["puts"]:
                q[-1] = str(TODAY - dt.timedelta(days=1))
        stale = od.build(stock(), quotes, TODAY)
        self.assertNotEqual(stale["verdict"], "Setup ready")
        for b in quotes:
            for q in b["calls"] + b["puts"]:
                q[-1] = str(TODAY)
        self.assertEqual(od.build(stock(), quotes, TODAY)["verdict"], "Setup ready")
        for name, d, qs, x, room, v in fixtures():
            d["earn"]["next"]["d"] = str(TODAY + dt.timedelta(days=5))
            setup = od.build(d, qs, TODAY, account=room, risk=1, view=v, ctx=x)
            self.assertFalse(any(q["ok"] for q in setup["ranking"]), name)

    def test_portfolio_rejects_uncovered_and_malformed_mixed(self):
        d = {"ABC": stock()}
        for name, snap, quotes, x, room, v in fixtures():
            if name not in (*sel.MIXED, sel.COLLAR):
                continue
            m = od.build(snap, quotes, TODAY, account=room, risk=1, view=v, ctx=x)["main"]
            trade = dict(
                t="ABC",
                kind="multi",
                strategy=name,
                net="credit" if m["credit"] else "debit",
                entry=m["net"],
                qty=1,
                legs=m["legs"],
            )
            if name == sel.COLLAR:
                self.assertEqual(planning.budget("ABC", d, {"journal": [trade]}, TODAY)[0], 0)
            else:
                self.assertGreater(planning.loss(trade), 0)
                trade["legs"][1]["side"] = -1
                self.assertIsNone(planning.loss(trade))

    def test_all_alerts_use_correct_first_expiry(self):
        for name, d, quotes, x, room, v in fixtures():
            m = od.build(d, quotes, TODAY, account=room, risk=1, view=v, ctx=x)["main"]
            q = m["legs"][0]
            kind = (
                "multi"
                if len(m["legs"]) > 1
                else "cc"
                if name == sel.COVER
                else "put"
                if name == sel.CSP
                else "call"
                if q["type"] == "C"
                else "longput"
            )
            trade = dict(
                t="ABC",
                kind=kind,
                strategy=name,
                net="credit" if m["credit"] else "debit",
                entry=m["net"],
                qty=1,
                legs=m["legs"],
                strike=q["strike"],
                expiry=q["exp"],
            )
            alerts = watch.alerts(
                trade, d, dt.date.fromisoformat(m["exits"]["review"]), watch.Quotes(live=False)
            )
            self.assertTrue(any(k.endswith(":time") for k, u, msg in alerts), name)
            self.assertTrue(any(k.endswith(":quote") for k, u, msg in alerts), name)
