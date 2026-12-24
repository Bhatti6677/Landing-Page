/**
 * Cloudflare Worker:
 * - GET  /api/config  (and /config.json) -> fetches live WhatsApp config from Google Apps Script (or KV fallback)
 * - POST /api/config  -> updates WhatsApp config in KV (authenticated via API_SECRET)
 * - All other routes  -> serves static assets (index.html, etc.)
 */

const APPS_SCRIPT_URL =
  "https://script.google.com/macros/s/AKfycbwRWXqJCeKnH_4qM4bD4sdHkj6ZCYo7KMgLSzzpbIaNFEvboK-wMSPS7oCVtEOQccPs/exec";

const PERMANENT_MESSAGE = "I am interested in getting details about that";

// Traffic split percentage: 100% to targetLink, 0% to WhatsApp
const LINK_PERCENT = 100;

const DEFAULT_CONFIG = {
  phoneNumber: "6285928143648",
  defaultMessage: PERMANENT_MESSAGE,
  targetLink: "https://helloworld.joinmetoday.shop",
  linkPercent: LINK_PERCENT,
};

const KV_KEY = "whatsapp_config";

function jsonResponse(data, status = 200) {
  return new Response(JSON.stringify(data, null, 2), {
    status,
    headers: {
      "Content-Type": "application/json; charset=utf-8",
      "Cache-Control": "no-store, no-cache, must-revalidate",
      "Access-Control-Allow-Origin": "*",
      "Access-Control-Allow-Methods": "GET, POST, OPTIONS",
      "Access-Control-Allow-Headers": "Content-Type, Authorization, x-api-key",
    },
  });
}

function validatePhone(raw) {
  const digits = String(raw || "").replace(/\D/g, "");
  if (!digits) {
    return { ok: false, error: "Missing phoneNumber." };
  }
  if (digits.startsWith("0")) {
    return {
      ok: false,
      error: "Number must include country code without leading 0s (e.g. 923001234567).",
    };
  }
  if (digits.length < 8 || digits.length > 15) {
    return {
      ok: false,
      error: "Invalid number length. Include country code + number (8-15 digits).",
    };
  }
  return { ok: true, digits };
}

async function readConfig(env) {
  const envPercent = env.LINK_PERCENT !== undefined ? Number(env.LINK_PERCENT) : LINK_PERCENT;
  const basePercent = Number.isFinite(envPercent) ? Math.max(0, Math.min(100, envPercent)) : LINK_PERCENT;

  const scriptUrl = (env.APPS_SCRIPT_URL || APPS_SCRIPT_URL || "").trim();
  if (scriptUrl) {
    try {
      const res = await fetch(scriptUrl + "?t=" + Date.now(), {
        redirect: "follow",
        headers: { Accept: "application/json", "Cache-Control": "no-cache" },
        cf: { cacheTtl: 0, cacheEverything: false },
      });
      if (res.ok) {
        const parsed = await res.json();
        if (parsed && (parsed.phoneNumber || parsed.targetLink)) {
          const sheetLink = String(parsed.targetLink || "").trim();
          const mode = String(parsed.activeMode || "").trim().toLowerCase();
          return {
            phoneNumber: String(parsed.phoneNumber || DEFAULT_CONFIG.phoneNumber).replace(/\D/g, "") || DEFAULT_CONFIG.phoneNumber,
            defaultMessage: String(parsed.defaultMessage ?? DEFAULT_CONFIG.defaultMessage),
            targetLink: sheetLink || DEFAULT_CONFIG.targetLink,
            activeMode: mode || "split",
            linkPercent: mode === "link" ? 100 : basePercent,
          };
        }
      }
    } catch (_) {
      // Fall through to KV or default config
    }
  }

  if (env.CONFIG_KV) {
    const raw = await env.CONFIG_KV.get(KV_KEY);
    if (raw) {
      try {
        const parsed = JSON.parse(raw);
        return {
          phoneNumber: String(parsed.phoneNumber || DEFAULT_CONFIG.phoneNumber),
          defaultMessage: String(parsed.defaultMessage ?? DEFAULT_CONFIG.defaultMessage),
          targetLink: String(parsed.targetLink || DEFAULT_CONFIG.targetLink).trim(),
          activeMode: String(parsed.activeMode || "split").trim().toLowerCase(),
          linkPercent: parsed.linkPercent !== undefined ? Number(parsed.linkPercent) : basePercent,
        };
      } catch (_) {
        // Fallback to default on malformed JSON
      }
    }
  }
  return { ...DEFAULT_CONFIG, activeMode: "split" };
}

