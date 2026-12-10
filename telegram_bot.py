#!/usr/bin/env python3
"""
Telegram Bot to update WhatsApp number and default message in config.json.
Uses only Python 3 standard library (no external packages required).

Usage:
  export TELEGRAM_BOT_TOKEN="123456:ABC-DEF..."
  export ALLOWED_TELEGRAM_IDS="123456789"   # optional, comma-separated user IDs
  python3 telegram_bot.py
"""

import json
import os
import re
import ssl
import sys
import time
import urllib.error
import urllib.parse
import urllib.request

BASE_DIR = os.path.dirname(os.path.abspath(__file__))
CONFIG_PATH = os.path.join(BASE_DIR, "config.json")
ENV_PATH = os.path.join(BASE_DIR, ".env")


def load_dotenv(path):
    """Load simple KEY=VALUE pairs from a .env file if present."""
    if not os.path.exists(path):
        return
    with open(path, "r", encoding="utf-8") as f:
        for raw_line in f:
            line = raw_line.strip()
            if not line or line.startswith("#") or "=" not in line:
                continue
            key, val = line.split("=", 1)
            key = key.strip()
            val = val.strip().strip('"').strip("'")
            if key and key not in os.environ:
                os.environ[key] = val


def read_config():
    """Read current WhatsApp config from config.json."""
    default_cfg = {
        "phoneNumber": "1234567890",
        "defaultMessage": "Hi, I saw your ad and would like to connect.",
    }
    if not os.path.exists(CONFIG_PATH):
        return default_cfg
    try:
        with open(CONFIG_PATH, "r", encoding="utf-8") as f:
            data = json.load(f)
        return {
            "phoneNumber": str(data.get("phoneNumber", default_cfg["phoneNumber"])),
            "defaultMessage": str(data.get("defaultMessage", default_cfg["defaultMessage"])),
        }
    except Exception:
        return default_cfg


def write_config(cfg):
    """Atomically write config.json so static HTTP reads never see partial writes."""
    tmp_path = CONFIG_PATH + ".tmp"
    with open(tmp_path, "w", encoding="utf-8") as f:
        json.dump(cfg, f, indent=2)
        f.write("\n")
    os.replace(tmp_path, CONFIG_PATH)


def build_wa_link(cfg):
    """Construct the wa.me link from config."""
    number = re.sub(r"\D", "", cfg.get("phoneNumber", ""))
    msg = cfg.get("defaultMessage", "")
    if msg:
        return f"https://wa.me/{number}?text={urllib.parse.quote(msg)}"
    return f"https://wa.me/{number}"


def normalize_phone(raw_text):
    """
    Validate international phone number with country code (E.164 digits, 8-15 digits).
    Returns (digits, error_message).
    """
    cleaned = (raw_text or "").strip()
    if not cleaned:
        return None, "Please provide a phone number with country code (e.g. /setnumber 923001234567)."

    digits = re.sub(r"\D", "", cleaned)
    if digits.startswith("0"):
        return (
            None,
            "Number must include the country code without leading 0s "
            "(e.g. use 923001234567 instead of 03001234567, or +15551234567).",
        )
    if len(digits) < 8 or len(digits) > 15:
        return (
            None,
            "Invalid number length. Include the full country code + number (8 to 15 digits), "
            "e.g. /setnumber 923001234567 or /setnumber 15551234567.",
        )
    return digits, None


HELP_TEXT = (
    "Valid Commands:\n"
    "/setnumber <country_code + number> — Change WhatsApp number (e.g. /setnumber 923001234567)\n"
    "/setmessage <text> — Change pre-filled WhatsApp message\n"
    "/status — Show current number, message, and live link\n"
    "/help — Show this help message\n\n"
    "Tip: You can also send a number with country code directly (e.g. +923001234567)."
)


