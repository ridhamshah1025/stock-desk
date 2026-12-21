"""No network, credentials, or Telegram writes."""

import datetime as dt
import json
import unittest
from unittest.mock import patch
import awareness as a
import morning
import pulse
from test_morning import NOW


class AwarenessTest(unittest.TestCase):
    def test_schedule_and_time_zones(self):
        rows = list(a.sessions(dt.date(2026, 12, 24), dt.date(2026, 12, 27)))
        self.assertEqual(
            [(r["time"], r["t"]) for r in rows],
            [("13:00", "NYSE early close"), ("00:00", "NYSE closed")],
        )
        for day, hour in [(7, 14), (9, 13)]:
            d = dt.datetime(2026, 3, day, 9, tzinfo=a.ET)
            self.assertEqual(d.astimezone(dt.timezone.utc).hour, hour)
        for month, hour in [(1, 14), (7, 13)]:
            d = NOW.replace(month=month)
            self.assertEqual(d.astimezone(dt.timezone.utc).hour, hour)

    def test_agency_parsers_and_merge(self):
        raw = b'<div>December 2026<table><td><div>17<span class="ts-accordion-content"><a>Consumer Price Index</a><br/>(08:30)<br/><a>Initial Claims</a><br/>(08:30)</span></div></td></table></div>'
        ny = a.ny_dates(raw, NOW.date())
        fed = a.board_dates(
            json.dumps(
                {
                    "events": [
                        dict(
                            type="FOMC",
                            month="2026-12",
                            days="17",
                            title="FOMC Meeting",
                            time="2:00 p.m.",
                        )
                    ]
                }
            )
        )
        self.assertEqual(fed[0]["time"], "14:00")
        merged = a.merge(
            [
                dict(t=t, time="08:30", d="2026-12-17", impact="High")
                for t in ["CPI m/m", "CPI y/y"]
            ],
            ny + fed,
        )
        self.assertEqual(len(merged), 4)
        self.assertTrue(all(r["why"] for r in merged))
        with self.assertRaises(ValueError):
            a.ny_dates(raw, dt.date(2027, 1, 1))

    def test_unavailable_feeds_keep_saved_dates(self):
        old = "2026-12-17T02:00:00-05:00"
        prev = {
            "Federal Reserve": {
                "at": old,
                "rows": [dict(t="FOMC Minutes", d="2026-12-30", time="14:00")],
            }
        }

        def fail(*args, **kw):
            raise OSError

        cache, rows, issues = a.official(NOW, fail, prev)
        self.assertIn("Federal Reserve", issues)
        self.assertTrue(any(r.get("cached") for r in rows))
        self.assertEqual(cache["Federal Reserve"]["at"], old)

    def test_month_matched_results(self):
        rows = [
            dict(t="Non-Farm Employment Change", d="2026-12-17", time="08:30", fc="50K")
        ]
        data = [
            dict(year="2026", period="M10", value="159450"),
            dict(year="2026", period="M09", value="159400"),
        ]

        def fetch(ids):
            return {
                "status": "REQUEST_SUCCEEDED",
                "Results": {"series": [{"seriesID": ids[0], "data": data}]},
            }

        pulse.bls_results(rows, NOW, fetch)
        self.assertNotIn("act", rows[0])
        data.insert(0, dict(year="2026", period="M11", value="159490"))
        pulse.bls_results(rows, NOW.replace(hour=8), fetch)
        self.assertNotIn("act", rows[0])
        pulse.bls_results(rows, NOW, fetch)
        self.assertEqual(rows[0]["act"], "40K")
        msg = " ".join(morning.calendar(None, NOW, rows))
        self.assertIn("Reported", msg)
        self.assertIn("40K (est. 50K)", msg)

    def test_old_week_and_high_priority(self):
        old = [
            dict(
                country="USD",
                date="2026-12-10T10:00:00-05:00",
                title="GDP",
                impact="High",
            )
        ]
        self.assertIn("unavailable", morning.calendar(old, NOW)[0])
        rows = [
            dict(
                country="USD",
                date="2026-12-17T10:00:00-05:00",
                title=str(i),
                impact="Medium",
            )
            for i in range(7)
        ]
        rows.append(
            dict(
                country="USD",
                date="2026-12-17T14:00:00-05:00",
                title="FOMC Statement",
                impact="Low",
            )
        )
        self.assertIn("FOMC Statement", morning.calendar(rows, NOW)[0])

    @patch("morning.db", side_effect=[[{"session_day": "2026-12-17"}], None, []])
    @patch("morning.check_destination", return_value=("test/", "123"))
    @patch(
        "morning.http",
        return_value={
            "ok": True,
            "result": {"message_id": 1, "chat": {"type": "private", "id": 123}},
        },
    )
    def test_exactly_one_request_across_schedulers(self, send, dest, db):
        with patch("morning.dt.datetime", wraps=dt.datetime) as clock:
            clock.now.return_value = NOW
            morning.deliver("first", NOW)
            morning.deliver("backup", NOW)
        self.assertEqual(send.call_count, 1)
        self.assertIn("ignore-duplicates", db.call_args.args[2])

    @patch("morning.deliver")
    @patch("morning.db", return_value=[])
    @patch("morning.check_destination")
    def test_probe_never_sends(self, dest, db, deliver):
        with patch("sys.argv", ["morning", "--check"]):
            morning.main()
        dest.assert_called_once()
        deliver.assert_not_called()

    @patch("morning.deliver")
    def test_stale_dispatch(self, deliver):
        with (
            patch.dict("os.environ", CLOCK_DAY="2000-01-01"),
            patch("sys.argv", ["morning", "--send"]),
            self.assertRaises(SystemExit),
        ):
            morning.main()
        deliver.assert_not_called()
