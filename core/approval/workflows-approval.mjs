// Ported from <upstream> scripts/release/lib/workflows-approval.mjs @ f10df66ff0732660f2eca10cd23e7910af356701 (UPSTREAM.md)
// scripts/release/lib/workflows-approval.mjs — schválení PR se změnou workflow (CAPTAIN-WF-1 Z, docs/platform/release-train.md § 2.4b).
// Nahrazuje povinného schvalovatele environmentu, který GitHub Pro v soukromém repu neumí. Jádro drží HMAC část; doručení žádosti a příjem
// klepnutí je věc kanálu (adapter `approve`: `deliver`, `parseResponse`), viz docs/rozhodnuti/T2c2a-schvalovani.md.
//
// Tok:
//   1. await_wf (brána zelená, PR mění workflow): `requestApproval` vygeneruje jednorázový nonce, zapíše na hlavu PR commit status
//      `release-train/workflows-approval` = pending s otiskem HMAC a žádost doručí kanálem (token tlačítka = nonce). Nonce se nikam nevypisuje.
//   2. Schvalovatel klepne → kanál ověří odesílatele, že nejnovější status kontextu na AKTUÁLNÍ hlavě PR je pending od github-actions[bot],
//      mladší než 24 h a nese otisk tohoto nonce, a spustí ship-workflows (workflow_dispatch z výchozí větve) se vstupy pr, sha, nonce.
//   3. ship-workflows › verify: `verifyApproval` totéž ověří ZNOVU (běh jde spustit i ručně) + razítko brány pro sha; nonce čte skript ze souboru
//      události dispatche, ne z `env:` kroku (SHIP-B-2); po sloučení `closeApproval` status uzavře (success / failure) → tlačítko je použité.
//
// Proč commit status: je vázaný na přesné sha, autora (`creator`) zapisuje GitHub a statusy commitu nejdou smazat. Čas vydání `t` (epoch sekundy)
// je v popisu i v otisku (SHIP-B-2): `created_at` jde posunout znovu zapsaným popisem, `t` bez klíče ne. Platnost 24 h se počítá z `t`.
// Jednorázovost (SHIP-B-2): žádost je vyřízená, když má hlava v kontextu jakýkoli terminální status vzniklý od `t`. Výpis statusů se čte po všech stránkách.
// Otisk = HMAC-SHA256(RELEASE_APPROVAL_HMAC_KEY, "<PR>:<sha>:<nonce>:<t>"); klíč je secret prostředí, ke kterému PR workflow nesmí.
//
// Čisté funkce + funkce nad vloženým klientem GitHubu (testy: __tests__/workflows-approval.test.mjs).

import { createHmac, randomBytes } from 'node:crypto';
import { GATE_CONTEXT } from '#core/gate/gate-status.mjs';
import { safeDeliver } from './deliver.mjs';

export const APPROVAL_CONTEXT = 'release-train/workflows-approval';
export const APPROVAL_TTL_MS = 24 * 3600 * 1000;
export const APPROVAL_CREATOR = 'github-actions[bot]';
export const AWAITING_APPROVAL_REASON = 'čeká na schválení (workflow, platí 24 h)';

/** Porovnání otisků bez úniku přes čas (délky jsou pevné, 32 hex). */
function safeEqual(a, b) {
  if (typeof a !== 'string' || typeof b !== 'string' || a.length !== b.length) return false;
  let d = 0;
  for (let i = 0; i < a.length; i += 1) d |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return d === 0;
}

const NONCE_RE = /^[A-Za-z0-9_-]{22}$/;
const SHA_RE = /^[0-9a-f]{40}$/;
const PENDING_RE = /\bt=(\d{10}) n=([0-9a-f]{32})\b/;
const TERMINAL = new Set(['success', 'failure', 'error']);

/** 16 náhodných bajtů jako base64url (22 znaků). */
export const newNonce = (rand = randomBytes) => rand(16).toString('base64url');

export const APPROVAL_KEY_NAME = 'RELEASE_APPROVAL_HMAC_KEY';

/** Otisk do statusu: prvních 32 hex HMAC-SHA256 (128 bitů) přes PR, sha, nonce a čas vydání `t`. Bez klíče nejde spočítat ani zvrátit. */
export function nonceMark(key, { n, sha, nonce, t }) {
  if (!key || String(key).length < 32) throw new Error(`${APPROVAL_KEY_NAME} chybí nebo je kratší než 32 znaků`);
  return createHmac('sha256', String(key)).update(`${n}:${sha}:${nonce}:${t}`).digest('hex').slice(0, 32);
}

/** Popis pending statusu (GitHub: nejvýš 140 znaků). Čas vydání `t` je v popisu i v otisku, `created_at` statusu se k platnosti nepoužívá. */
export const pendingDescription = ({ t, mark }) => `Čeká na schválení (platí 24 h) · t=${t} n=${mark}`;

