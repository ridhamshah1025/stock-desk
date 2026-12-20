import datetime as dt
import unittest

import exchange_calendars as xc
from annual_iv import collect, estimate, monthly, score


class AnnualIV(unittest.TestCase):
    def test_range(self):
        sessions = list(range(252))
        rows = {i: {"iv": 10 if i < 100 else 50} for i in sessions}
        rows[251]["iv"] = 20
        rows[200]["iv"] = 20
        result = score(rows, sessions)
        self.assertEqual(result["rank"], 25)
        self.assertEqual(result["percentile"], 39.8)
        self.assertEqual(result["count"], 251)
        self.assertIsNone(score({k: v for k, v in rows.items() if k != 251}, sessions))
        self.assertIsNone(score({k: v for k, v in rows.items() if k > 30}, sessions))
        self.assertIsNone(
            score({k: v for k, v in rows.items() if not 10 <= k < 20}, sessions)
        )
        self.assertIsNone(score({key: {"iv": 20} for key in sessions}, sessions))

    def test_pairs(self):
        row = {"spot": 100, "days": 90, "k": 100}
        self.assertIsNone(estimate(row, [1, None]))
        self.assertIsNone(estimate(row, [2, 20]))
        self.assertAlmostEqual(estimate(row, [6.41, 5.43]), 30, delta=0.1)

    def test_expiry_and_fallback(self):
        cal = xc.get_calendar("XNYS")
        self.assertEqual(str(monthly(dt.date(2026, 3, 20), cal)[0]), "2026-06-18")
        day = "2026-12-18"

        def fetch(symbols, start, end):
            for s in symbols:
                if "270219" in s and s.endswith("00100000"):
                    yield (s, day), 5 if "C" in s else 4.3

        result = collect("MU", {day: 100}, cal, fetch)
        self.assertEqual(result[day]["days"], 63)
        self.assertEqual(result[day]["k"], 100)
