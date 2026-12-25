// Pure logic of the sign-in (T14g6, issue #384): checks the two public values of the backend, the e-mail and the link the e-mail leads back to. No browser, no network, no framework.
// The app holds ONLY the project URL and the PUBLIC key. A secret key (sb_secret_…, service_role, an sbp_… token) is refused here, so a copy-paste mistake never reaches the app.

export type ConfigProblem = 'missing' | 'bad-url' | 'secret-key' | 'bad-key';
export type ConfigResult = { ok: true; url: string; key: string } | { ok: false; reason: ConfigProblem };

export const AUTH_LIMITS = Object.freeze({ emailMax: 254, keyMax: 400 });

// https://<project>.supabase.co (any https host with a dot) or the local `supabase start` address; no user info, no path.
const URL_RE = /^(https:\/\/[a-z0-9-]+(?:\.[a-z0-9-]+)+(?::\d{1,5})?|http:\/\/(?:localhost|127\.0\.0\.1)(?::\d{1,5})?)\/?$/;
const PUBLISHABLE_RE = /^sb_publishable_[A-Za-z0-9_-]+$/;
const JWT_RE = /^[A-Za-z0-9_-]+\.([A-Za-z0-9_-]+)\.[A-Za-z0-9_-]+$/;

/** Role claim of a Supabase JWT key (`anon` / `service_role`), or '' when the text is not a readable JWT. */
function jwtRole(key: string): string {
  const m = key.match(JWT_RE);
  if (!m) return '';
  try {
    const b64 = m[1].replace(/-/g, '+').replace(/_/g, '/');
    const claims = JSON.parse(atob(b64 + '='.repeat((4 - (b64.length % 4)) % 4))) as { role?: unknown };
    return typeof claims.role === 'string' ? claims.role : '';
  } catch { return ''; }
}

/** Reads the two values the build gives the app (Vite env). Anything wrong -> `{ ok: false, reason }`; the UI then shows a human guide instead of failing. */
export function readSupabaseConfig(env: { url?: unknown; key?: unknown }): ConfigResult {
  const url = typeof env.url === 'string' ? env.url.trim() : '';
  const key = typeof env.key === 'string' ? env.key.trim() : '';
  if (url === '' || key === '') return { ok: false, reason: 'missing' };
  const m = url.match(URL_RE);
  if (!m) return { ok: false, reason: 'bad-url' };
  if (key.length > AUTH_LIMITS.keyMax) return { ok: false, reason: 'bad-key' };
  if (/^sb_secret_/.test(key) || /^sbp_/.test(key) || jwtRole(key) === 'service_role') return { ok: false, reason: 'secret-key' };
  if (!PUBLISHABLE_RE.test(key) && jwtRole(key) !== 'anon') return { ok: false, reason: 'bad-key' };
  return { ok: true, url: m[1], key };
}

/** Trimmed lower-case e-mail, or '' when it cannot be an address (one @, a dot in the domain, no spaces, not too long). */
export function cleanEmail(raw: unknown): string {
  if (typeof raw !== 'string') return '';
  const email = raw.trim().toLowerCase();
  if (email.length > AUTH_LIMITS.emailMax) return '';
  return /^[^\s@]+@[^\s@.]+(?:\.[^\s@.]+)+$/.test(email) ? email : '';
}

/** Address the link in the e-mail leads back to: the app's own address without query and fragment ('' for anything but http / https). */
export function emailRedirect(href: unknown): string {
  if (typeof href !== 'string') return '';
  const m = href.match(/^(https?:\/\/[^/?#\s]+)([^?#\s]*)/);
  return m ? `${m[1]}${m[2]}` : '';
}

export type AuthMessage = 'rateLimited' | 'invalidEmail' | 'network' | 'generic';

/** Which human sentence fits an error of the sign-in call (the raw text of the server is never shown to the person). */
export function authMessage(error: unknown): AuthMessage {
  const e = (error ?? {}) as { message?: unknown; status?: unknown };
  const text = typeof e.message === 'string' ? e.message : '';
  if (e.status === 429 || /rate limit|too many|security purposes/i.test(text)) return 'rateLimited';
  if (/invalid.*e-?mail|e-?mail.*invalid|valid e-?mail/i.test(text)) return 'invalidEmail';
  if (/failed to fetch|network|load failed/i.test(text)) return 'network';
  return 'generic';
}