/**
 * Má kontext terminální status vzniklý od času vydání `issuedAt` (ms)? `statuses` musí být CELÝ výpis (všechny stránky). Status bez
 * čitelného času se bere jako vyřízený (fail-closed). Zrcadlo `settledSince` v releaseApproval.ts.
 */
export const settledSince = (statuses, issuedAt) => (statuses ?? []).some((s) => {
  if (s?.context !== APPROVAL_CONTEXT || !TERMINAL.has(s?.state)) return false;
  const created = Date.parse(s?.created_at ?? '');
  return !Number.isFinite(created) || created >= issuedAt;
});

/**
 * Rozhodnutí nad výpisem statusů kontextu (sdílí ho kapitán i kanál, který přijímá klepnutí).
 * `statuses` = VŠECHNY stránky GET /commits/{sha}/statuses (nejnovější první).
 * @returns { ok: true, issuedAt } | { ok: false, reason }
 */
export function checkApprovalStatus(statuses, { key, n, sha, nonce }, { now = Date.now() } = {}) {
  const latest = (statuses ?? []).find((s) => s?.context === APPROVAL_CONTEXT);
  if (!latest) return { ok: false, reason: 'pro tuhle hlavičku PR žádné schválení nečeká (hlavička se změnila?)' };
  if (latest.state !== 'pending') return { ok: false, reason: `schválení už je uzavřené (${latest.state})` };
  if (latest.creator?.login !== APPROVAL_CREATOR) return { ok: false, reason: `status nezaložil kapitán (${latest.creator?.login ?? '?'})` };
  const d = PENDING_RE.exec(String(latest.description ?? ''));
  if (!d || !NONCE_RE.test(String(nonce ?? '')) || !safeEqual(d[2], nonceMark(key, { n, sha, nonce, t: d[1] }))) return { ok: false, reason: 'tlačítko neodpovídá poslednímu požadavku na schválení (starší zpráva?)' };
  const issued = Number(d[1]) * 1000;
  if (now - issued > APPROVAL_TTL_MS) return { ok: false, reason: 'platnost schválení (24 h) vypršela' };
  if (issued - now > 5 * 60 * 1000) return { ok: false, reason: 'požadavek je z budoucnosti (hodiny?)' };
  if (settledSince(statuses, issued)) return { ok: false, reason: 'schválení už je uzavřené (požadavek byl vyřízen dřív)' };
  return { ok: true, issuedAt: issued };
}

/**
 * Razítko brány z BĚHU Y (lib/gate-status.mjs): nejnovější commit status `brana/check-full` na PŘESNÉM sha musí být `success`
 * a zapsat ho musí běh workflowu (github-actions[bot] — kapitán ho zapisuje v `finish` / `await_wf` mimo job s kódem z PR).
 * Razítko z ruční cesty (merge-pr.sh, účet člověka) tady neplatí: na cestě „workflow“ bránu pouští vždy kapitán.
 * @returns { ok: true } | { ok: false, reason }
 */
export async function gateStampOk(gh, sha) {
  const st = (await gh.call('GET', `/commits/${sha}/statuses?per_page=100`)).find((s) => s?.context === GATE_CONTEXT);
  if (!st) return { ok: false, reason: `žádný status ${GATE_CONTEXT}` };
  if (st.state !== 'success') return { ok: false, reason: `${GATE_CONTEXT} = ${st.state}` };
  if (st.creator?.login !== APPROVAL_CREATOR) return { ok: false, reason: `${GATE_CONTEXT} nezapsal kapitán (${st.creator?.login ?? '?'})` };
  return { ok: true };
}

/**
 * Krok 1 (await_wf): ověří hlavičku a razítko brány, zapíše pending status a pošle tlačítko.
 * `stampOk(gh, sha)` → { ok, reason? } (razítko brány, `gateStampOk` níž); `deliver(request)` (approve.deliver) → { sent, error? }.
 * @returns { n, status: 'awaiting'|'blocked'|'skipped', reason }
 */
