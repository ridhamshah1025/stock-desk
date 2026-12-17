import datetime as dt
import unittest

from events import ET
from put_finder import context, snapshot, verified

DAY = dt.date(2026, 12, 17)
OPEN = dt.datetime(2026, 12, 17, 9, 30, tzinfo=ET)
CLOSE = dt.datetime(2026, 12, 17, 16, 0, tzinfo=ET)
NOW = dt.datetime(2026, 12, 17, 17, 0, tzinfo=ET)


def chart(**extra):
    s = {
        "d": [f"d{i:02}" for i in range(30)], "c": [100.0] * 30, "h": [101.0] * 30, "l": [99.0] * 30,
        "structure": {}, "knife": False, "status": "below", "group": "quiet", "divs": [], "tails": [], "candles": [],
        "zones": [{"kind": "S", "lo": 90.0}], "weekly": {"zones": [], "momentum": "up"},
    }
    s.update(extra)
    return s


def quote(**extra):
    q = {
        "size": "REGULAR", "currency": "USD", "contract": "BRKB270129P00090000", "exp": "2027-01-29", "strike": 90.0,
        "stockTime": CLOSE.timestamp(), "stockPrice": 100.0, "bid": 1.0, "ask": 1.1,
        "last": "2026-12-17T15:30:00-05:00", "collected": "2026-12-17T16:30:00-05:00",
    }
    q.update(extra)
    return q


class Context(unittest.TestCase):
    def test_strike_is_capped_at_daily_support(self):
        self.assertEqual(context(chart())[0]["cap"], 90.0)

    def test_warnings_skip_the_stock(self):
        cases = [
            ({"zones": []}, "No daily support below price"),
            ({"knife": True}, "Recent breakdown or sharp decline"),
            ({"divs": [{"kind": "Bear", "b": 20}]}, "Bearish RSI divergence"),
            ({"tails": [{"i": 29, "k": "TT"}]}, "Reversal warning near a 20-day high"),
        ]
        for extra, reason in cases:
            self.assertEqual(context(chart(**extra))[1], reason, extra)

    def test_bullish_rsi_is_a_reversal_clue(self):
        self.assertEqual(context(chart(divs=[{"kind": "Bull", "b": 20}]))[0]["bottom"], "Bullish RSI")


class Quotes(unittest.TestCase):
    def ok(self, **extra):
        return verified(quote(**extra), "BRK-B", 100.0, OPEN, CLOSE, NOW)

    def test_same_session_quote_passes(self):
        self.assertTrue(self.ok())

    def test_bad_quotes_fail(self):
        for extra in ({"bid": 0.0}, {"ask": 0.9}, {"size": "MINI"}, {"stockPrice": 101.0},
                      {"last": "2026-12-16T15:30:00-05:00"}, {"contract": "BRKB270129C00090000"}, {"bid": None}):
            self.assertFalse(self.ok(**extra), extra)


class Snapshot(unittest.TestCase):
    def test_incomplete_data_keeps_the_history(self):
        old = {"history": [{"day": "2026-12-16", "skip": "x"}]}
        out = snapshot("MU", {}, {}, old, NOW)
        self.assertEqual(out["history"], old["history"])
        self.assertIn("skip", out)


if __name__ == "__main__":
    unittest.main()
