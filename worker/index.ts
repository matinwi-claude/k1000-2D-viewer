/**
 * K1000 Parts Atlas: Cloudflare Worker.
 *
 * Serves the built site (dist/) and decides which websites may show it in an iframe.
 *
 * Only the websites listed in ALLOWED_SITES (wrangler.jsonc) may embed the atlas. The Worker tells the
 * browser so with the `Content-Security-Policy: frame-ancestors` header on every response, and the
 * browser refuses to show the atlas inside any other website. Visitors who open the atlas directly
 * (not in an iframe) are never affected.
 */

export interface Env {
  ASSETS: { fetch(request: Request): Promise<Response> };
  /** Space- or comma-separated websites that may embed the atlas. */
  ALLOWED_SITES?: string;
}

const HOST_RE = /^(?=.{1,253}$)(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z0-9-]{2,63}$/;

/** "https://www.Example.com/page" or "example.com" → "example.com"; null if not a website address. */
export function normaliseSite(input: string): string | null {
  let s = input.trim().toLowerCase();
  if (!s) return null;
  if (!/^[a-z][a-z0-9+.-]*:\/\//.test(s)) s = `https://${s}`;
  let host: string;
  try {
    const u = new URL(s);
    if (u.username || u.password || u.port) return null;
    host = u.hostname.replace(/\.$/, '');
  } catch {
    return null;
  }
  if (host.startsWith('www.')) host = host.slice(4);
  if (!HOST_RE.test(host) || /^[0-9.]+$/.test(host)) return null;
  return host;
}

/**
 * Wix (khaero.com's site builder) puts an "Embed HTML" block inside its own iframe on *.filesusr.com.
 * The browser checks every frame between the atlas and the top page, so that middle frame must be allowed.
 * This lets no new website in: the top page must still be one of ALLOWED_SITES.
 */
const SITE_BUILDER_FRAMES = ['https://*.filesusr.com'];
const SITE_BUILDER_HOST_RE = /\.filesusr\.com$/;

/** Every origin that may frame the atlas: each listed site and its www. form. */
function allowedOrigins(env: Env): string[] {
  const sites = (env.ALLOWED_SITES ?? '')
    .split(/[\s,]+/)
    .map(normaliseSite)
    .filter((s): s is string => !!s);
  return [...new Set(sites)].flatMap((s) => [`https://${s}`, `https://www.${s}`]);
}

/** True when the browser says this is an iframe on a website that is not allowed. */
function framedByOther(request: Request, origins: string[], selfOrigin: string): boolean {
  if (request.headers.get('Sec-Fetch-Dest') !== 'iframe') return false;
  const referer = request.headers.get('Referer');
  if (!referer) return false; // unknown parent: the browser's frame-ancestors check still applies
  let parent: string;
  try {
    parent = new URL(referer).origin;
  } catch {
    return false;
  }
  if (parent === selfOrigin || origins.includes(parent)) return false;
  return !(parent.startsWith('https://') && SITE_BUILDER_HOST_RE.test(new URL(parent).hostname));
}

const NOT_ALLOWED_HTML = `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>Embed not authorised</title><style>
html,body{height:100%;margin:0}body{display:grid;place-items:center;background:#090b0e;color:#fefefe;font:15px/1.5 Inter,-apple-system,BlinkMacSystemFont,'Segoe UI',sans-serif;text-align:center;padding:24px;box-sizing:border-box}
h1{font-size:17px;font-weight:600;margin:0 0 6px}p{margin:0;opacity:.75;max-width:420px}
</style></head><body><div><h1>K1000 Parts Atlas</h1><p>This website is not authorised to show the atlas. To embed it, ask the K1000 team to add your website.</p></div></body></html>`;

export default {
  async fetch(request: Request, env: Env): Promise<Response> {
    const url = new URL(request.url);
    const origins = allowedOrigins(env);

    if (framedByOther(request, origins, url.origin)) {
      // Friendlier than the browser's blank "refused to connect" box, and shows nothing of the atlas.
      return new Response(NOT_ALLOWED_HTML, {
        status: 403,
        headers: {
          'Content-Type': 'text/html; charset=utf-8',
          'Cache-Control': 'no-store',
          'Content-Security-Policy': 'frame-ancestors *',
          'X-Content-Type-Options': 'nosniff',
        },
      });
    }

    const assetResponse = await env.ASSETS.fetch(request);
    const res = new Response(assetResponse.body, assetResponse);
    res.headers.set('Content-Security-Policy', `frame-ancestors ${["'self'", ...origins, ...SITE_BUILDER_FRAMES].join(' ')}`);
    return res;
  },
};
