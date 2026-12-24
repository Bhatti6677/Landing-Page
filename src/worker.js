/**
 * Ultra-fast static Cloudflare Worker with no-store HTML headers
 * so visitors never get stuck on stale cached browser data.
 */
export default {
  async fetch(request, env) {
    if (!env.ASSETS) {
      return new Response("Not Found", { status: 404 });
    }
    const res = await env.ASSETS.fetch(request);
    const url = new URL(request.url);
    if (url.pathname === "/" || url.pathname === "/index.html") {
      const headers = new Headers(res.headers);
      headers.set("Cache-Control", "no-store, no-cache, must-revalidate, max-age=0");
      headers.set("Pragma", "no-cache");
      headers.set("Expires", "0");
      return new Response(res.body, { status: res.status, headers });
    }
    return res;
  },
};
