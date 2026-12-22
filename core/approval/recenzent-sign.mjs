// Ported from <upstream> scripts/release/lib/recenzent-sign.mjs @ 8e2a2651357968b9afe7009bccd2138089b9f61a (UPSTREAM.md)
// scripts/release/lib/recenzent-sign.mjs — VETO-B2-2 (#1007): podpis verdiktu Recenzenta B (Ed25519). ČISTÉ funkce, bez sítě a disku.
// Sdílí server (podepisuje, scripts/ops/lib/recenzent-signer.mjs) a kapitán (ověřuje `checkSigned` / `rejectSeen` od VETO-B2-4/5).
// 🔴 FAIL CLOSED: neplatný klíč, podpis, tvar popisu nebo čas = ne; ověření nikdy nevyhodí výjimku.
// Statusy čti z `GET /commits/<sha>/statuses` přes `paginate(…, { strict: true })` — `/status` (combined) vrací jen nejnovější na kontext.

import { createPrivateKey, createPublicKey, sign, verify } from 'node:crypto';

export const RECENZENT_CONTEXT = 'release-train/recenzent-b';
export const REJECT_CONTEXT = 'release-train/b-reject';
/** SPKI DER Ed25519 v base64 — přesně 60 znaků; jediný formát veřejného klíče v řetězu (riskB.recenzent.publicKey). */
export const PUBLIC_KEY_RE = /^MCowBQYDK2VwAyEA[A-Za-z0-9+/]{43}=$/;
export const TAGS = ['veto', 'stin'];

const SHA_RE = /^[0-9a-f]{40}$/;
const REPO_RE = /^[\w.-]+\/[\w.-]+$/;
const SIG_RE = /^[A-Za-z0-9_-]{86}$/;
const EPOCH_RE = '([1-9]\\d{0,10})';
const SIGNED_RE = new RegExp(`^Recenzent B (OK|stín) · t=${EPOCH_RE} nb=${EPOCH_RE} s=([A-Za-z0-9_-]{86})$`);
const isEpoch = (x) => Number.isSafeInteger(x) && x > 0;

/** Date | epoch v sekundách → epoch v sekundách (celé číslo), jinak NaN. */
export const epochOf = (now) => (now instanceof Date ? Math.floor(now.getTime() / 1000) : (Number.isSafeInteger(now) ? now : NaN));

/** Kanonická zpráva k podpisu; neplatné pole = výjimka (volá se jen uvnitř try). Tag je uvnitř zprávy: stínový podpis nikdy neprojde jako veto. */
export function verdictMessage({ tag, repo, n, sha, t, nb }) {
  if (!TAGS.includes(tag)) throw new Error('neznámý tag');
  if (typeof repo !== 'string' || !REPO_RE.test(repo)) throw new Error('neplatné repo');
  if (!Number.isSafeInteger(n) || n <= 0) throw new Error('neplatné číslo PR');
  if (typeof sha !== 'string' || !SHA_RE.test(sha)) throw new Error('neplatná SHA');
  if (!isEpoch(t) || !isEpoch(nb)) throw new Error('neplatný čas');
  return `recenzent-b:v1:${tag}:${repo}:${n}:${sha}:${t}:${nb}`;
}

/** Podpis verdiktu soukromým klíčem (PEM, PKCS#8 Ed25519) → base64url (86 znaků). */
export function signVerdict(privatePem, f) {
  const key = createPrivateKey(privatePem);
  if (key.asymmetricKeyType !== 'ed25519') throw new Error('klíč není Ed25519');
  return sign(null, Buffer.from(verdictMessage(f), 'utf8'), key).toString('base64url');
}

/** Ověření podpisu; klíč mimo PUBLIC_KEY_RE, vadný podpis nebo pole = false. Nikdy nevyhodí. */
export function verifyVerdict(publicKeyB64, f, sig) {
  try {
    if (typeof publicKeyB64 !== 'string' || !PUBLIC_KEY_RE.test(publicKeyB64)) return false;
    if (typeof sig !== 'string' || !SIG_RE.test(sig)) return false;
    const key = createPublicKey({ key: Buffer.from(publicKeyB64, 'base64'), format: 'der', type: 'spki' });
    if (key.asymmetricKeyType !== 'ed25519') return false;
    return verify(null, Buffer.from(verdictMessage(f), 'utf8'), key, Buffer.from(sig, 'base64url'));
  } catch { return false; }
}

