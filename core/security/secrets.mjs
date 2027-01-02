// Ported from <upstream> scripts/security/lib/secrets.mjs @ 8e2a2651357968b9afe7009bccd2138089b9f61a (UPSTREAM.md)
// core/security/secrets.mjs — secret patterns and text scan (SEC-GATE-1). No dependency. Generic: nothing project-specific.
//
// 🔴 HODNOTA KLÍČE SE NIKDY NEVYPISUJE ani neukládá do nálezu. Nález nese jen typ, soubor, řádek a prvních 4 znaky shody
// (stačí k nalezení řádku, nestačí k použití klíče); `fp` = prvních 12 hex znaků SHA-256 hodnoty (otisk, z něhož se klíč obnovit nedá)
// slouží k tomu, aby výjimka v secretAllowlist platila pro KONKRÉTNÍ hodnotu, ne pro celý soubor. Čtení souborů je v secret-scan.mjs.
//
// ⚠️ Omezení: klíč rozdělený do více řetězců (`'sk-ant-' + 'abc…'`), zakódovaný (base64) nebo vložený do binárního kontejneru sken nenajde.

import { createHash } from 'node:crypto';

/** @typedef {{type:string, re:RegExp, needsDigit?:boolean, accept?:(match:string)=>boolean, skipPlaceholder?:boolean}} SecretPattern */

/**
 * T14g3: payload of a JWT (`header.payload.signature`) as an object, or null when it is not one. Never throws, never returns the signature.
 * Only the claims are read: the point is to tell a public `anon` key (not a finding) from a `service_role` key (a finding).
 */
export function jwtClaims(token) {
  const parts = token.split('.');
  if (parts.length !== 3) return null;
  try {
    const claims = JSON.parse(Buffer.from(parts[1], 'base64url').toString('utf8'));
    return claims && typeof claims === 'object' ? claims : null;
  } catch { return null; }
}
/** A Supabase JWT whose role is `service_role` (skips all row level security). `anon` / `authenticated` JWTs are public by design. */
export const isServiceRoleJwt = (token) => jwtClaims(token)?.role === 'service_role';


