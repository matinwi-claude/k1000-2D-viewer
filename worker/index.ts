/**
 * K1000 Parts Atlas: Cloudflare Worker.
 *
 * Serves the built site (dist/) and decides which websites may show it in an iframe.
 *
 * Browsers enforce the decision through the `Content-Security-Policy: frame-ancestors` header,
 * which this Worker sets on every response. A website may frame the atlas when either:
 *   1. it is listed in ALWAYS_ALLOWED_SITES (wrangler.jsonc), e.g. khaero.com; or
 *   2. the iframe address carries `key=…`, a signed embed key made by /embed for that one website.
 *      The key names its website, and the signature (HMAC-SHA256 with the EMBED_SECRET secret) stops
 *      anyone from changing it. Copying someone's iframe code to another website does not work,
 *      because the browser checks the real parent page against the website named in the key.
 *
 * A key stops working when its website is added to BLOCKED_SITES, or for everyone when EMBED_SECRET
 * is changed. Visitors who open the atlas directly (not in an iframe) are never affected.
 */

interface RateLimiter {
  limit(options: { key: string }): Promise<{ success: boolean }>;
}

export interface Env {
  ASSETS: { fetch(request: Request): Promise<Response> };
  /** Space- or comma-separated websites that may always embed, without a key. */
  ALWAYS_ALLOWED_SITES?: string;
  /** Space- or comma-separated websites whose embed keys no longer work. */
  BLOCKED_SITES?: string;
  /** Secret: signs embed keys. Changing it cancels every key ever handed out. */
  EMBED_SECRET?: string;
  /** Secret: the password verified people type on /embed to get their code. */
  EMBED_PASSWORD?: string;
  /** Optional: limits password attempts per visitor. */
  EMBED_LIMITER?: RateLimiter;
}

const KEY_PARAM = 'key';
const KEY_VERSION = 'v1';
const MAX_SITES_PER_KEY = 5;

// ───────────────────────────────────────────── websites

const HOST_RE = /^(?=.{1,253}$)(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z0-9-]{2,63}$/;

/**
 * Turns what a person typed ("https://www.Example.com/page", "example.com") into a bare host
 * ("example.com"), or null when it is not a public website address.
 */
