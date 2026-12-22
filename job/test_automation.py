"""Exercise the scheduled boundaries without real credentials or network calls."""

import datetime as dt
import io
import tempfile
import unittest
from pathlib import Path
from unittest.mock import patch

import daily
import market
import morning
import outcome
import sessions
from test_morning import NOW, PREV, report, stock


class Automation(unittest.TestCase):
    def test_latest_close_holiday_and_early_close(self):
        early = NOW.replace(day=24, hour=13)
        self.assertEqual(sessions.completed_session(early), early.date())
        self.assertEqual(
            sessions.completed_session(early.replace(day=25)), early.date()
        )
        self.assertEqual(
            sessions.completed_session(early - dt.timedelta(seconds=1)),
            early.date() - dt.timedelta(days=1),
        )
        self.assertEqual(sessions.completed_session(NOW), PREV)

    def test_unverified_prices_are_not_candidates(self):
        for item in [
            stock(closeWindow=None),
            stock(closeWindow={"asOf": "2026-12-16T12:30"}),
            stock(c=None),
            stock(c=[100] * 199 + [float("nan")]),
            stock(d=stock()["d"][:-2] + ["2026-12-14", str(PREV)]),
        ]:
            self.assertIn("Stale or missing • TEST", report(TEST=item))
            self.assertNotIn("TEST closed", report(TEST=item))
            self.assertIn("paused", report(QQQ=item))

    @patch("daily.db")
    @patch("daily.check_marks", return_value=(None, {}))
    @patch("daily.changes", return_value=(["SPY"], [], [], {"SPY": stock()}))
    @patch("daily.time.sleep")
    @patch("fetch.one")
    @patch("sys.argv", ["daily"])
    @patch("sys.stderr")
    def test_partial_spy_cannot_replace_last_good_snapshot(
        self, stderr, get, sleep, changes, marks, db
    ):
        get.return_value = {"daily": [["2026-12-17", 1, 1, 1, 1, 1]] * 521, "info": {}}
        with self.assertRaisesRegex(SystemExit, "No verified SPY"):
            daily.main()
        db.assert_not_called()

    @patch("market.db")
    @patch("morning.db")
    @patch("morning.deliver")
    @patch("sys.argv", ["morning", "--send"])
    def test_closed_day_skips_both_jobs(self, deliver, brief_db, refresh_db):
        with patch("morning.dt.datetime", wraps=dt.datetime) as clock:
            clock.now.return_value = NOW.replace(day=25)
            morning.main()
            market.scheduled()
        brief_db.assert_not_called()
        refresh_db.assert_not_called()
        deliver.assert_not_called()

    @patch.dict("os.environ", MORNING_BOT_TOKEN="FAKE", MORNING_CHAT_ID="123")
    @patch("morning.claim", return_value=True)
    @patch("morning.http")
    def test_inconclusive_telegram_receipt_never_retried(self, http, claim):
        dest = {"type": "private", "id": 123}
        for response in [
            OSError("FAKE"),
            {"ok": False},
            {"ok": True},
            {"ok": True, "result": {"chat": dest}},
            {"ok": True, "result": {"chat": {**dest, "id": 124}, "message_id": 1}},
        ]:
            http.reset_mock()
            http.side_effect = [{"ok": True, "result": dest}, response]
            with (
                patch("morning.dt.datetime", wraps=dt.datetime) as clock,
                patch("sys.stdout", new_callable=io.StringIO) as log,
            ):
                clock.now.return_value = NOW
                with self.assertRaisesRegex(SystemExit, "unverified"):
                    morning.deliver("test", NOW)
                self.assertNotIn("FAKE", log.getvalue())
                self.assertEqual(http.call_count, 2)

    def test_summary_optional(self):
        with tempfile.TemporaryDirectory() as tmp:
            path = Path(tmp) / "summary"
            with patch.dict("os.environ", GITHUB_STEP_SUMMARY=str(path)):
                outcome.record("Preview only")
                self.assertIn("Preview only", path.read_text())
            with patch.dict("os.environ", GITHUB_STEP_SUMMARY=tmp):
                outcome.record("Telegram accepted")