/** Pořadí je důležité: dřívější vzor shodu „vlastní“ (sk-ant- se nehlásí ještě jako OpenAI sk-). */
export const PATTERNS = [
  { type: 'anthropic', re: /\bsk-ant-[A-Za-z0-9_-]{20,}/g },
  { type: 'openai', re: /\bsk-(?:proj-|svcacct-)?[A-Za-z0-9_-]{32,}/g, needsDigit: true },
  { type: 'google-api', re: /\bAIza[0-9A-Za-z_-]{35}\b/g },
  { type: 'google-access', re: /\bya29\.[\w.-]{60,}/g, skipPlaceholder: true }, // T45j: a short-lived access to Google Cloud; long enough to be no example
  { type: 'private-key', re: /-----BEGIN (?:RSA |EC |DSA |OPENSSH |ENCRYPTED |PGP )?PRIVATE KEY(?: BLOCK)?-----/g },
  // servisní účet: `"private_key": "…"` s neprázdnou hodnotou (zástupné „...“ / prázdný řetězec se nehlásí)
  { type: 'service-account', re: /"private_key"\s*:\s*"(?!\s*"|\.\.\.|<|\$\{|YOUR)[^"]{40,}/g },
  { type: 'github', re: /\b(?:gh[pousr]_[A-Za-z0-9]{36,}|github_pat_[A-Za-z0-9_]{50,})/g },
  { type: 'resend', re: /\bre_(?:[A-Za-z0-9]{6,}_[A-Za-z0-9]{16,}|[A-Za-z0-9]{32,})\b/g, needsDigit: true },
  { type: 'chat-bot-token', re: /\b\d{8,10}:AA[\w-]{30,}/g },
  { type: 'slack', re: /\bxox[bap]-[A-Za-z0-9-]{10,}/g },
  { type: 'aws', re: /\bAKIA[0-9A-Z]{16}\b/g },
  { type: 'meta', re: /\bEAA[A-Za-z0-9]{50,}/g, needsDigit: true },
  // T18b: Stripe secret and restricted keys and the webhook signing secret. `pk_…` (publishable) and a Payment Link URL are public by design and are NOT matched.
  { type: 'stripe', re: /\b(?:[sr]k_(?:live|test)|whsec)_[A-Za-z0-9]{16,}/g },
  { type: 'cloudflare', re: /\bcf(?:ut|at|k)_[A-Za-z0-9]{36,}/g, needsDigit: true },
  { type: 'cloudflare', re: /\bCLOUDFLARE_(?:API_)?(?:KEY|TOKEN)\s*[=:]\s*["']?[A-Za-z0-9_-]{37,40}\b/g, needsDigit: true },
  // T14g3: Supabase. `sb_publishable_…` and a JWT with role `anon` are public by design and are NOT matched / accepted.
  { type: 'supabase-secret', re: /\bsb_secret_[A-Za-z0-9_-]{20,}/g },
  { type: 'supabase-token', re: /\bsbp_[0-9a-f]{40,}\b/g },
  // the legacy secret key is a JWT: only one whose decoded payload says `service_role` is a finding (the text "service_role" alone is not)
  { type: 'supabase-service-role', re: /\beyJ[A-Za-z0-9_-]{8,}\.eyJ[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{8,}/g, accept: isServiceRoleJwt, skipPlaceholder: true },
];

/** Zástupná hodnota (xxxxxxxx, ........, 00000000): z toho nikdy nebyl skutečný klíč. */
export function looksLikePlaceholder(value) {
  const body = value.replace(/^(?:sk-ant-|sk-proj-|sk-svcacct-|sk-|AIza|ghp_|gho_|ghu_|ghs_|ghr_|github_pat_|re_|xox[bap]-|AKIA|EAA|[sr]k_(?:live|test)_|whsec_|cf(?:ut|at|k)_|sb_secret_|sbp_|CLOUDFLARE_(?:API_)?(?:KEY|TOKEN)\s*[=:]\s*["']?)/, '');
  if (/(.)\1{7,}/.test(body)) return true; // osm stejných znaků za sebou
  if (/\.{3}|x{6,}|<|>|\$\{/i.test(body)) return true;
  return false;
}

/**
 * Najde klíče v textu.
 * @returns {Array<{type:string, line:number, prefix:string, fp:string}>} `prefix` = prvních 4 znaků shody, `fp` = otisk hodnoty, nic víc
 */
export function scanText(text) {
  const out = [];
  const taken = []; // [start,end) už nahlášené shody, aby jeden klíč nebyl nahlášen dvakrát
  for (const { type, re, needsDigit, accept, skipPlaceholder } of PATTERNS) {
    re.lastIndex = 0;
    let m;
    while ((m = re.exec(text))) {
      const start = m.index;
      const end = start + m[0].length;
      if (taken.some(([s, e]) => start < e && end > s)) continue;
      if (needsDigit && !/\d/.test(m[0])) continue;
      if (accept && !accept(m[0])) continue;
      if (type !== 'private-key' && type !== 'service-account' && !skipPlaceholder && looksLikePlaceholder(m[0])) continue;
      taken.push([start, end]);
      out.push({ type, line: text.slice(0, start).split('\n').length, prefix: m[0].slice(0, 4), fp: createHash('sha256').update(m[0]).digest('hex').slice(0, 12) });
    }
  }
  return out.sort((a, b) => a.line - b.line);
}

/** Soubor větší než tohle se nepřečte celý → hlásí se jako nález `unscanned` (ne tiché přeskočení). */
export const MAX_FILE_BYTES = 5 * 1024 * 1024;
/**
 * Cesty mimo sken: JEN fixtury sebetestu (falešné klíče si skládají za běhu, cesta je vynechaná pro jistotu).
 * `node_modules`, `dist/` a buildy se NEvylučují jménem: `git ls-files` ignorované soubory vynechá sám, takže sledovaný `dist/x.js` s klíčem se najde.
 */
// Port fix (review PR #77): upstream excluded a path of ITS OWN repo; a fixed teamwain path must not be skipped in every scanned project.
// The self-test passes its own fixtures path explicitly (`TEAMWAIN_FIXTURES`).
export const EXCLUDED = [];
export const TEAMWAIN_FIXTURES = [/^core\/security\/__tests__\/fixtures\//];

export const isExcludedPath = (file, excluded = EXCLUDED) => excluded.some((re) => re.test(file));

/** Obsah souboru jako text: UTF-8; soubor s NUL (binární) se čte bajt po bajtu (latin1), aby se v něm vzory dál hledaly. */
export function decodeContent(buf) {
  return buf.subarray(0, 8000).includes(0) ? buf.toString('latin1') : buf.toString('utf8');
}

/** Výjimka z `secretAllowlist` platí pro (soubor, typ, otisk hodnoty). Zápis bez důvodu nebo bez otisku neplatí. */
export function isAllowed(finding, file, allowlist) {
  return allowlist.some((a) => a && a.file === file && a.type === finding.type && a.fingerprint === finding.fp
    && typeof a.reason === 'string' && a.reason.trim().length >= 10);
}
