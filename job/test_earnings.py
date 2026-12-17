"""Local earnings window, call and alert checks."""

from unittest import TestCase

import analyze
import earnings
from test_morning import report, stock


class EarningsTests(TestCase):
    def test_regular_and_short_sessions(self):
        for day, time, expected in [
            ("17", "09:29", "before"),
            ("17", "09:30", "during"),
            ("17", "15:59", "during"),
            ("17", "16:00", "after"),
            ("24", "12:59", "during"),
            ("24", "13:00", "after"),
            ("25", "16:00", None),
            ("17", "00:00", None),
            ("17", "missing", None),
        ]:
            self.assertEqual(earnings.release_window(f"2026-12-{day} {time}"), expected)
        self.assertIsNone(earnings.release_window("2026-12-17"))

    def test_separate_call_and_release(self):
        info = {
            "earningsTimestampStart": 1797541200,
            "earningsTimestampEnd": 1797541200,
            "earningsCallTimestampStart": 1797543000,
            "isEarningsDateEstimate": False,
        }
        y = {"earn_dates": [{"date": "2026-12-17 16:00"}], "info": info}
        data = analyze.reactions(y, {"d": ["2026-12-16"], "o": [100], "c": [100]})
        self.assertEqual(data["next"]["session"], "after")
        self.assertEqual(data["next"]["callET"], "4:30 PM")
        result = report(MU=stock(co={"next": "2026-12-17"}, earn=data))
        self.assertIn("MU today · After close · Call 4:30 PM ET", result)
        self.assertNotIn("MU closed", result)

    def test_no_guess_from_call_or_legacy_after(self):
        row = earnings.schedule(
            {"date": "2026-12-17"}, {"earningsCallTimestampStart": 1797543000}
        )
        self.assertIsNone(row["session"])
        self.assertEqual(row["callET"], "4:30 PM")
        self.assertEqual(
            earnings.message_time({"earn": {"next": {"after": True}}}), "Time unknown"
        )

    def test_estimate_and_old_call(self):
        row = earnings.schedule(
            {"date": "2027-01-28 08:00"}, {"earningsCallTimestampStart": 1797543000}
        )
        self.assertNotIn("callET", row)
        self.assertEqual(
            earnings.message_time({"earn": {"next": row}}), "Before open (estimated)"
        )

    def test_conflicts(self):
        for start in [1797541200 - 9 * 3600, 1797541200 - 86400]:
            row = earnings.schedule(
                {"date": "2026-12-17 16:00"},
                {"earningsTimestampStart": start, "earningsTimestampEnd": 1797541200},
            )
            self.assertIsNone(row["session"])
        result = report(
            MU=stock(
                co={"next": "2026-12-17"},
                earn={"next": {"d": "2026-12-18", "session": "after"}},
            )
        )
        self.assertNotIn("MU today", result)

    def test_unknown_time_does_not_fabricate_gap(self):
        y = {"earn_dates": [{"date": "2026-12-17", "Reported EPS": 1}]}
        data = analyze.reactions(
            y,
            {
                "d": ["2026-12-16", "2026-12-17", "2026-12-18"],
                "o": [10, 11, 12],
                "c": [10, 11, 12],
            },
        )
        self.assertIsNone(data["rows"][0]["gap"])
