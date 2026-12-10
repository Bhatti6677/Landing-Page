/**
 * Google Apps Script — Telegram Bot Webhook connected to your Cloudflare Worker API.
 *
 * Setup:
 * 1. Open https://script.google.com and create a new project.
 * 2. Paste this entire file into Code.gs.
 * 3. Fill in CONFIG below (BOT_TOKEN, ALLOWED_USER_ID, CLOUDFLARE_API_URL, API_SECRET).
 * 4. Click Deploy -> New deployment -> Web app:
 *    - Execute as: Me
 *    - Who has access: Anyone
 * 5. Copy the Web App URL into WEB_APP_URL below, save, and run setupWebhook() once.
 */

const CONFIG = {
  BOT_TOKEN: "YOUR_TELEGRAM_BOT_TOKEN",
  ALLOWED_USER_ID: "8128854222",
  CLOUDFLARE_API_URL: "https://YOUR-CLOUDFLARE-DOMAIN.workers.dev/api/config",
  API_SECRET: "CHANGE_THIS_TO_YOUR_WORKER_API_SECRET",
  WEB_APP_URL: "https://script.google.com/macros/s/YOUR_SCRIPT_ID/exec",
};

const HELP_TEXT =
  "Valid Commands:\n" +
  "/setnumber <country_code + number> — Change WhatsApp number (e.g. /setnumber 923001234567)\n" +
  "/setmessage <text> — Change pre-filled WhatsApp message\n" +
  "/status — Show current number, message, and live link\n" +
  "/help — Show this help message\n\n" +
  "Tip: You can also send a number with country code directly (e.g. +923001234567).";

function setupWebhook() {
  const url =
    "https://api.telegram.org/bot" +
    CONFIG.BOT_TOKEN +
    "/setWebhook?url=" +
    encodeURIComponent(CONFIG.WEB_APP_URL);
  const res = UrlFetchApp.fetch(url, { muteHttpExceptions: true });
  Logger.log(res.getContentText());
}

function sendTelegramMessage(chatId, text) {
  const url = "https://api.telegram.org/bot" + CONFIG.BOT_TOKEN + "/sendMessage";
  UrlFetchApp.fetch(url, {
    method: "post",
    contentType: "application/json",
    payload: JSON.stringify({ chat_id: chatId, text: text }),
    muteHttpExceptions: true,
  });
}

function getCloudflareConfig() {
  const res = UrlFetchApp.fetch(CONFIG.CLOUDFLARE_API_URL, {
    method: "get",
    muteHttpExceptions: true,
  });
  return JSON.parse(res.getContentText());
}

function updateCloudflareConfig(payload) {
  const res = UrlFetchApp.fetch(CONFIG.CLOUDFLARE_API_URL, {
    method: "post",
    contentType: "application/json",
    headers: {
      Authorization: "Bearer " + CONFIG.API_SECRET,
    },
    payload: JSON.stringify(payload),
    muteHttpExceptions: true,
  });
  return {
    status: res.getResponseCode(),
    body: JSON.parse(res.getContentText()),
  };
}

function validatePhone(raw) {
  const digits = String(raw || "").replace(/\D/g, "");
  if (!digits) {
    return {
      ok: false,
      error: "Please provide a phone number with country code (e.g. /setnumber 923001234567).",
    };
  }
  if (digits.startsWith("0")) {
    return {
      ok: false,
      error:
        "Number must include the country code without leading 0s (e.g. 923001234567 instead of 03001234567, or +15551234567).",
    };
  }
  if (digits.length < 8 || digits.length > 15) {
    return {
      ok: false,
      error:
        "Invalid number length. Include the full country code + number (8 to 15 digits), e.g. /setnumber 923001234567.",
    };
  }
  return { ok: true, digits: digits };
}

function buildWaLink(cfg) {
  const num = String(cfg.phoneNumber || "").replace(/\D/g, "");
  const msg = String(cfg.defaultMessage || "");
  return msg ? "https://wa.me/" + num + "?text=" + encodeURIComponent(msg) : "https://wa.me/" + num;
}

