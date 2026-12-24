/**
 * Ultra-fast static Cloudflare Worker (zero external API/Apps Script latency).
 */
export default {
  async fetch(request, env) {
    if (env.ASSETS) {
      return env.ASSETS.fetch(request);
    }
    return new Response("Not Found", { status: 404 });
  },
};