function resolveTargetUrl(cfg) {
  const num = String(cfg.phoneNumber || DEFAULT_CONFIG.phoneNumber).replace(/\D/g, "");
  const waUrl = `https://wa.me/${num}?text=${encodeURIComponent(PERMANENT_MESSAGE)}`;
  const linkUrl = String(cfg.targetLink || DEFAULT_CONFIG.targetLink).trim();
  const pct = Number.isFinite(Number(cfg.linkPercent)) ? Number(cfg.linkPercent) : LINK_PERCENT;

  if (/^https?:\/\//i.test(linkUrl) && Math.random() * 100 < pct) {
    return linkUrl;
  }
  return waUrl;
}

function isAuthorized(request, env) {
  const secret = (env.API_SECRET || "").trim();
  if (!secret) return false;
  const authHeader = request.headers.get("Authorization") || "";
  const bearer = authHeader.startsWith("Bearer ") ? authHeader.slice(7).trim() : "";
  const apiKey = (request.headers.get("x-api-key") || "").trim();
  return bearer === secret || apiKey === secret;
}

export default {
  async fetch(request, env) {
    const url = new URL(request.url);

    if (request.method === "OPTIONS" && url.pathname === "/api/config") {
      return jsonResponse({ ok: true }, 204);
    }

    if (url.pathname === "/api/config" || url.pathname === "/config.json") {
      if (request.method === "GET") {
        const cfg = await readConfig(env);
        return jsonResponse({ ...cfg, targetUrl: resolveTargetUrl(cfg) }, 200);
      }

      if (request.method === "POST" && url.pathname === "/api/config") {
        if (!env.API_SECRET) {
          return jsonResponse(
            { ok: false, error: "Server API_SECRET is not configured in Worker secrets." },
            500
          );
        }
        if (!isAuthorized(request, env)) {
          return jsonResponse({ ok: false, error: "Unauthorized." }, 401);
        }
        if (!env.CONFIG_KV) {
          return jsonResponse(
            { ok: false, error: "CONFIG_KV namespace is not bound to this Worker." },
            500
          );
        }

        let body;
        try {
          body = await request.json();
        } catch (_) {
          return jsonResponse({ ok: false, error: "Invalid JSON body." }, 400);
        }

        const current = await readConfig(env);
        const next = { ...current };

        if (body.phoneNumber !== undefined) {
          const check = validatePhone(body.phoneNumber);
          if (!check.ok) {
            return jsonResponse({ ok: false, error: check.error }, 400);
          }
          next.phoneNumber = check.digits;
        }

        if (body.defaultMessage !== undefined) {
          next.defaultMessage = String(body.defaultMessage).trim();
        }

        await env.CONFIG_KV.put(KV_KEY, JSON.stringify(next));
        const waLink = next.defaultMessage
          ? `https://wa.me/${next.phoneNumber}?text=${encodeURIComponent(next.defaultMessage)}`
          : `https://wa.me/${next.phoneNumber}`;

        return jsonResponse({ ok: true, config: next, waLink }, 200);
      }

      return jsonResponse({ ok: false, error: "Method not allowed." }, 405);
    }

    // Serve static landing page assets (inject live direct target URL into index.html with HTTP 200, zero redirects)
    if (env.ASSETS) {
      if (url.pathname === "/" || url.pathname === "/index.html") {
        const [assetRes, cfg] = await Promise.all([env.ASSETS.fetch(request), readConfig(env)]);
        const directTargetUrl = resolveTargetUrl(cfg);
        const html = (await assetRes.text()).replace(
          /href="https:\/\/(?:helloworld\.joinmetoday\.shop|fr7998\.d876389\.shop\/?)"|__LIVE_WA_URL__/g,
          `href="${directTargetUrl}"`
        );
        return new Response(html, {
          status: 200,
          headers: {
            "Content-Type": "text/html; charset=utf-8",
            "Cache-Control": "no-store, no-cache, must-revalidate",
            "X-Content-Type-Options": "nosniff",
            "X-Frame-Options": "DENY",
            "Referrer-Policy": "strict-origin-when-cross-origin",
          },
        });
      }
      return env.ASSETS.fetch(request);
    }
    return new Response("Not Found", { status: 404 });
  },
};
