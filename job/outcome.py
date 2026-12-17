"""Short, non-sensitive job outcomes for the Actions run page."""

import os


def record(message):
    # Only pass fixed text, counts and validated session dates here.
    print("Stock Desk |", message)
    path = os.environ.get("GITHUB_STEP_SUMMARY")
    if path:
        try:
            with open(path, "a", encoding="utf-8") as file:
                file.write(f"- {message}\n")
        except OSError:
            # Failure to write a summary must never trigger a second send.
            print("Run summary unavailable")


def stop(message):
    record(message)
    raise SystemExit(message)
