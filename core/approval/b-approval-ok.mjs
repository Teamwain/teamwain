// Ported from <upstream> scripts/release/lib/b-approval-ok.mjs @ 8e2a2651357968b9afe7009bccd2138089b9f61a (UPSTREAM.md)
// scripts/release/lib/b-approval-ok.mjs — VETO-B2-1: schválení klepnutím (`ok=`) vázané na konkrétní běh tapu, 24 h, žádné `b-reject` (vyčleněno z b-approval.mjs kvůli limitu 350 řádků)
// Docs: docs/platform/release-train.md § 2.4d. Z b-approval.mjs neimportuje (bez cyklu); b-approval.mjs vše reexportuje se stejnými jmény.
//
// Tvar success statusu `release-train/b-approval` (zapisuje jen release-b-tap.yml z výchozí větve, klíč má jen environment captain-workflows):
//   description = `Schváleno klepnutím · ok=<HMAC(b-ok:<PR>:<sha>:<r>:<at>)> r=<id běhu tapu> at=<epoch s klepnutí>`
//   target_url  = `https://github.com/<repo>/actions/runs/<r>`
// Platí nejvýš 24 h od `at` (i pro hlavu odvozenou přes approvedChain), jen když po klepnutí na hlavě nevznikl v kontextu žádný jiný status
// a hlava nemá žádný status v `release-train/b-reject` (veto). Starý tvar bez `r=`/`at=` neplatí (fail closed → nová žádost).

import { createHmac } from 'node:crypto';

// Shodu s B_CONTEXT / B_CREATOR / B_KEY_NAME v b-approval.mjs hlídá __tests__/b-approval-ok.test.mjs.
const CONTEXT = 'release-train/b-approval';
const CREATOR = 'github-actions[bot]';
const KEY_NAME = 'RELEASE_APPROVAL_HMAC_KEY';
export const B_OK_TTL_MS = 24 * 3600 * 1000;
export const B_REJECT_CONTEXT = 'release-train/b-reject';
const FUTURE_MS = 5 * 60 * 1000;

const SHA_RE = /^[0-9a-f]{40}$/;
const RUN_RE = /^[1-9]\d{0,14}$/;
const AT_RE = /^\d{10}$/;
const REPO_RE = /^[\w.-]+\/[\w.-]+$/;
const OK_RE = /\bok=([0-9a-f]{32}) r=([1-9]\d{0,14}) at=(\d{10})$/;

export const hasKey = (key) => Boolean(key) && String(key).length >= 32;
export function hmac(key, text) {
  if (!hasKey(key)) throw new Error(`${KEY_NAME} chybí nebo je kratší než 32 znaků`);
  return createHmac('sha256', String(key)).update(text).digest('hex').slice(0, 32);
}
export function safeEqual(a, b) {
  if (typeof a !== 'string' || typeof b !== 'string' || a.length !== b.length) return false;
  let d = 0;
  for (let i = 0; i < a.length; i += 1) d |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return d === 0;
}

export const latestOf = (statuses) => (statuses ?? []).find((s) => s?.context === CONTEXT);
/** Odkaz success statusu: přesně běh tapu `r` v tomto repu. */
export const tapRunUrl = (repo, run) => `https://github.com/${repo}/actions/runs/${run}`;

/**
 * Otisk schválení (success): HMAC přes PR, sha, id běhu tapu `run` a čas klepnutí `at` (epoch s). Bez `run`/`at` nejde (starý tvar `b-ok:<n>:<sha>`
 * byl pro hlavu pořád stejný a šel po zamítnutí znovu zapsat).
 */
// POUCENI(#1006): otisk `ok=` musí být vázaný na konkrétní klepnutí (r + at), jinak workflow z PR po Zamítnout znovu zapíše starý success.
// Test: __tests__/b-approval-ok.test.mjs.
export const bOkMark = (key, { n, sha, run, at }) => {
  const mark = hmac(key, `b-ok:${n}:${sha}:${run}:${at}`);
  if (!RUN_RE.test(String(run ?? '')) || !AT_RE.test(String(at ?? ''))) throw new Error('otisk schválení potřebuje id běhu tapu (r) a čas klepnutí (at)');
  return mark;
};

/** Popis success statusu (GitHub: nejvýš 140 znaků). */
export const approvedDescription = ({ mark, run, at }) => `Schváleno klepnutím · ok=${mark} r=${run} at=${at}`;

const parseOk = (status) => {
  const d = OK_RE.exec(String(status?.description ?? ''));
  return d ? { mark: d[1], run: d[2], at: Number(d[3]) * 1000 } : null;
};
// Veto prvku řetězu: jakýkoli status v `b-reject` nebo `failure` (Zamítnout) v kontextu schválení — bez ohledu na pořadí, stav a autora.
export const vetoReason = (statuses) => {
  if ((statuses ?? []).some((s) => s?.context === B_REJECT_CONTEXT)) return `veto (${B_REJECT_CONTEXT})`;
  if ((statuses ?? []).some((s) => s?.context === CONTEXT && s?.state === 'failure')) return `zamítnuto (failure v ${CONTEXT})`;
  return '';
};
// Jednorázovost: po klepnutí `at` nesmí v kontextu vzniknout žádný jiný status (Zamítnout, nová žádost, jiný success). Kopie téhož popisu
// (znovu zapsaný stejný success) se nepočítá — rozhoduje, co je pod ní. Status bez čitelného času = vznikl po klepnutí (fail closed).
const touchedAfter = (statuses, latest, at) => (statuses ?? []).some((s) => {
  if (s?.context !== CONTEXT || s.description === latest.description) return false;
  const created = Date.parse(s?.created_at ?? '');
  return !Number.isFinite(created) || created >= at;
});

