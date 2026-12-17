"""Hand-worked price sequences, event study boundaries and paper enrollment."""

import datetime as dt
import unittest

import smc
from sessions import ET, xc

# high, low, close. The sweep sets a new extreme of 16, then requires a later close.
LEG = [
    (10, 5, 8),
    (12, 7, 11),
    (11, 6, 8),
    (14, 8, 13),
    (13, 9, 11),
    (15, 6, 14),
    (16, 5.5, 12),
    (17, 7, 16),
    (18, 8, 17),
    (15, 4, 5),
]


def series(prices):
    return dict(zip("hlc", map(list, zip(*prices))))


def fixture(n=410):
    days = xc.get_calendar("XNYS").sessions_in_range("2024-01-02", "2026-12-16")[:n]
    return {
        "d": days.strftime("%Y-%m-%d").tolist(),
        "o": [8] * n,
        "v": [10] * n,
        **series([LEG[0]] * n),
    }


def stamp(d, time):
    return dt.datetime.fromisoformat(d + "T" + time).replace(tzinfo=ET)


class StudyTests(unittest.TestCase):
    def test_mirrored_path(self):
        for direction, prices in [
            (1, LEG),
            (-1, [(25 - l, 25 - h, 25 - c) for h, l, c in LEG]),
        ]:
            states = list(smc.protected(series(prices)))
            self.assertEqual(
                [s["kind"] for s in states],
                [None, "first", None, "BOS*", None, None, "IDM", None, "BOS", "CHoCH"],
            )
            self.assertEqual(states[3]["protected"], 5 if direction > 0 else 20)
            self.assertEqual(states[6]["target"], 16 if direction > 0 else 9)
            self.assertEqual(states[8]["protected"], 5.5 if direction > 0 else 19.5)
            self.assertEqual(states[8]["sweep"], 6)
            self.assertEqual(states[9]["bias"], -direction)
            for n in range(1, len(prices)):
                self.assertEqual(list(smc.protected(series(prices[:n]))), states[:n])

    def test_filters_and_snapshot(self):
        b = fixture()
        for key, values in series(LEG[:-1]).items():
            b[key][-len(values) :] = values
        b["o"][-len(LEG) + 1 :] = [l for h, l, c in LEG[:-1]]
        b["o"][-1] = 12
        chart = {"asof": b["d"][-1]}
        result = smc.snapshot(b, chart, None)
        self.assertEqual(result["today"], ["swept"])
        self.assertEqual(result["last"]["sweep"], b["d"][-3])
        self.assertEqual(result["paper"], [])
        b["v"][-1] = 11
        self.assertEqual(smc.snapshot(b, chart, None)["today"], ["swept", "filtered"])
        b["o"][-1] = 13
        self.assertEqual(smc.snapshot(b, chart, None)["today"], ["swept"])
        self.assertEqual(result["recent"]["starts"], 242)
        self.assertEqual(result["prior"]["starts"], 98)

    def test_missing_data(self):
        for key, value in [
            ("v", 0),
            ("o", float("nan")),
            ("c", 15),
            ("d", "2023-01-02"),
        ]:
            b = fixture()
            b[key][30] = value
            self.assertEqual(smc.snapshot(b, {"asof": b["d"][-1]}, None), {"paper": []})
        self.assertEqual(
            smc.snapshot(fixture(), None, {"paper": [{"day": "old"}]}),
            {"paper": [{"day": "old"}]},
        )

    def test_next_open_costs_and_window(self):
        b = fixture()
        b["o"][51] = 10
        b["c"][60] = 10
        signals = [(None, ["swept"])] * len(b["d"])
        self.assertFalse(list(smc.observations(b, signals, 50, 60)))
        (row,) = smc.observations(b, signals, 50, 61)
        self.assertEqual(row["entryDay"], b["d"][51])
        self.assertEqual(row["exitDay"], b["d"][60])
        self.assertEqual(row["gap"], 25)
        self.assertAlmostEqual(row["net"], 100 * (0.9995 / 1.0005 - 1))

    def test_baseline_weight(self):
        rows = [
            {"ticker": t, "net": n, "gap": -2, "rules": ["pivot"] if ok else []}
            for t, n, ok in [("A", 5, 1), ("A", -1, 1), ("B", 6, 1), ("B", 10, 0)]
        ]
        stats = smc.summarize(rows)
        self.assertEqual(stats["pivot"]["baseline"], 4)
        self.assertEqual(stats["pivot"]["losses"], 1)
        self.assertEqual(stats["pivot"]["gap"], 2)
        self.assertEqual(stats["swept"], {"n": 0})

    def test_forward_only_and_revisions(self):
        b = fixture()
        i = b["d"].index("2024-11-29")  # Friday half-day
        day = b["d"][i]
        then = {k: v[: i + 1] for k, v in b.items()}
        for at in [stamp(day, "12:59"), stamp("2024-12-02", "09:30")]:
            self.assertEqual(smc.paper_log(then, ["early"], [], at), [])
        now = stamp(day, "13:02")
        log = smc.paper_log(then, ["early"], [], now)
        self.assertEqual(smc.paper_log(then, ["pivot"], log, now), log)
        self.assertEqual(log[0]["due"], b["d"][i + 10])
        later = stamp(b["d"][-1], "19:00")
        finished = smc.paper_log(b, [], log, later)
        self.assertLess(finished[0]["net"], 0)
        b["c"][i] += 1
        self.assertEqual(smc.paper_log(b, [], log, later), log)
        self.assertEqual(smc.paper_log(b, [], finished, later), finished)
