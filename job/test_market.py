"""Tests use only local fixtures. No requests, saves or deliveries."""

import datetime as dt
from unittest import TestCase
from unittest.mock import Mock, patch

import events
import market
from morning import render
from test_morning import NOW, PREV, stock

START = market.close_at(str(PREV))
ITEM = {
    "at": "2026-12-17T01:00:00Z",
    "t": "Guidance revised",
    "src": "Example",
    "url": "https://example.test/item",
}
EVENT = {
    "country": "USD",
    "title": "Unemployment Claims",
    "date": "2026-12-17T13:30:00Z",
    "impact": "Low",
}


class Calendar(TestCase):
    def test_dates_and_filtering(self):
        self.assertEqual(market.close_at("2026-11-27").hour, 13)
        rows = events.selected(
            [
                EVENT,
                EVENT,
                None,
                {},
                dict(EVENT, country="CAD"),
                dict(EVENT, title="Import Prices"),
                dict(EVENT, title="Inventories"),
                dict(EVENT, date="2026-12-17T01:15:00Z", title="GDP"),
            ]
        )
        self.assertEqual([r["time"] for r in rows], ["20:15", "08:30", "08:30"])
        self.assertEqual(rows[0]["d"], str(PREV))
        self.assertEqual(
            events.selected([dict(EVENT, date="2026-06-05T12:30:00Z")])[0]["time"],
            "08:30",
        )

    def test_cached_on_failure(self):
        spy = {}
        events.refresh(spy, Mock(return_value=[EVENT]), NOW)
        self.assertFalse(spy["econCached"])
        saved = spy.copy()
        for bad in [None, [dict(EVENT, date="2025-12-01T14:00:00Z")], []]:
            events.refresh(spy, Mock(return_value=bad), NOW + dt.timedelta(hours=1))
            self.assertTrue(spy["econCached"])
            self.assertEqual(spy["econ"], saved["econ"])
            self.assertEqual(spy["econAt"], saved["econAt"])

    def test_conflict(self):
        text = render(
            {
                "SPY": stock(etf=True),
                "QQQ": stock(etf=True),
                "MU": stock(earn={"next": {"d": "2026-12-18"}}),
            },
            NOW,
            PREV,
        )
        self.assertIn("conflicting", text)
        self.assertNotIn("MU closed", text)


class News(TestCase):
    def test_deduplication_and_publication_window(self):
        raw = {
            "MU": [
                ITEM,
                dict(ITEM, url="javascript:alert(1)", t="No"),
                dict(ITEM, at="2026-12-17", t="date only"),
                dict(ITEM, at=START.isoformat(), t="at close"),
                dict(ITEM, at="2026-12-17T15:00:00Z", t="future"),
            ],
            "AAPL": [dict(ITEM, t="Guidance revised!")],
        }
        rows = market.stories(raw, START, NOW)
        self.assertEqual(len(rows), 1)
        self.assertEqual(rows[0]["symbols"], ["MU", "AAPL"])
        self.assertTrue(rows[0]["at"].startswith("2026-12-16T20:00"))

    def test_filing_links(self):
        data = {
            "form": ["8-K", "4", "8-K/A"],
            "acceptanceDateTime": [ITEM["at"]] * 3,
            "accessionNumber": [
                "0000000001-26-000123",
                "0000000001-26-000328",
                "bogus",
            ],
        }
        filings = market.filings(123, data)
        self.assertEqual(len(filings), 1)
        self.assertEqual(
            filings[0]["url"],
            "https://www.sec.gov/Archives/edgar/data/123/000000000126000123/0000000001-26-000123-index.html",
        )
        items = market.stories({"MU": [ITEM] + filings}, START, NOW)
        self.assertTrue(items[0]["filing"])

    @patch("market.time.sleep")
    @patch("market.yf.Ticker")
    @patch.dict("os.environ", SEC_USER_AGENT="")
    def test_fallback_and_print(self, ticker, sleep):
        ticker.return_value.news = []
        ticker.return_value.get_info.return_value = {
            "preMarketTime": NOW.timestamp(),
            "preMarketPrice": 110,
        }
        b = market.collect(
            {"MU": stock(news=[ITEM]), "AMD": stock(d=["2026-12-15"])}, START, NOW
        )
        self.assertEqual(b["items"][0]["t"], ITEM["t"])
        self.assertIn("MU news unavailable", b["issues"])
        self.assertEqual(b["quotes"], {"MU": {"at": "09:00", "pct": 7.8}})


