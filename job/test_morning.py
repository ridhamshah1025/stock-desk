import datetime as dt
import unittest
from unittest.mock import patch

import morning as brief
from sessions import xc

NOW = dt.datetime(2026, 12, 17, 9, tzinfo=brief.ET)
PREV = dt.date(2026, 12, 16)
DAYS = (
    xc.get_calendar("XNYS")
    .sessions_in_range("2026-01-01", str(PREV))[-200:]
    .strftime("%Y-%m-%d")
    .tolist()
)


def stock(**kwargs):
    return dict(
        {
            "d": DAYS.copy(),
            "closeWindow": {"asOf": "2026-12-16T16:00", "currency": "USD"},
            "c": [80] * 198 + [98, 102],
            "h": [90] * 198 + [100, 103],
            "status": "confirmed",
            "bo": {"i": 198, "volOk": True},
            "stretch": {"pctile": 70, "now": 1},
            "clues": [{"ok": True}] * 3,
            "co": {"next": "2027-02-01"},
        },
        **kwargs,
    )


def report(**kwargs):
    data = {
        "SPY": stock(etf=True, status="below"),
        "QQQ": stock(etf=True, status="below"),
        "TEST": stock(),
    }
    return brief.render({**data, **kwargs}, NOW, PREV)


class MorningTest(unittest.TestCase):
    def test_market_sessions(self):
        self.assertIsNone(brief.previous_close(dt.date(2026, 12, 25)))
        self.assertIsNone(brief.previous_close(dt.date(2026, 12, 19)))
        self.assertEqual(
            brief.previous_close(dt.date(2026, 12, 28)), dt.date(2026, 12, 24)
        )
        self.assertEqual(brief.previous_close(dt.date(2026, 3, 9)), dt.date(2026, 3, 6))
        self.assertEqual(brief.previous_close(NOW.date()), PREV)

    def test_countdown_uses_morning(self):
        s = report(TEST=stock(co={"next": "2026-12-17"}))
        self.assertIn("TEST today", s)
        self.assertNotIn("TEST closed", s)

    def test_freshness(self):
        self.assertIn("TEST closed above $100.00", report())
        self.assertIn("paused", report(SPY={}))
        self.assertNotIn("TEST closed", report(TEST=stock(d=["2026-12-15"])))
        self.assertIn("unknown", report(TEST=stock(co=None)))

    def test_blocked_and_old_signals(self):
        for ticker in [
            stock(knife=True),
            stock(bo=None),
            stock(clues=[]),
            stock(stretch={"pctile": 98, "now": 3}),
            stock(co={"next": "2026-12-31"}),
            stock(bo={"i": 197, "volOk": True}),
        ]:
            self.assertNotIn("TEST closed", report(TEST=ticker))
        down = stock(c=[150] * 198 + [98, 102], etf=True)
        self.assertNotIn("TEST closed", report(SPY=down, QQQ=down))

    def test_premarket(self):
        def price(minutes):
            return brief.quote(
                {
                    "preMarketPrice": 101,
                    "preMarketTime": (NOW - dt.timedelta(minutes=minutes)).timestamp(),
                },
                NOW,
                100,
            )

        self.assertIn("+1.0%", price(8))
        for n in [-1, 21, 1440]:
            self.assertIsNone(price(n))

    def test_calendar(self):
        rows = [
            {
                "country": "USD",
                "impact": "Low",
                "date": "2026-12-17T13:30:00+00:00",
                "title": "Import Prices m/m",
            },
            {
                "country": "USD",
                "impact": "High",
                "date": "2026-12-17T10:00:00-05:00",
                "title": "Later event",
            },
        ]
        ahead, past = brief.calendar(rows, NOW)
        self.assertIn("10:00 Later event", ahead)
        self.assertIn("08:30 Import Prices", past)
        self.assertIn("unverified", past)
        saved = [{"d": "2026-12-17", "time": "08:30", "t": "Philly Fed"}]
        self.assertIn("partial saved", brief.calendar(None, NOW, saved)[0])
        self.assertIn("unavailable", brief.calendar([], NOW)[0])

    @patch("morning.live_inputs", return_value=(None, {}))
    @patch(
        "morning.db",
        side_effect=[
            [{"ticker": "SPY", "data": stock(etf=True)}],
            [],
            [{"session_day": str(NOW.date())}],
            None,
        ],
    )
    @patch(
        "morning.http",
        side_effect=[
            {"ok": True, "result": {"id": 123, "type": "private"}},
            {
                "ok": True,
                "result": {"chat": {"id": 123, "type": "private"}, "message_id": 1},
            },
        ],
    )
    def test_delivery_to_private_chat_mock_only(self, send, db, inputs):
        class MockClock(dt.datetime):
            @classmethod
            def now(cls, tz=None):
                return NOW

        with (
            patch.object(brief.dt, "datetime", MockClock),
            patch.dict("os.environ", MORNING_BOT_TOKEN="TEST", MORNING_CHAT_ID="123"),
            patch("sys.argv", ["morning", "--send"]),
            patch("sys.stdout"),
        ):
            brief.main()
        self.assertEqual(send.call_count, 2)
        self.assertTrue(send.call_args_list[0].args[0].endswith("/getChat"))
        self.assertTrue(send.call_args.args[0].endswith("/sendMessage"))
        message = send.call_args.args[1]
        self.assertEqual(message["chat_id"], "123")
        self.assertIn("paused", message["text"])

    @patch("morning.http")
    def test_replay_cannot_send(self, send):
        with (
            patch("sys.argv", ["morning", "--date", "2026-12-17", "--send"]),
            patch("sys.stderr"),
            self.assertRaises(SystemExit),
        ):
            brief.main()
        send.assert_not_called()


if __name__ == "__main__":
    unittest.main()