export function normaliseSite(input: string): string | null {
  let s = input.trim().toLowerCase();
  if (!s) return null;
  if (!/^[a-z][a-z0-9+.-]*:\/\//.test(s)) s = `https://${s}`;
  let host: string;
  try {
    const u = new URL(s);
    if (u.protocol !== 'https:' && u.protocol !== 'http:') return null;
    if (u.username || u.password || u.port) return null;
    host = u.hostname;
  } catch {
    return null;
  }
  host = host.replace(/\.$/, '');
  if (host.startsWith('www.')) host = host.slice(4);
  if (!HOST_RE.test(host)) return null;
  if (/^[0-9.]+$/.test(host)) return null; // bare IP addresses
  return host;
}

function siteList(value: string | undefined): string[] {
  return (value ?? '')
    .split(/[\s,]+/)
    .map(normaliseSite)
    .filter((s): s is string => !!s);
}

/** A site covers itself and its www. form. */
function originsFor(site: string): string[] {
  return [`https://${site}`, `https://www.${site}`];
}

// ───────────────────────────────────────────── signed keys

const enc = new TextEncoder();

function b64url(bytes: Uint8Array): string {
  let bin = '';
  for (const b of bytes) bin += String.fromCharCode(b);
  return btoa(bin).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

function fromB64url(s: string): Uint8Array<ArrayBuffer> | null {
  if (!/^[A-Za-z0-9_-]*$/.test(s)) return null;
  try {
    const bin = atob(s.replace(/-/g, '+').replace(/_/g, '/') + '==='.slice((s.length + 3) % 4));
    return Uint8Array.from(bin, (c) => c.charCodeAt(0));
  } catch {
    return null;
  }
}

async function hmacKey(secret: string): Promise<CryptoKey> {
  return crypto.subtle.importKey('raw', enc.encode(secret), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign', 'verify']);
}

interface KeyPayload {
  /** websites this key is for */
  s: string[];
  /** issued at, seconds */
  t: number;
}

export async function makeEmbedKey(secret: string, sites: string[], now = Date.now()): Promise<string> {
  const payload: KeyPayload = { s: sites, t: Math.floor(now / 1000) };
  const body = b64url(enc.encode(JSON.stringify(payload)));
  const sig = new Uint8Array(await crypto.subtle.sign('HMAC', await hmacKey(secret), enc.encode(`${KEY_VERSION}.${body}`)));
  return `${KEY_VERSION}.${body}.${b64url(sig)}`;
}

/** The websites a key is good for, or null when the key is missing, altered or not ours. */
export async function readEmbedKey(secret: string, key: string): Promise<string[] | null> {
  const parts = key.split('.');
  if (parts.length !== 3 || parts[0] !== KEY_VERSION || key.length > 2000) return null;
  const sig = fromB64url(parts[2]);
  const body = fromB64url(parts[1]);
  if (!sig || !body) return null;
  const ok = await crypto.subtle.verify('HMAC', await hmacKey(secret), sig, enc.encode(`${KEY_VERSION}.${parts[1]}`));
  if (!ok) return null;
  try {
    const p = JSON.parse(new TextDecoder().decode(body)) as KeyPayload;
    if (!Array.isArray(p.s)) return null;
    const sites = p.s.map((s) => (typeof s === 'string' ? normaliseSite(s) : null)).filter((s): s is string => !!s);
    return sites.length ? sites.slice(0, MAX_SITES_PER_KEY) : null;
  } catch {
    return null;
  }
}

// ───────────────────────────────────────────── who may frame this response

interface FrameDecision {
  /** value of the frame-ancestors directive */
  ancestors: string;
  /** a key was given but is not valid (altered, from an old secret, or its site was blocked) */
  badKey: boolean;
}

async function decideFraming(url: URL, env: Env): Promise<FrameDecision> {
  const always = siteList(env.ALWAYS_ALLOWED_SITES);
  const allowed = new Set<string>(always.flatMap(originsFor));
  const key = url.searchParams.get(KEY_PARAM);
  let badKey = false;
  if (key) {
    const sites = env.EMBED_SECRET ? await readEmbedKey(env.EMBED_SECRET, key) : null;
    const blocked = new Set(siteList(env.BLOCKED_SITES));
    if (sites && !sites.some((s) => blocked.has(s))) sites.flatMap(originsFor).forEach((o) => allowed.add(o));
    else badKey = true;
  }
  return { ancestors: ["'self'", ...allowed].join(' '), badKey };
}

/** True when the browser says this request is for an iframe whose parent is not allowed by `ancestors`. */
function framedByOther(request: Request, ancestors: string, selfOrigin: string): boolean {
  if (request.headers.get('Sec-Fetch-Dest') !== 'iframe') return false;
  const referer = request.headers.get('Referer');
  if (!referer) return false; // unknown parent: leave it to the browser's frame-ancestors check
  let parent: string;
  try {
    parent = new URL(referer).origin;
  } catch {
    return false;
  }
  if (parent === selfOrigin) return false;
  return !ancestors.split(' ').includes(parent);
}

// ───────────────────────────────────────────── pages

const NOT_ALLOWED_HTML = `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>Embed not authorised</title><style>
html,body{height:100%;margin:0}body{display:grid;place-items:center;background:#090b0e;color:#fefefe;font:15px/1.5 Inter,-apple-system,BlinkMacSystemFont,'Segoe UI',sans-serif;text-align:center;padding:24px;box-sizing:border-box}
h1{font-size:17px;font-weight:600;margin:0 0 6px}p{margin:0;opacity:.75;max-width:420px}
</style></head><body><div><h1>K1000 Parts Atlas</h1><p>This website is not authorised to show the atlas. Verified partners can get an embed code for their own website from the K1000 team.</p></div></body></html>`;

function json(data: unknown, status = 200): Response {
  return new Response(JSON.stringify(data), {
    status,
    headers: { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' },
  });
}

/** Constant-time comparison, so response timing does not reveal how much of a password was right. */
async function samePassword(a: string, b: string): Promise<boolean> {
  const [ha, hb] = await Promise.all([a, b].map(async (s) => new Uint8Array(await crypto.subtle.digest('SHA-256', enc.encode(s)))));
  let diff = 0;
  for (let i = 0; i < ha.length; i++) diff |= ha[i] ^ hb[i];
  return diff === 0;
}

async function handleEmbedCode(request: Request, env: Env): Promise<Response> {
  if (request.method !== 'POST') return json({ error: 'method' }, 405);
  if (!env.EMBED_SECRET || !env.EMBED_PASSWORD) return json({ error: 'not-configured' }, 503);

  if (env.EMBED_LIMITER) {
    const ip = request.headers.get('CF-Connecting-IP') ?? 'unknown';
    const { success } = await env.EMBED_LIMITER.limit({ key: ip });
    if (!success) return json({ error: 'too-many' }, 429);
  }

  let body: { password?: unknown; sites?: unknown };
  try {
    body = await request.json();
  } catch {
    return json({ error: 'bad-request' }, 400);
  }
  const password = typeof body.password === 'string' ? body.password : '';
  if (!password || !(await samePassword(password, env.EMBED_PASSWORD))) return json({ error: 'wrong-password' }, 401);

  const raw = Array.isArray(body.sites) ? body.sites : [];
  const sites: string[] = [];
  for (const r of raw) {
    if (typeof r !== 'string' || !r.trim()) continue;
    const s = normaliseSite(r);
    if (!s) return json({ error: 'bad-site', site: r }, 400);
    if (!sites.includes(s)) sites.push(s);
  }
  if (!sites.length) return json({ error: 'no-site' }, 400);
  if (sites.length > MAX_SITES_PER_KEY) return json({ error: 'too-many-sites', max: MAX_SITES_PER_KEY }, 400);
  const blocked = new Set(siteList(env.BLOCKED_SITES));
  const refused = sites.find((s) => blocked.has(s));
  if (refused) return json({ error: 'blocked-site', site: refused }, 403);

  const key = await makeEmbedKey(env.EMBED_SECRET, sites);
  return json({ key, sites, origins: sites.flatMap(originsFor) });
}

export default {
  async fetch(request: Request, env: Env): Promise<Response> {
    const url = new URL(request.url);

    if (url.pathname === '/api/embed-code') return handleEmbedCode(request, env);

    // The code generator holds a password field: never let another site frame it.
    const isGenerator = url.pathname === '/embed' || url.pathname.startsWith('/embed/');
    const { ancestors, badKey } = isGenerator ? { ancestors: "'none'", badKey: false } : await decideFraming(url, env);

    const inIframe = request.headers.get('Sec-Fetch-Dest') === 'iframe';
    if (!isGenerator && ((badKey && inIframe) || framedByOther(request, ancestors, url.origin))) {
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
    res.headers.set('Content-Security-Policy', `frame-ancestors ${ancestors}`);
    if (isGenerator) res.headers.set('X-Robots-Tag', 'noindex');
    // The same page answers differently per key, so shared caches must not mix them up.
    const type = res.headers.get('Content-Type') ?? '';
    if (type.includes('text/html')) res.headers.set('Cache-Control', 'no-cache');
    return res;
  },
};
