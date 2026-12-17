"""Interactive setup for Stock Desk. Run locally from Terminal. Sends no alerts."""

import getpass
import json
import re
import secrets
import subprocess
import sys
import urllib.request
from http.client import HTTPException

REPO = "ridhamshah1025/stock-desk"


def api(token, method, payload=None):
    url = f"https://api.telegram.org/bot{token}/{method}"
    req = urllib.request.Request(
        url,
        json.dumps(payload or {}).encode(),
        headers={"Content-Type": "application/json"},
    )
    try:
        with urllib.request.urlopen(req, timeout=20) as response:
            result = json.load(response)
        if not result.get("ok"):
            raise ValueError
        return result["result"]
    except (OSError, ValueError, KeyError, HTTPException, AttributeError):
        raise SystemExit(
            "Telegram setup failed. Check the new bot token and connection."
        ) from None


def private_id(updates, code):
    ids = set()
    for update in updates:
        message = update.get("message") or {}
        sender, chat = message.get("from") or {}, message.get("chat") or {}
        if (
            message.get("text") == "/start " + code
            and chat.get("type") == "private"
            and not sender.get("is_bot", True)
            and chat.get("id") == sender.get("id")
            and isinstance(chat.get("id"), int)
            and chat["id"] > 0
        ):
            ids.add(chat["id"])
    if len(ids) != 1:
        raise SystemExit(
            "No unique match. Use your own private chat with a new bot and try again."
        )
    return str(ids.pop())


def github(*args, value=None):
    result = subprocess.run(
        ["gh", *args, "--repo", REPO],
        input=value,
        capture_output=True,
        text=True,
        check=False,
    )
    if result.returncode:
        raise SystemExit(
            "GitHub could not complete the setup. Check gh auth status and repository access."
        )
    return result.stdout


def main():
    if not sys.stdin.isatty():
        raise SystemExit("Run interactively in Terminal.")
    names = {r["name"] for r in json.loads(github("secret", "list", "--json", "name"))}
    if names.intersection({"MORNING_BOT_TOKEN", "MORNING_CHAT_ID"}):
        raise SystemExit(
            "Morning secrets already exist. Check repository settings before changing them."
        )
    if "MORNING_ENABLED" in {
        r["name"] for r in json.loads(github("variable", "list", "--json", "name"))
    }:
        raise SystemExit("Check the existing morning schedule before connecting a bot.")
    print("In Telegram, open @BotFather and create a dedicated bot with /newbot.")
    token = getpass.getpass("Paste the token here (hidden) and press Return. ").strip()
    if not re.fullmatch(r"[0-9]+:[\w-]{20,}", token, re.ASCII):
        raise SystemExit("Unexpected token format.")
    bot = api(token, "getMe")["username"]
    code = secrets.token_urlsafe(18)
    print(
        f"Open https://t.me/{bot}?start={code} in your own Telegram account and tap Start."
    )
    input("Press Return when done. ")
    chat = private_id(api(token, "getUpdates", {"limit": 100}), code)
    target = api(token, "getChat", {"chat_id": chat})
    if target.get("type") != "private" or str(target.get("id")) != chat:
        raise SystemExit("Cannot verify this chat.")
    print(
        f"Verified private chat for @{bot}. Setup saves two encrypted Actions secrets for {REPO}."
    )
    if input("Type SAVE to connect the bot and leave delivery disabled. ") != "SAVE":
        return
    github("secret", "set", "MORNING_CHAT_ID", value=chat)
    github("secret", "set", "MORNING_BOT_TOKEN", value=token)
    print("Connected. No delivery scheduled.")


if __name__ == "__main__":
    main()
