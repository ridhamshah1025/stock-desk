import datetime as dt
import unittest

import structure
from sessions import ET, close_window

# A single central high and low followed by five narrower sessions.
BASE = [(10, 6, 8)] * 5 + [(12, 4, 8)] + [(10, 6, 8)] * 5


def bars(rows):
    return {**dict(zip("hlc", map(list, zip(*rows)))), "d": list(range(len(rows)))}


def states(*tail):
    return list(structure.history(bars(BASE + list(tail))))


class StructureTests(unittest.TestCase):
    def test_delay_and_touch(self):
        s = states((12, 4, 12), (13, 3, 4))
        self.assertIsNone(s[9]["high"])
        self.assertEqual(s[10]["high"], {"price": 12, "pivot": 5, "known": 10})
        self.assertIsNone(s[11]["last"])
        self.assertEqual(s[11]["wicks"], [])
        self.assertIsNone(s[12]["last"])
        self.assertEqual(
            s[12]["wicks"], [{"side": "up", "price": 12}, {"side": "down", "price": 4}]
        )

    def test_gap_repeat_and_reversal(self):
        s = states((15, 13, 14), (16, 13, 15), (10, 3, 3))
        self.assertEqual(s[11]["last"]["kind"], "first")
        self.assertIsNone(s[11]["high"])
        self.assertEqual(s[12]["last"], s[11]["last"])
        self.assertEqual(
            s[13]["last"],
            {
                "price": 4,
                "pivot": 5,
                "known": 10,
                "day": 13,
                "close": 3,
                "side": "down",
                "kind": "CHoCH",
            },
        )

    def test_new_swing_then_continuation(self):
        s = states((15, 8, 13), *[(14, 8, 13)] * 5, (17, 8, 16))
        self.assertEqual(s[-2]["high"]["known"], 16)
        self.assertEqual(s[-1]["last"]["kind"], "BOS")
        self.assertEqual(s[-1]["last"]["price"], 15)

    def test_old_level_checked_before_replacement(self):
        s = states((15, 5, 10), *[(11, 6, 10)] * 4, (14, 8, 13))
        self.assertEqual(s[-1]["last"]["price"], 12)
        self.assertEqual(s[-1]["high"]["price"], 15)

    def test_equal_high_uses_latest_confirmed_date(self):
        s = states((12, 6, 10), *[(11, 6, 10)] * 5)
        self.assertEqual(s[-2]["high"]["pivot"], 5)
        self.assertEqual(s[-1]["high"]["pivot"], 11)

    def test_prefixes(self):
        rows = BASE + [(9, 2, 3), (10, 4, 8)] + BASE + [(13, 9, 13)]
        for i, state in enumerate(structure.history(bars(rows))):
            self.assertEqual(state, list(structure.history(bars(rows[: i + 1])))[-1])

    def test_early_close_and_bad_inputs(self):
        b = bars(BASE)
        b["d"] = [
            f"2026-12-{d:02}" for d in (10, 11, 14, 15, 16, 17, 18, 21, 22, 23, 24)
        ]
        at = dt.datetime(2026, 12, 24, 13, tzinfo=ET).timestamp()
        info = {"regularMarketTime": at, "regularMarketPrice": 8}
        self.assertIsNotNone(structure.snapshot(b, info))
        self.assertEqual(
            close_window(b, info | {"currency": "USD"}),
            {"asOf": "2026-12-24T13:00", "until": "2026-12-28T16:00", "currency": "USD"},
        )
        for patch in (
            {"regularMarketTime": at - 1},
            {"regularMarketTime": at + 86400},
            {"regularMarketPrice": 9},
            {"regularMarketPrice": None},
        ):
            self.assertIsNone(structure.snapshot(b, info | patch))
        for patch in (
            {"c": [8]},
            {"c": [float("nan")] + [8] * 10},
            {"d": ["2026-12-09"] + b["d"][1:]},
            {"l": [None] * 11},
        ):
            self.assertIsNone(structure.snapshot(b | patch, info))
        self.assertIsNone(structure.snapshot(b, {}))
        self.assertIsNone(structure.snapshot({}, info))


if __name__ == "__main__":
    unittest.main()