class TelegramBot:
    def __init__(self, token, allowed_ids=None):
        self.base_url = f"https://api.telegram.org/bot{token}"
        self.allowed_ids = allowed_ids or set()
        self.ssl_ctx = ssl.create_default_context()

    def api_call(self, method, payload=None, timeout=35):
        url = f"{self.base_url}/{method}"
        data = None
        headers = {}
        if payload is not None:
            data = json.dumps(payload).encode("utf-8")
            headers["Content-Type"] = "application/json"
        req = urllib.request.Request(url, data=data, headers=headers, method="POST" if data else "GET")
        with urllib.request.urlopen(req, timeout=timeout, context=self.ssl_ctx) as resp:
            return json.loads(resp.read().decode("utf-8"))

    def send_message(self, chat_id, text):
        try:
            self.api_call("sendMessage", {"chat_id": chat_id, "text": text})
        except Exception as exc:
            print(f"[warn] failed to send message to {chat_id}: {exc}", file=sys.stderr)

    def handle_message(self, message):
        chat = message.get("chat") or {}
        chat_id = chat.get("id")
        user = message.get("from") or {}
        user_id = str(user.get("id", ""))
        text = (message.get("text") or "").strip()

        if not chat_id or not text:
            return

        if self.allowed_ids and user_id not in self.allowed_ids:
            print(f"[auth] blocked message from user_id={user_id}", file=sys.stderr)
            self.send_message(chat_id, f"Unauthorized. Your Telegram ID is: {user_id}")
            return

        cfg = read_config()
        lower = text.lower()

        if lower.startswith("/start") or lower.startswith("/help"):
            reply = (
                "WhatsApp Landing Page Bot\n\n"
                f"Current Number: +{cfg['phoneNumber']}\n"
                f"Current Message: {cfg['defaultMessage']}\n"
                f"Live Link: {build_wa_link(cfg)}\n\n"
                + HELP_TEXT
            )
            self.send_message(chat_id, reply)
            return

        if lower.startswith("/status"):
            reply = (
                f"Current Number: +{cfg['phoneNumber']}\n"
                f"Current Message: {cfg['defaultMessage']}\n"
                f"Live Link: {build_wa_link(cfg)}"
            )
            self.send_message(chat_id, reply)
            return

        if lower.startswith("/setmessage"):
            new_msg = text[len("/setmessage"):].strip()
            if not new_msg:
                self.send_message(chat_id, "Usage: /setmessage Hi, I want to learn more!")
                return
            cfg["defaultMessage"] = new_msg
            write_config(cfg)
            self.send_message(
                chat_id,
                f"Updated pre-filled message!\nLive Link: {build_wa_link(cfg)}",
            )
            return

        if lower.startswith("/setnumber") or lower.startswith("/set "):
            arg = text.split(None, 1)[1] if len(text.split(None, 1)) > 1 else ""
            digits, err = normalize_phone(arg)
            if err:
                self.send_message(chat_id, err)
                return
            cfg["phoneNumber"] = digits
            write_config(cfg)
            self.send_message(
                chat_id,
                f"WhatsApp number updated to +{digits}\nLive Link: {build_wa_link(cfg)}",
            )
            return

        # Convenience: if user sends a raw phone number without a command
        if not text.startswith("/") and re.fullmatch(r"[\+\d\s\-\(\)]{4,25}", text):
            digits, err = normalize_phone(text)
            if err:
                self.send_message(chat_id, err)
                return
            cfg["phoneNumber"] = digits
            write_config(cfg)
            self.send_message(
                chat_id,
                f"WhatsApp number updated to +{digits}\nLive Link: {build_wa_link(cfg)}",
            )
            return

        self.send_message(
            chat_id,
            f"Wrong command: '{text.split()[0]}'\n\n{HELP_TEXT}",
        )

    def run(self):
        offset = 0
        print("Telegram bot polling started. Press Ctrl+C to stop.")
        while True:
            try:
                resp = self.api_call(
                    "getUpdates",
                    {"offset": offset, "timeout": 25, "allowed_updates": ["message"]},
                    timeout=35,
                )
                if not resp.get("ok"):
                    print(f"[warn] Telegram API error: {resp}", file=sys.stderr)
                    time.sleep(3)
                    continue

                for update in resp.get("result", []):
                    offset = update["update_id"] + 1
                    if "message" in update:
                        self.handle_message(update["message"])
            except urllib.error.HTTPError as exc:
                print(f"[error] HTTP {exc.code}: {exc.reason}", file=sys.stderr)
                time.sleep(5)
            except Exception as exc:
                print(f"[error] Polling error: {exc}", file=sys.stderr)
                time.sleep(3)


def main():
    load_dotenv(ENV_PATH)
    token = os.environ.get("TELEGRAM_BOT_TOKEN", "").strip()
    if not token:
        print(
            "Error: TELEGRAM_BOT_TOKEN is not set.\n"
            "Create a bot with @BotFather on Telegram, then run:\n"
            '  export TELEGRAM_BOT_TOKEN="your-token-here"\n'
            "  python3 telegram_bot.py",
            file=sys.stderr,
        )
        sys.exit(1)

    raw_ids = os.environ.get("ALLOWED_TELEGRAM_IDS", "").strip()
    allowed_ids = {i.strip() for i in raw_ids.split(",") if i.strip()} if raw_ids else set()
    if not allowed_ids:
        print(
            "[warn] ALLOWED_TELEGRAM_IDS is not set — anyone who finds your bot can change the number. "
            "Set ALLOWED_TELEGRAM_IDS to your Telegram user ID to lock it down."
        )

    bot = TelegramBot(token, allowed_ids=allowed_ids)
    bot.run()


if __name__ == "__main__":
    main()