/** Veřejný klíč (SPKI DER base64, 60 znaků) ze soukromého PEM. */
export function publicKeyOf(privatePem) {
  const pub = createPublicKey(createPrivateKey(privatePem)).export({ format: 'der', type: 'spki' }).toString('base64');
  if (!PUBLIC_KEY_RE.test(pub)) throw new Error('klíč není Ed25519');
  return pub;
}

/** Popis statusu (≤ 140 znaků, limit GitHubu): `Recenzent B OK · t=… nb=… s=…`, stín `Recenzent B stín · …`. */
export function signedDescription({ tag, t, nb, sig }) {
  if (!TAGS.includes(tag) || !isEpoch(t) || !isEpoch(nb) || typeof sig !== 'string' || !SIG_RE.test(sig)) throw new Error('neplatná pole popisu');
  return `Recenzent B ${tag === 'veto' ? 'OK' : 'stín'} · t=${t} nb=${nb} s=${sig}`;
}

/** Striktní rozbor popisu → { tag, t, nb, sig } | null. */
export function parseSigned(description) {
  const m = typeof description === 'string' ? SIGNED_RE.exec(description) : null;
  if (!m) return null;
  const t = Number(m[2]);
  const nb = Number(m[3]);
  if (!isEpoch(t) || !isEpoch(nb)) return null;
  return { tag: m[1] === 'OK' ? 'veto' : 'stin', t, nb, sig: m[4] };
}

/**
 * Platí podepsaný verdikt pro repo / PR / SHA? Čte CELÝ výpis statusů (všechny stránky, všechny záznamy, ne jen nejnovější).
 * OK jen když: v RECENZENT_CONTEXT není žádný `failure` / `error` (od kohokoli, před i po), a existuje `success` s tagem `veto`
 * a platným podpisem; `t ≤ now + 300`, `now − t ≤ maxAgeDays`, `vetoMin·60 ≤ nb − t ≤ 86 400`.
 * Tvůrce statusu se NEKONTROLUJE: server i cloud session píšou PATem vlastníka (`trust.actors`), login nic nedokazuje — pravost nese jen podpis
 * klíčem, který je jen na serveru. Kdy smí kapitán sloučit (`now ≥ nb`), rozhoduje volající; `due` je jen pomůcka.
 * @returns {{ ok: boolean, t?: number, nb?: number, due?: boolean, reason: string }}
 */
export function checkSigned(statuses, { repo, n, sha, publicKey, now, maxAgeDays, vetoMin } = {}) {
  const no = (reason) => ({ ok: false, reason });
  if (typeof publicKey !== 'string' || !PUBLIC_KEY_RE.test(publicKey)) return no('veřejný klíč chybí nebo je neplatný');
  if (!Array.isArray(statuses)) return no('výpis statusů není pole');
  const nowS = epochOf(now);
  if (!isEpoch(nowS) || !(Number(maxAgeDays) > 0) || !(Number(vetoMin) > 0)) return no('neplatné parametry ověření');
  const ctx = statuses.filter((s) => s?.context === RECENZENT_CONTEXT);
  if (ctx.some((s) => s?.state !== 'success' && s?.state !== 'pending')) return no('v kontextu je failure / error');
  for (const s of ctx) {
    if (s.state !== 'success') continue;
    const p = parseSigned(s.description);
    if (!p || p.tag !== 'veto') continue;
    if (!verifyVerdict(publicKey, { tag: 'veto', repo, n, sha, t: p.t, nb: p.nb }, p.sig)) continue;
    if (p.t > nowS + 300) continue;
    if (nowS - p.t > Number(maxAgeDays) * 86_400) continue;
    const gap = p.nb - p.t;
    if (gap < Number(vetoMin) * 60 || gap > 86_400) continue;
    return { ok: true, t: p.t, nb: p.nb, due: nowS >= p.nb, reason: 'ok' };
  }
  return no('žádný platný podpis veta');
}

/** Veto vlastníka: jakýkoli status v REJECT_CONTEXT (libovolný stav, tvůrce, čas). Výpis, který není pole = ano (fail closed). */
export const rejectSeen = (statuses) => !Array.isArray(statuses) || statuses.some((s) => s?.context === REJECT_CONTEXT);
