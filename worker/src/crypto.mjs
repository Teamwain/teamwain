// worker/src/crypto.mjs — Web Crypto helpers of the wizard backend (T28d, #468). Runs the same in a Cloudflare Worker and in Node 22 (tests).
// SESSION_KEY (a Worker secret, 32 random bytes in base64) is never used directly: HKDF derives one HMAC key (the state cookie, the Bearer session token) and one AES-GCM key (the GitHub token at rest in KV).
// Nothing here logs or returns a key; errors carry a fixed code only.
const enc = new TextEncoder();
const dec = new TextDecoder();

export const b64urlEncode = (bytes) => {
  let s = '';
  for (const b of bytes) s += String.fromCharCode(b);
  return btoa(s).replaceAll('+', '-').replaceAll('/', '_').replace(/=+$/, '');
};
export const b64urlDecode = (text) => {
  const s = String(text).replaceAll('-', '+').replaceAll('_', '/');
  const bin = atob(s + '='.repeat((4 - (s.length % 4)) % 4));
  return Uint8Array.from(bin, (c) => c.charCodeAt(0));
};
export const b64Decode = (text) => Uint8Array.from(atob(String(text)), (c) => c.charCodeAt(0));

/** Random bytes as base64url (ids, the OAuth state). */
export const randomToken = (bytes = 32) => b64urlEncode(crypto.getRandomValues(new Uint8Array(bytes)));

/** SHA-256 of a string as base64url: a one-time code is stored under its hash, so a KV listing never shows a usable code. */
export const sha256 = async (text) => b64urlEncode(new Uint8Array(await crypto.subtle.digest('SHA-256', enc.encode(String(text)))));

/** Constant-time comparison of two strings (no early exit on the first difference). */
export function safeEqual(a, b) {
  const x = enc.encode(String(a));
  const y = enc.encode(String(b));
  let diff = x.length ^ y.length;
  for (let i = 0; i < Math.max(x.length, y.length); i++) diff |= (x[i] ?? 0) ^ (y[i] ?? 0);
  return diff === 0;
}

/** The two keys derived from SESSION_KEY. Throws `session-key` when the secret is not 32+ bytes of base64. */
export async function deriveKeys(sessionKey) {
  let raw;
  try { raw = b64Decode(sessionKey); } catch { throw new Error('session-key'); }
  if (raw.length < 32) throw new Error('session-key');
  const base = await crypto.subtle.importKey('raw', raw, 'HKDF', false, ['deriveKey']);
  const params = (info) => ({ name: 'HKDF', hash: 'SHA-256', salt: new Uint8Array(32), info: enc.encode(info) });
  const mac = await crypto.subtle.deriveKey(params('teamwain-wizard/cookie'), base, { name: 'HMAC', hash: 'SHA-256', length: 256 }, false, ['sign', 'verify']);
  const aead = await crypto.subtle.deriveKey(params('teamwain-wizard/kv'), base, { name: 'AES-GCM', length: 256 }, false, ['encrypt', 'decrypt']);
  return { mac, aead };
}

/** `payload.signature` (base64url HMAC-SHA256 over the payload). */
export async function sign(keys, payload) {
  const sig = new Uint8Array(await crypto.subtle.sign('HMAC', keys.mac, enc.encode(payload)));
  return `${payload}.${b64urlEncode(sig)}`;
}

/** The payload of a value made by `sign`, or null when the signature does not match. */
export async function unsign(keys, value) {
  const text = String(value ?? '');
  const at = text.lastIndexOf('.');
  if (at <= 0) return null;
  const payload = text.slice(0, at);
  let sig;
  try { sig = b64urlDecode(text.slice(at + 1)); } catch { return null; }
  const ok = await crypto.subtle.verify('HMAC', keys.mac, sig, enc.encode(payload));
  return ok ? payload : null;
}

/** AES-GCM over a JSON value; `aad` binds the ciphertext to its KV key (a record copied under another id does not open). */
export async function encryptJson(keys, value, aad) {
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const ct = new Uint8Array(await crypto.subtle.encrypt({ name: 'AES-GCM', iv, additionalData: enc.encode(aad) }, keys.aead, enc.encode(JSON.stringify(value))));
  return `${b64urlEncode(iv)}.${b64urlEncode(ct)}`;
}

/** The value of `encryptJson`, or null (wrong key, other aad, damaged record). */
export async function decryptJson(keys, text, aad) {
  try {
    const [iv, ct] = String(text).split('.');
    const pt = await crypto.subtle.decrypt({ name: 'AES-GCM', iv: b64urlDecode(iv), additionalData: enc.encode(aad) }, keys.aead, b64urlDecode(ct));
    return JSON.parse(dec.decode(pt));
  } catch { return null; }
}

/**
 * JWT of the GitHub App (RS256), valid 9 minutes, backdated 60 s for clock drift (GitHub's own advice). `pem` = the private key in PKCS#8
 * (PEM header `BEGIN PRIVATE KEY`); GitHub hands out PKCS#1, worker/README.md says how to convert it. Throws `app-key` otherwise (the key is never echoed).
 */
export async function appJwt(appId, pem, nowSec) {
  const body = String(pem ?? '').replace(/-{5}(BEGIN|END) PRIVATE KEY-{5}/g, '').replace(/\s+/g, '');
  if (!/BEGIN PRIVATE KEY/.test(String(pem)) || !body) throw new Error('app-key');
  let key;
  try { key = await crypto.subtle.importKey('pkcs8', b64Decode(body), { name: 'RSASSA-PKCS1-v1_5', hash: 'SHA-256' }, false, ['sign']); } catch { throw new Error('app-key'); }
  const part = (o) => b64urlEncode(enc.encode(JSON.stringify(o)));
  const unsigned = `${part({ alg: 'RS256', typ: 'JWT' })}.${part({ iat: nowSec - 60, exp: nowSec + 540, iss: String(appId) })}`;
  const sig = new Uint8Array(await crypto.subtle.sign('RSASSA-PKCS1-v1_5', key, enc.encode(unsigned)));
  return `${unsigned}.${b64urlEncode(sig)}`;
}
