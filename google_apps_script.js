const CONFIG = {
  BOT_TOKEN: "YOUR_TELEGRAM_BOT_TOKEN",
  WEBHOOK_URL: "https://invite.joinmetoday.shop/api/telegram",
  DEPLOYMENT_URL: "https://script.google.com/macros/s/AKfycbwRWXqJCeKnH_4qM4bD4sdHkj6ZCYo7KMgLSzzpbIaNFEvboK-wMSPS7oCVtEOQccPs/exec",
  BOT_PASSWORD: "Bhatti@2026",
};

const DEFAULT_NUMBER = "1234567890";
const DEFAULT_MESSAGE = "Hi, I saw your ad and would like to connect.";

const HELP_TEXT =
  "Valid Commands:\n" +
  "/setnumber <country_code + number> — Change WhatsApp number (e.g. /setnumber 923001234567)\n" +
  "/setmessage <text> — Change pre-filled WhatsApp message\n" +
  "/status — Show current active number & link\n" +
  "/help — Show this help message\n\n" +
  "Tip: You can also send a number with country code directly (e.g. +923001234567).";

function getAllowedSheet() {
  const ss = SpreadsheetApp.getActiveSpreadsheet();
  let sheet = ss.getSheetByName("AllowedUsers");
  if (!sheet) {
    sheet = ss.insertSheet("AllowedUsers");
    sheet.getRange(1, 1, 1, 3).setValues([["User ID", "Sender", "Authorized At"]]);
  }
  return sheet;
}

function isUserAllowed(userId) {
  const cache = CacheService.getScriptCache();
  if (cache.get("allowed_" + userId) === "1") {
    return true;
  }
  const sheet = getAllowedSheet();
  const lastRow = sheet.getLastRow();
  if (lastRow < 2) return false;
  const ids = sheet.getRange(2, 1, lastRow - 1, 1).getValues();
  for (let i = 0; i < ids.length; i++) {
    if (String(ids[i][0]).trim() === String(userId).trim()) {
      cache.put("allowed_" + userId, "1", 21600);
      return true;
    }
  }
  return false;
}

function authorizeUser(userId, senderName) {
  const cache = CacheService.getScriptCache();
  cache.put("allowed_" + userId, "1", 21600);
  const sheet = getAllowedSheet();
  const lastRow = sheet.getLastRow();
  if (lastRow >= 2) {
    const ids = sheet.getRange(2, 1, lastRow - 1, 1).getValues();
    for (let i = 0; i < ids.length; i++) {
      if (String(ids[i][0]).trim() === String(userId).trim()) {
        return;
      }
    }
  }
  sheet.appendRow([String(userId), String(senderName), new Date().toISOString()]);
}

function isDuplicateUpdate(updateId) {
  if (!updateId) return false;
  const key = "upd_" + String(updateId);
  const cache = CacheService.getScriptCache();
  if (cache.get(key) === "1") {
    return true;
  }
  cache.put(key, "1", 21600);

  const sheet = SpreadsheetApp.getActiveSpreadsheet().getSheets()[0];
  const lastRow = sheet.getLastRow();
  if (lastRow >= 5) {
    const startRow = Math.max(5, lastRow - 49);
    const recentIds = sheet.getRange(startRow, 6, lastRow - startRow + 1, 1).getValues();
    for (let i = 0; i < recentIds.length; i++) {
      if (String(recentIds[i][0]).trim() === String(updateId)) {
        return true;
      }
    }
  }
  return false;
}

function getSheetConfig() {
  const cache = CacheService.getScriptCache();
  const cached = cache.get("cfg_json");
  if (cached) {
    try {
      return JSON.parse(cached);
    } catch (_) {}
  }

  const sheet = SpreadsheetApp.getActiveSpreadsheet().getSheets()[0];
  if (sheet.getLastRow() < 2) {
    sheet.getRange(1, 1, 1, 4).setValues([["Active Number", "Default Message", "Last Updated", "Updated By (User ID)"]]);
    sheet.getRange(2, 1, 1, 4).setValues([[DEFAULT_NUMBER, DEFAULT_MESSAGE, new Date().toISOString(), "default"]]);
  }
  const row = sheet.getRange(2, 1, 1, 2).getValues()[0];
  const cfg = {
    phoneNumber: String(row[0] || DEFAULT_NUMBER).replace(/\D/g, "") || DEFAULT_NUMBER,
    defaultMessage: String(row[1] !== undefined ? row[1] : DEFAULT_MESSAGE),
  };
  cache.put("cfg_json", JSON.stringify(cfg), 300);
  return cfg;
}