export async function requestApproval(gh, n, sha, { key, stampOk, deliver, repo = gh.repo, rand = randomBytes, runUrl = '', now = Date.now() }) {
  if (!SHA_RE.test(sha ?? '')) return { n, status: 'skipped', reason: 'chybí sha z brány' };
  if (!key || String(key).length < 32) return { n, status: 'deferred', reason: `odloženo (workflow; v environmentu captain-workflows chybí secret ${APPROVAL_KEY_NAME})`, how: 'workflows-setup' };
  const pull = await gh.call('GET', `/pulls/${n}`);
  if (pull.state !== 'open') return { n, status: 'skipped', reason: 'PR už není otevřené' };
  if (pull.head.sha !== sha) return { n, status: 'blocked', reason: `hlavička PR se změnila po bráně (${sha.slice(0, 8)} → ${pull.head.sha.slice(0, 8)})` };
  const stamp = await stampOk(gh, sha);
  if (!stamp.ok) return { n, status: 'blocked', reason: `razítko brány pro ${sha.slice(0, 8)} chybí (${stamp.reason})` };
  const nonce = newNonce(rand);
  const t = Math.floor(now / 1000);
  await gh.call('POST', `/statuses/${sha}`, { state: 'pending', context: APPROVAL_CONTEXT, description: pendingDescription({ t, mark: nonceMark(key, { n, sha, nonce, t }) }), ...(runUrl ? { target_url: runUrl } : {}) });
  const sent = await safeDeliver(deliver, { kind: 'workflows', repo, runUrl, items: [{ n, sha }], tokens: { approve: nonce }, more: 0 });
  if (!sent.sent) {
    // Bez doručené žádosti nemá schvalovatel čím schválit → status rovnou uzavřít, ať nevisí „čeká“.
    await gh.call('POST', `/statuses/${sha}`, { state: 'error', context: APPROVAL_CONTEXT, description: 'Žádost se nepodařilo doručit — schválení se nevyžádalo' });
    return { n, status: 'skipped', reason: `žádost o schválení nešlo doručit (${sent?.error ?? '?'}) — kapitán to zkusí v dalším okně` };
  }
  return { n, status: 'awaiting', reason: AWAITING_APPROVAL_REASON };
}

/**
 * Krok 3 (release-ship-workflows.yml › verify): totéž co kanál při klepnutí + razítko brány. Běh jde spustit i ručně (Actions → Run
 * workflow), proto se nic z kroku 2 nepovažuje za ověřené.
 * @returns { ok: true } | { ok: false, reason, quiet? }
 */
export async function verifyApproval(gh, { n, sha, nonce }, { key, stampOk, now = Date.now() }) {
  if (!Number.isInteger(n) || n <= 0) return { ok: false, reason: 'chybí číslo PR' };
  if (!SHA_RE.test(sha ?? '')) return { ok: false, reason: 'chybí sha' };
  if (!NONCE_RE.test(nonce ?? '')) return { ok: false, reason: 'chybí nebo špatný nonce' };
  if (!key || String(key).length < 32) return { ok: false, reason: `v environmentu captain-workflows chybí secret ${APPROVAL_KEY_NAME}` };
  const pull = await gh.call('GET', `/pulls/${n}`);
  if (pull.state !== 'open') return { ok: false, quiet: true, reason: 'PR už není otevřené' };
  if (pull.head.sha !== sha) return { ok: false, reason: `hlavička PR se od brány změnila (${sha.slice(0, 8)} → ${pull.head.sha.slice(0, 8)})` };
  // Plná poslední stránka = výpis může být oříznutý → fail closed (terminální status by mohl zůstat mimo výpis).
  let statuses;
  try { statuses = await gh.paginate(`/commits/${sha}/statuses`, { strict: true }); } catch (err) { return { ok: false, reason: `statusy nejdou načíst celé (${String(err.message).slice(0, 60)})` }; }
  const st = checkApprovalStatus(statuses, { key, n, sha, nonce }, { now });
  if (!st.ok) return { ok: false, quiet: /uzavřené/.test(st.reason), reason: st.reason };
  const stamp = await stampOk(gh, sha);
  if (!stamp.ok) return { ok: false, reason: `razítko brány pro ${sha.slice(0, 8)} chybí (${stamp.reason})` };
  return { ok: true };
}

const CLOSE = {
  merged: ['success', (r) => `Schváleno a sloučeno (${String(r.reason ?? '').slice(0, 8)})`],
  deferred: ['failure', (r) => `Schváleno, ale nesloučeno: ${r.reason ?? ''}`],
  blocked: ['failure', (r) => `Schváleno, ale nesloučeno: ${r.reason ?? ''}`],
  refused: ['failure', (r) => `Schválení odmítnuto: ${r.reason ?? ''}`],
};

/**
 * Uzavře pending status (tlačítko se tím stává použitým). Uzavírá jen tehdy, když nejnovější status kontextu je pořád ten s tímto
 * nonce — cizí klepnutí (starší nonce) nesmí zrušit platný požadavek.
 */
export async function closeApproval(gh, { key, n, sha, nonce, result }) {
  if (!SHA_RE.test(sha ?? '') || !NONCE_RE.test(nonce ?? '') || !key || String(key).length < 32) return { closed: false };
  const latest = (await gh.call('GET', `/commits/${sha}/statuses?per_page=100`)).find((s) => s?.context === APPROVAL_CONTEXT);
  const d = PENDING_RE.exec(String(latest?.description ?? ''));
  if (!latest || latest.state !== 'pending' || !d || !safeEqual(d[2], nonceMark(key, { n, sha, nonce, t: d[1] }))) return { closed: false };
  const [state, text] = CLOSE[result?.status] ?? ['error', () => `Schválení nedoběhlo (${result?.status ?? 'běh skončil dřív'})`];
  await gh.call('POST', `/statuses/${sha}`, { state, context: APPROVAL_CONTEXT, description: text(result ?? {}).slice(0, 139) });
  return { closed: true, state };
}