class Scheduled(TestCase):
    @patch("market.collect", return_value={"items": []})
    @patch("market.events.refresh")
    @patch("market.db")
    def test_conditional_writes(self, db, refresh, collect):
        row = {
            "ticker": "SPY",
            "updated_at": "2026-12-16T22:00:00+00:00",
            "data": stock(etf=True),
        }
        db.side_effect = [[row], [{"ticker": "SPY"}]]
        with patch("market.dt.datetime", wraps=dt.datetime) as clock:
            clock.now.return_value = NOW
            market.scheduled()
        write = db.call_args
        self.assertIn("ticker=eq.SPY&updated_at=eq.", write.args[0])
        self.assertIn("%2B", write.args[0])
        self.assertEqual(write.kwargs["method"], "PATCH")
        self.assertEqual(write.args[1]["data"]["c"], stock()["c"])

    @patch("market.collect", return_value={"items": []})
    @patch("market.events.refresh")
    @patch("market.db")
    def test_late_and_repeated(self, db, refresh, collect):
        with patch("market.dt.datetime", wraps=dt.datetime) as clock:
            clock.now.return_value = NOW.replace(hour=10)
            db.return_value = [{"ticker": "SPY", "updated_at": "v", "data": stock()}]
            with self.assertRaisesRegex(SystemExit, "Missed"):
                market.scheduled()
            collect.assert_not_called()
            db.assert_called_once()
            db.reset_mock()
            db.return_value = [
                {
                    "ticker": "SPY",
                    "updated_at": "v",
                    "data": stock(brief={"at": NOW.isoformat(), "mode": "premarket"}),
                }
            ]
            clock.now.return_value = NOW
            market.scheduled()
            collect.assert_not_called()
            db.return_value = [{"ticker": "SPY", "updated_at": "v", "data": stock()}]
            clock.now.side_effect = [NOW, NOW.replace(minute=30)]
            with self.assertRaisesRegex(SystemExit, "late"):
                market.scheduled()
            self.assertEqual(db.call_count, 2)

    @patch("market.collect")
    @patch("market.db")
    def test_late_backup_fails_only_after_a_real_miss(self, db, collect):
        today, before = str(NOW.date()), str(PREV)
        morning = {"at": NOW.isoformat(), "mode": "premarket"}
        evening = {"at": NOW.replace(hour=16).isoformat(), "mode": "evening"}
        saved = [
            stock(brief=morning),
            stock(brief=evening, premarketOn=today),
            stock(d=["2026-12-17"], brief=evening, premarketOn=today),
        ]
        missed = [
            stock(brief=evening),
            stock(brief=evening, premarketOn=before),
            stock(brief=dict(morning, at=before + "T08:47-05:00")),
            {},
        ]
        with patch("market.dt.datetime", wraps=dt.datetime) as clock:
            clock.now.return_value = NOW.replace(hour=16, minute=52)
            for data in saved:
                db.return_value = [{"ticker": "SPY", "updated_at": "v", "data": data}]
                market.scheduled()
            for data in missed:
                db.return_value = [{"ticker": "SPY", "updated_at": "v", "data": data}]
                with self.assertRaisesRegex(SystemExit, "Missed"):
                    market.scheduled()
        collect.assert_not_called()
        self.assertTrue(all("method" not in c.kwargs for c in db.call_args_list))

    def test_evening_job_remembers_the_morning_refresh(self):
        first = market.premarket_day(
            {"brief": {"at": "2026-12-17T08:47-05:00", "mode": "premarket"}}
        )
        self.assertEqual(first, "2026-12-17")
        after = {"brief": {"at": "2026-12-17T16:38-05:00", "mode": "evening"}}
        self.assertEqual(market.premarket_day({**after, "premarketOn": first}), first)
        self.assertIsNone(market.premarket_day(after))
        self.assertIsNone(market.premarket_day(None))

    @patch("market.db")
    def test_preview_never_writes(self, db):
        with (
            patch("sys.argv", ["market", "--scheduled", "--snapshot", "fake"]),
            patch("sys.stderr"),
            self.assertRaises(SystemExit),
        ):
            market.main()
        db.assert_not_called()