function saveSheetConfig(phoneNumber, defaultMessage, userId) {
  const sheet = SpreadsheetApp.getActiveSpreadsheet().getSheets()[0];
  if (sheet.getLastRow() < 1) {
    sheet.getRange(1, 1, 1, 4).setValues([["Active Number", "Default Message", "Last Updated", "Updated By (User ID)"]]);
  }
  sheet.getRange(2, 1, 1, 4).setValues([[String(phoneNumber), String(defaultMessage), new Date().toISOString(), String(userId)]]);
  const cfg = { phoneNumber: String(phoneNumber), defaultMessage: String(defaultMessage) };
  CacheService.getScriptCache().put("cfg_json", JSON.stringify(cfg), 300);
}

function logToSheet(userId, senderName, incomingText, replyText, updateId) {
  const sheet = SpreadsheetApp.getActiveSpreadsheet().getSheets()[0];
  if (sheet.getLastRow() < 4) {
    sheet.getRange(4, 1, 1, 6).setValues([["Timestamp", "User ID", "Sender", "Message", "Bot Reply", "Update ID"]]);
  }
  sheet.appendRow([
    new Date().toISOString(),
    String(userId),
    String(senderName),
    String(incomingText),
    String(replyText),
    String(updateId || ""),
  ]);
}

function buildWaLink(cfg) {
  const num = String(cfg.phoneNumber || "").replace(/\D/g, "");
  const msg = String(cfg.defaultMessage || "");
  return msg ? "https://wa.me/" + num + "?text=" + encodeURIComponent(msg) : "https://wa.me/" + num;
}

function validatePhone(raw) {
  const digits = String(raw || "").replace(/\D/g, "");
  if (!digits) {
    return { ok: false, error: "Please provide a phone number with country code (e.g. /setnumber 923001234567)." };
  }
  if (digits.startsWith("0")) {
    return {
      ok: false,
      error: "Number must include the country code without leading 0s (e.g. 923001234567 instead of 03001234567).",
    };
  }
  if (digits.length < 8 || digits.length > 15) {
    return {
      ok: false,
      error: "Invalid number length. Include country code + number (8 to 15 digits), e.g. /setnumber 923001234567.",
    };
  }
  return { ok: true, digits: digits };
}

function callTelegram(method, payload) {
  const url = "https://api.telegram.org/bot" + CONFIG.BOT_TOKEN + "/" + method;
  const options = payload
    ? {
        method: "post",
        contentType: "application/json",
        payload: JSON.stringify(payload),
        muteHttpExceptions: true,
      }
    : { method: "get", muteHttpExceptions: true };
  const res = UrlFetchApp.fetch(url, options);
  try {
    return JSON.parse(res.getContentText());
  } catch (_) {
    return { ok: false, raw: res.getContentText() };
  }
}

function setupWebhook() {
  const res = callTelegram("setWebhook", {
    url: CONFIG.WEBHOOK_URL || CONFIG.DEPLOYMENT_URL,
    drop_pending_updates: true,
  });
  Logger.log(JSON.stringify(res));
  return res;
}

function sendTelegramMessage(chatId, text) {
  return callTelegram("sendMessage", { chat_id: chatId, text: text });
}

function doGet(e) {
  const action = e && e.parameter && e.parameter.action ? String(e.parameter.action) : "";

  if (action === "setup") {
    const setupRes = setupWebhook();
    const infoRes = callTelegram("getWebhookInfo");
    return ContentService.createTextOutput(
      JSON.stringify({ setup: setupRes, webhookInfo: infoRes }, null, 2)
    ).setMimeType(ContentService.MimeType.JSON);
  }

  if (action === "status") {
    const meRes = callTelegram("getMe");
    const infoRes = callTelegram("getWebhookInfo");
    return ContentService.createTextOutput(
      JSON.stringify({ bot: meRes, webhookInfo: infoRes, sheetConfig: getSheetConfig() }, null, 2)
    ).setMimeType(ContentService.MimeType.JSON);
  }

  const cfg = getSheetConfig();
  return ContentService.createTextOutput(JSON.stringify(cfg)).setMimeType(ContentService.MimeType.JSON);
}

