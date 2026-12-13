const CONFIG = {
  DEPLOYMENT_URL: "https://script.google.com/macros/s/AKfycbwRWXqJCeKnH_4qM4bD4sdHkj6ZCYo7KMgLSzzpbIaNFEvboK-wMSPS7oCVtEOQccPs/exec",
  API_SECRET: "PasswordBot44",
};

function getAllowedSheet() {
  const ss = SpreadsheetApp.getActiveSpreadsheet();
  let sheet = ss.getSheetByName("AllowedUsers");
  if (!sheet) {
    sheet = ss.insertSheet("AllowedUsers");
    sheet.getRange(1, 1, 1, 3).setValues([["User ID", "Sender", "Timestamp"]]);
  }
  return sheet;
}

function saveAllowedUser(userId, senderName) {
  if (!userId) return;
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
  sheet.appendRow([String(userId), String(senderName || ""), new Date().toISOString()]);
}

function getActivePhoneNumber() {
  const sheet = SpreadsheetApp.getActiveSpreadsheet().getSheets()[0];
  const a1 = String(sheet.getRange("A1").getValue() || "").replace(/\D/g, "");
  if (a1.length >= 8) return a1;
  const a2 = String(sheet.getRange("A2").getValue() || "").replace(/\D/g, "");
  return a2;
}

function saveActivePhoneNumber(phoneNumber) {
  const sheet = SpreadsheetApp.getActiveSpreadsheet().getSheets()[0];
  sheet.clearContents();
  sheet.getRange("A1").setValue(String(phoneNumber));
}

function validatePhone(raw) {
  const digits = String(raw || "").replace(/\D/g, "");
  if (!digits) {
    return { ok: false, error: "Please provide a phone number with country code (e.g. 923001234567)." };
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
      error: "Invalid number length. Include country code + number (8 to 15 digits).",
    };
  }
  return { ok: true, digits: digits };
}

function doGet() {
  const phoneNumber = getActivePhoneNumber();
  return ContentService.createTextOutput(
    JSON.stringify({ phoneNumber: phoneNumber, defaultMessage: "" })
  ).setMimeType(ContentService.MimeType.JSON);
}

function doPost(e) {
  const lock = LockService.getScriptLock();
  try {
    lock.waitLock(5000);

    const body = JSON.parse((e && e.postData && e.postData.contents) || "{}");

    if (body.action === "updateConfig") {
      if (String(body.secret || "").trim() !== CONFIG.API_SECRET) {
        return ContentService.createTextOutput(JSON.stringify({ ok: false, error: "Unauthorized" }))
          .setMimeType(ContentService.MimeType.JSON);
      }

      const check = validatePhone(body.phoneNumber);
      if (!check.ok) {
        return ContentService.createTextOutput(JSON.stringify({ ok: false, error: check.error }))
          .setMimeType(ContentService.MimeType.JSON);
      }

      const userId = String(body.userId || "");
      const senderName = String(body.senderName || "");

      saveActivePhoneNumber(check.digits);
      saveAllowedUser(userId, senderName);

      return ContentService.createTextOutput(
        JSON.stringify({
          ok: true,
          phoneNumber: check.digits,
          liveLink: "https://wa.me/" + check.digits,
        })
      ).setMimeType(ContentService.MimeType.JSON);
    }

    return ContentService.createTextOutput(JSON.stringify({ ok: true })).setMimeType(ContentService.MimeType.JSON);
  } catch (err) {
    return ContentService.createTextOutput(JSON.stringify({ ok: false, error: err.message }))
      .setMimeType(ContentService.MimeType.JSON);
  } finally {
    try {
      lock.releaseLock();
    } catch (_) {}
  }
}
