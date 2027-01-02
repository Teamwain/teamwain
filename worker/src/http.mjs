// worker/src/http.mjs — responses, the OAuth state cookie, the Bearer session and CORS of the wizard backend (T28d, #468). Pure helpers.
// The wizard page (github.io) and the Worker are DIFFERENT sites, so no session cookie: the session is a Bearer token the page keeps in memory / sessionStorage.
// The only cookie is the short OAuth state cookie on the Worker's own domain (`__Host-`, Secure, HttpOnly, SameSite=Lax): it travels only with top-level redirects.
export const STATE_COOKIE = '__Host-tw_state';
const SECURITY_HEADERS = Object.freeze({ 'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff', 'Referrer-Policy': 'no-referrer' });

export function json(status, data, headers = {}) {
  return new Response(data === null ? null : JSON.stringify(data), { status, headers: { ...SECURITY_HEADERS, ...(data === null ? {} : { 'Content-Type': 'application/json; charset=utf-8' }), ...headers } });
}
export const empty = (status, headers = {}) => new Response(null, { status, headers: { ...SECURITY_HEADERS, ...headers } });
export const redirect = (location, cookies = []) => {
  const h = new Headers({ ...SECURITY_HEADERS, Location: location });
  for (const c of cookies) h.append('Set-Cookie', c);
  return new Response(null, { status: 302, headers: h });
};

/** Value of one cookie of the request, or null. */
export function cookieOf(request, name) {
  for (const part of String(request.headers.get('Cookie') ?? '').split(';')) {
    const at = part.indexOf('=');
    if (at > 0 && part.slice(0, at).trim() === name) return part.slice(at + 1).trim();
  }
  return null;
}

export const setCookie = (name, value, maxAge) => `${name}=${value}; Max-Age=${maxAge}; Path=/; Secure; HttpOnly; SameSite=Lax`;
export const clearCookie = (name) => setCookie(name, '', 0);

/** The token of `Authorization: Bearer <token>`, or null (any other scheme, an empty or an oversized value). */
export function bearerOf(request) {
  const m = /^Bearer ([A-Za-z0-9._~-]{1,512})$/.exec(request.headers.get('Authorization') ?? '');
  return m ? m[1] : null;
}

/** Adds the CORS headers when the request came from the wizard page (the ONLY allowed origin). No credentials: the session is a Bearer header, never a cookie. */
export function withCors(response, allowedOrigin) {
  if (!allowedOrigin) return response;
  const h = new Headers(response.headers);
  h.set('Access-Control-Allow-Origin', allowedOrigin);
  h.append('Vary', 'Origin');
  return new Response(response.body, { status: response.status, headers: h });
}

export const preflight = (origin, methods = 'GET, POST, PUT') => withCors(empty(204, { 'Access-Control-Allow-Methods': methods, 'Access-Control-Allow-Headers': 'Authorization, Content-Type', 'Access-Control-Max-Age': '600' }), origin);

/** The JSON body of a request, at most `limit` bytes; `{ body }` | `{ status, error }`. Only `application/json` (a plain HTML form cannot send it: one more CSRF guard). */
export async function readJson(request, limit) {
  if (!/^application\/json(;|$)/i.test(request.headers.get('Content-Type') ?? '')) return { status: 415, error: 'content-type' };
  const text = await request.text();
  if (text.length > limit) return { status: 413, error: 'too-large' };
  try {
    const body = JSON.parse(text);
    return body && typeof body === 'object' && !Array.isArray(body) ? { body } : { status: 400, error: 'bad-json' };
  } catch { return { status: 400, error: 'bad-json' }; }
}