/**
 * Brána kapitána: nejnovější status kontextu je success od github-actions[bot] s platným `ok=` pro TOHLE PR, TUTO hlavu, běh `r` a čas `at`,
 * `target_url` = běh `r`, nejvýš 24 h od `at` (ne z budoucnosti), po klepnutí žádný jiný status kontextu a žádný status `release-train/b-reject`.
 * `statuses` = CELÝ výpis hlavy (všechny stránky, nejnovější první).
 * @returns { ok: true } | { ok: false, reason }
 */
// POUCENI(#1006): `b-reject` (veto) ruší schválení v jakémkoli stavu, od kohokoli a kdykoli — i klepnutí Schválit. Test: __tests__/b-approval-ok.test.mjs.
export function checkApproved(statuses, { key, n, sha, repo, now = Date.now() }) {
  const veto = vetoReason(statuses);
  if (veto) return { ok: false, reason: veto };
  const latest = latestOf(statuses);
  if (!latest) return { ok: false, reason: 'bez klepnutí' };
  if (latest.state !== 'success') return { ok: false, reason: `stav ${latest.state}` };
  if (latest.creator?.login !== CREATOR) return { ok: false, reason: 'status nezaložil kapitán' };
  const d = parseOk(latest);
  if (!d) return { ok: false, reason: 'neplatný otisk schválení (chybí ok= r= at=, starý tvar neplatí)' };
  if (!SHA_RE.test(String(sha ?? '')) || !safeEqual(d.mark, bOkMark(key, { n, sha, run: d.run, at: d.at / 1000 }))) return { ok: false, reason: 'neplatný otisk schválení' };
  if (!REPO_RE.test(String(repo ?? '')) || latest.target_url !== tapRunUrl(repo, d.run)) return { ok: false, reason: 'odkaz statusu nevede na běh klepnutí' };
  if (now - d.at > B_OK_TTL_MS) return { ok: false, reason: 'platnost schválení (24 h) vypršela' };
  if (d.at - now > FUTURE_MS) return { ok: false, reason: 'schválení je z budoucnosti' };
  if (touchedAfter(statuses, latest, d.at)) return { ok: false, reason: 'po klepnutí vznikl na hlavě jiný status (zamítnuto / nová žádost)' };
  return { ok: true };
}

/** Job verify (i b_request přes tapStillValid): je hlava `sha` schválená klepnutím? Statusy strict (všechny stránky); výjimka probublá — PR se přeskočí. */
export async function bApprovalOk(gh, { key, n, sha, now = Date.now() }) {
  if (!hasKey(key) || !SHA_RE.test(sha ?? '')) return false;
  const statuses = await gh.paginate(`/commits/${sha}/statuses`, { strict: true });
  return checkApproved(statuses, { key, n, sha, repo: gh.repo, now }).ok;
}

/**
 * Verify i b_request (tapStillValid): platí klepnutí pro řetěz `chain` (hlava + předci přes čisté merge masteru, `approvedChain`)? Nejdřív se přečtou
 * statusy VŠECH prvků; veto (`vetoReason`) na kterémkoli prvku včetně hlavy = neschváleno, teprve pak stačí jeden prvek s platným klepnutím.
 */
// POUCENI(#1013): veto na hlavě odvozené merge masteru nesmí přebít schválení předka — kontrola po prvcích zvlášť to dřív pustila.
// Test: __tests__/b-veto-chain.test.mjs.
export async function bApprovalChainOk(gh, { key, n, chain, now = Date.now() }) {
  if (!hasKey(key) || !chain?.length || !chain.every((sha) => SHA_RE.test(sha ?? ''))) return false;
  const lists = [];
  for (const sha of chain) {
    const statuses = await gh.paginate(`/commits/${sha}/statuses`, { strict: true });
    if (vetoReason(statuses)) return false;
    lists.push([sha, statuses]);
  }
  return lists.some(([sha, statuses]) => checkApproved(statuses, { key, n, sha, repo: gh.repo, now }).ok);
}

/** b_request: veto na kterémkoli prvku řetězu → důvod (PR žádost nedostane, schválit ho stejně nejde), jinak ''. Výjimka čtení probublá. */
export async function chainVetoReason(gh, chain) {
  for (const sha of chain ?? []) {
    const veto = vetoReason(await gh.paginate(`/commits/${sha}/statuses`, { strict: true }));
    if (veto) return veto;
  }
  return '';
}

/**
 * Nápověda pro plán (nemá klíč): success od kapitána v novém tvaru, čerstvý (`at` do 24 h, ne z budoucnosti), bez jiného statusu po klepnutí
 * a bez `b-reject`. Podvrh nanejvýš pustí PR do slotu, kde ho job verify (s klíčem) odloží a b_request mu pošle novou žádost.
 */
export function approvedHint(statuses, { now = Date.now() } = {}) {
  if (vetoReason(statuses)) return false;
  const latest = latestOf(statuses);
  if (latest?.state !== 'success' || latest.creator?.login !== CREATOR) return false;
  const d = parseOk(latest);
  return Boolean(d) && now - d.at <= B_OK_TTL_MS && d.at - now <= FUTURE_MS && !touchedAfter(statuses, latest, d.at);
}