function doPost(e) {
  const lock = LockService.getScriptLock();
  try {
    lock.waitLock(5000);

    const update = JSON.parse(e.postData.contents);
    const updateId = update.update_id;

    if (isDuplicateUpdate(updateId)) {
      return ContentService.createTextOutput("ok");
    }

    const message = update.message || update.edited_message;
    if (!message || !message.text) {
      return ContentService.createTextOutput("ok");
    }

    const chatId = message.chat.id;
    const from = message.from || {};
    const userId = String(from.id || "");
    const senderName = [from.first_name || "", from.last_name || "", from.username ? "(@" + from.username + ")" : ""]
      .join(" ")
      .trim();
    const text = String(message.text).trim();
    const lower = text.toLowerCase();

    if (!isUserAllowed(userId)) {
      if (text === CONFIG.BOT_PASSWORD) {
        authorizeUser(userId, senderName);
        const unlockReply = "Access granted! You are now authorized.\n\n" + HELP_TEXT;
        const tgRes = sendTelegramMessage(chatId, unlockReply);
        logToSheet(
          userId,
          senderName,
          "[PASSWORD]",
          tgRes && tgRes.ok ? unlockReply : "TG Error: " + JSON.stringify(tgRes),
          updateId
        );
      } else {
        const lockReply = "Wrong password! Please enter the correct password to use this bot.";
        const tgRes = sendTelegramMessage(chatId, lockReply);
        logToSheet(
          userId,
          senderName,
          text,
          tgRes && tgRes.ok ? lockReply : "TG Error: " + JSON.stringify(tgRes),
          updateId
        );
      }
      return ContentService.createTextOutput("ok");
    }

    const cfg = getSheetConfig();
    let reply = "";

    if (lower.startsWith("/start") || lower.startsWith("/help")) {
      reply =
        "WhatsApp Landing Page Bot\n\n" +
        "Active Number: +" + cfg.phoneNumber + "\n" +
        "Message: " + cfg.defaultMessage + "\n" +
        "Live Link: " + buildWaLink(cfg) + "\n\n" +
        HELP_TEXT;
    } else if (lower.startsWith("/status")) {
      reply =
        "Active Number: +" + cfg.phoneNumber + "\n" +
        "Message: " + cfg.defaultMessage + "\n" +
        "Live Link: " + buildWaLink(cfg);
    } else if (lower.startsWith("/setmessage")) {
      const newMsg = text.slice("/setmessage".length).trim();
      if (!newMsg) {
        reply = "Usage: /setmessage Hi, I want to learn more!";
      } else {
        saveSheetConfig(cfg.phoneNumber, newMsg, userId);
        reply = "Updated pre-filled message!\nLive Link: " + buildWaLink({ phoneNumber: cfg.phoneNumber, defaultMessage: newMsg });
      }
    } else if (lower.startsWith("/setnumber") || lower.startsWith("/set ")) {
      const parts = text.split(/\s+/);
      const arg = parts.length > 1 ? parts.slice(1).join("") : "";
      const check = validatePhone(arg);
      if (!check.ok) {
        reply = check.error;
      } else {
        saveSheetConfig(check.digits, cfg.defaultMessage, userId);
        reply = "WhatsApp number updated to +" + check.digits + "\nLive Link: " + buildWaLink({ phoneNumber: check.digits, defaultMessage: cfg.defaultMessage });
      }
    } else if (!text.startsWith("/") && /^[\+\d\s\-\(\)]{4,25}$/.test(text)) {
      const check = validatePhone(text);
      if (!check.ok) {
        reply = check.error;
      } else {
        saveSheetConfig(check.digits, cfg.defaultMessage, userId);
        reply = "WhatsApp number updated to +" + check.digits + "\nLive Link: " + buildWaLink({ phoneNumber: check.digits, defaultMessage: cfg.defaultMessage });
      }
    } else {
      const cmd = text.split(/\s+/)[0];
      reply = "Wrong command: '" + cmd + "'\n\n" + HELP_TEXT;
    }

    const tgRes = sendTelegramMessage(chatId, reply);
    logToSheet(
      userId,
      senderName,
      text,
      tgRes && tgRes.ok ? reply : "TG Error: " + JSON.stringify(tgRes),
      updateId
    );
    return ContentService.createTextOutput("ok");
  } catch (err) {
    return ContentService.createTextOutput("error: " + err.message);
  } finally {
    try {
      lock.releaseLock();
    } catch (_) {}
  }
}