function doPost(e) {
  try {
    const update = JSON.parse(e.postData.contents);
    const message = update.message;
    if (!message || !message.text) {
      return ContentService.createTextOutput("ok");
    }

    const chatId = message.chat.id;
    const userId = String(message.from && message.from.id ? message.from.id : "");
    const text = String(message.text).trim();
    const lower = text.toLowerCase();

    if (CONFIG.ALLOWED_USER_ID && userId !== CONFIG.ALLOWED_USER_ID) {
      sendTelegramMessage(chatId, "Unauthorized. Your Telegram ID is: " + userId);
      return ContentService.createTextOutput("ok");
    }

    if (lower.startsWith("/start") || lower.startsWith("/help")) {
      const cfg = getCloudflareConfig();
      sendTelegramMessage(
        chatId,
        "WhatsApp Landing Page Bot\n\n" +
          "Current Number: +" + cfg.phoneNumber + "\n" +
          "Current Message: " + cfg.defaultMessage + "\n" +
          "Live Link: " + buildWaLink(cfg) + "\n\n" +
          HELP_TEXT
      );
      return ContentService.createTextOutput("ok");
    }

    if (lower.startsWith("/status")) {
      const cfg = getCloudflareConfig();
      sendTelegramMessage(
        chatId,
        "Current Number: +" + cfg.phoneNumber + "\n" +
          "Current Message: " + cfg.defaultMessage + "\n" +
          "Live Link: " + buildWaLink(cfg)
      );
      return ContentService.createTextOutput("ok");
    }

    if (lower.startsWith("/setmessage")) {
      const newMsg = text.slice("/setmessage".length).trim();
      if (!newMsg) {
        sendTelegramMessage(chatId, "Usage: /setmessage Hi, I want to learn more!");
        return ContentService.createTextOutput("ok");
      }
      const res = updateCloudflareConfig({ defaultMessage: newMsg });
      if (res.status === 200 && res.body.ok) {
        sendTelegramMessage(chatId, "Updated pre-filled message!\nLive Link: " + res.body.waLink);
      } else {
        sendTelegramMessage(chatId, "API Error: " + (res.body.error || res.status));
      }
      return ContentService.createTextOutput("ok");
    }

    if (lower.startsWith("/setnumber") || lower.startsWith("/set ")) {
      const parts = text.split(/\s+/);
      const arg = parts.length > 1 ? parts.slice(1).join("") : "";
      const check = validatePhone(arg);
      if (!check.ok) {
        sendTelegramMessage(chatId, check.error);
        return ContentService.createTextOutput("ok");
      }
      const res = updateCloudflareConfig({ phoneNumber: check.digits });
      if (res.status === 200 && res.body.ok) {
        sendTelegramMessage(
          chatId,
          "WhatsApp number updated to +" + check.digits + "\nLive Link: " + res.body.waLink
        );
      } else {
        sendTelegramMessage(chatId, "API Error: " + (res.body.error || res.status));
      }
      return ContentService.createTextOutput("ok");
    }

    if (!text.startsWith("/") && /^[\+\d\s\-\(\)]{4,25}$/.test(text)) {
      const check = validatePhone(text);
      if (!check.ok) {
        sendTelegramMessage(chatId, check.error);
        return ContentService.createTextOutput("ok");
      }
      const res = updateCloudflareConfig({ phoneNumber: check.digits });
      if (res.status === 200 && res.body.ok) {
        sendTelegramMessage(
          chatId,
          "WhatsApp number updated to +" + check.digits + "\nLive Link: " + res.body.waLink
        );
      } else {
        sendTelegramMessage(chatId, "API Error: " + (res.body.error || res.status));
      }
      return ContentService.createTextOutput("ok");
    }

    const cmd = text.split(/\s+/)[0];
    sendTelegramMessage(chatId, "Wrong command: '" + cmd + "'\n\n" + HELP_TEXT);
    return ContentService.createTextOutput("ok");
  } catch (err) {
    return ContentService.createTextOutput("error: " + err.message);
  }
}
