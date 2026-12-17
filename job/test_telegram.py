import datetime as dt
import unittest
from unittest.mock import patch

import connect_telegram as setup
import morning
from test_morning import NOW, PREV


class Telegram(unittest.TestCase):
    def test_only_private_user_who_sent_nonce(self):
        def message(user=1, chat=1, kind="private", code="abc"):
            return {
                "message": {
                    "chat": {"type": kind, "id": chat},
                    "from": {"is_bot": False, "id": user},
                    "text": "/start " + code,
                }
            }

        ignored = [
            message(chat=3),
            message(kind="group"),
            message(code="other"),
            {"edited_message": {}},
        ]
        self.assertEqual(setup.private_id(ignored + [message()], "abc"), "1")
        for updates in [ignored, [message(), message(2, 2)]]:
            with self.assertRaises(SystemExit):
                setup.private_id(updates, "abc")

    @patch.dict("os.environ", MORNING_BOT_TOKEN="FAKE", MORNING_CHAT_ID="123")
    @patch("morning.http")
    def test_invalid_recipient_or_late_send(self, http):
        for result in [
            {"type": "group", "id": 123},
            {"type": "private", "id": 456},
            {},
        ]:
            http.return_value = {"ok": True, "result": result}
            with self.assertRaises(SystemExit):
                morning.deliver("test", NOW)
        http.return_value = {"ok": True, "result": {"type": "private", "id": 123}}
        with patch("morning.dt.datetime", wraps=dt.datetime) as clock:
            clock.now.return_value = NOW.replace(minute=30)
            with self.assertRaises(SystemExit):
                morning.deliver("test", NOW)
        self.assertTrue(all(c.args[0].endswith("getChat") for c in http.call_args_list))

    @patch("connect_telegram.subprocess.run")
    def test_value_not_in_command(self, run):
        run.return_value.returncode = 0
        setup.github("secret", "set", "MORNING_BOT_TOKEN", value="PRIVATE")
        self.assertNotIn("PRIVATE", run.call_args.args[0])
        self.assertEqual(run.call_args.kwargs["input"], "PRIVATE")

    def test_news_age_and_window(self):
        item = {"src": "Example", "t": "A headline", "at": "2026-12-17T08:15:00-05:00"}
        b = {
            "mode": "premarket",
            "at": "2026-12-17T08:50:00-05:00",
            "since": "2026-12-16T16:00:00-05:00",
            "items": [
                item,
                dict(item, t="future", at="2026-12-17T09:05:00-05:00"),
                dict(item, t="old", at="2026-12-16T15:00:00-05:00"),
            ],
        }
        lines = morning.headlines(b, PREV, NOW)
        self.assertEqual(len(lines), 2)
        self.assertIn("A headline", lines[1])
        self.assertIn("Overnight", lines[0])
        b["at"] = "2026-12-16T20:00:00-05:00"
        self.assertIn("Saved news only", morning.headlines(b, PREV, NOW)[0])
        b["at"] = "2026-12-17T10:00:00-05:00"
        self.assertIn("unavailable", morning.headlines(b, PREV, NOW)[0])

    @patch("connect_telegram.sys.stdin.isatty", return_value=True)
    @patch("connect_telegram.secrets.token_urlsafe", return_value="nonce")
    @patch(
        "connect_telegram.getpass.getpass",
        return_value="123:abcdefghijklmnopqrstuvwxyz",
    )
    @patch("builtins.input", side_effect=["", "SAVE"])
    @patch("connect_telegram.github", side_effect=["[]", "[]", "", ""])
    @patch(
        "connect_telegram.api",
        side_effect=[
            {"username": "test_bot"},
            [
                {
                    "message": {
                        "chat": {"type": "private", "id": 123},
                        "from": {"is_bot": False, "id": 123},
                        "text": "/start nonce",
                    }
                }
            ],
            {"type": "private", "id": 123},
        ],
    )
    @patch("sys.stdout")
    def test_setup_is_separate_from_activation(self, out, api, gh, *unused):
        setup.main()
        self.assertEqual(
            [c.args[1] for c in api.call_args_list], ["getMe", "getUpdates", "getChat"]
        )
        self.assertEqual(
            [c.args for c in gh.call_args_list[2:]],
            [
                ("secret", "set", "MORNING_CHAT_ID"),
                ("secret", "set", "MORNING_BOT_TOKEN"),
            ],
        )
        self.assertNotIn("abcdefghijklmnopqrstuvwxyz", str(out.mock_calls))

    @patch("sys.stdout")
    @patch("connect_telegram.secrets.randbelow", return_value=123)
    @patch("builtins.input", return_value="TEST")
    @patch(
        "connect_telegram.api", return_value={"chat": {"type": "private", "id": 123}}
    )
    @patch("connect_telegram.github", return_value="true\n")
    def test_activation_requires_receipt(self, gh, api, *_):
        with (
            patch("connect_telegram.getpass.getpass", return_value="123456"),
            self.assertRaises(SystemExit),
        ):
            setup.connect("fake", "123")
        gh.assert_not_called()
        with patch("connect_telegram.getpass.getpass", return_value="000123"):
            setup.connect("fake", "123")
        self.assertEqual(api.call_args.args[1], "sendMessage")
        self.assertIn("000123", api.call_args.args[2]["text"])
        self.assertEqual(
            [c.args[:2] for c in gh.call_args_list],
            [
                ("secret", "set"),
                ("secret", "set"),
                ("variable", "set"),
                ("variable", "get"),
            ],
        )
        self.assertEqual(
            gh.call_args_list[2].args[2:], ("MORNING_ENABLED", "--body", "true")
        )

    @patch("sys.argv", ["morning", "--send"])
    @patch("morning.time.sleep")
    @patch("morning.db", return_value=[])
    @patch("morning.live_inputs", return_value=(None, {}))
    @patch("morning.deliver")
    def test_early_start_waits_for_nine(self, deliver, inputs, db, sleep):
        early = NOW.replace(hour=8, minute=57, second=20)
        with patch("morning.dt.datetime", wraps=dt.datetime) as clock:
            clock.now.side_effect = [early, NOW]
            morning.main()
            sleep.assert_called_once_with(160)
            self.assertEqual(deliver.call_args.args[1], NOW)
            clock.now.side_effect = [early, NOW.replace(minute=30)]
            with self.assertRaises(SystemExit):
                morning.main()
            deliver.assert_called_once()
