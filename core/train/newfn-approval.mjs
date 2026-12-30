// Ported from <upstream> scripts/release/lib/newfn-approval.mjs @ 8de3c4039e59f2457559709d3d91b41a889656c7 (UPSTREAM.md)
// DEPLOY-AUTO-3 upstream (#958, řez 2): JEDNA žádost a JEDNO klepnutí na dávku nových funkcí. Bezpečnostní vzor je core/approval/b-approval.mjs (SHIP-B-1/2): HMAC s klíčem z prostředí,
// vlastní nonce pro každou akci, platnost podle `t` (ne `created_at`), jednorázové, vázané na PŘESNÝ seznam funkcí (otisk `h`) a SHA výchozí větve.
//
// Tok (kanál = adapter `approve`; jádro nikdy nezná formát tlačítek):
//   1. Kapitán (`newfn-request --request`, po sloučeních) spočítá nové funkce z evidence na výchozí větvi (adapter deploy: `newFunctions`). Když nějaké jsou a pro stejný seznam nečeká živá žádost,
//      zapíše na SHA větve status `release-train/newfn-approval` = pending s popisem `r=<běh> t=<čas> h=<otisk seznamu> n=<HMAC schválit> x=<HMAC zamítnout>` a pošle JEDNU žádost
//      (`approve.deliver`, kind `newfn`: seznam jmen, SHA, dva tokeny — nonce generuje jádro).
//   2. Kanál klepnutí rozparsuje (`approve.parseResponse` → { kind: 'newfn', action, nonce, sha }) a spustí tap workflow z výchozí větve.
//   3. Tap (`newfn-request --tap`) ověří vše ZNOVU s klíčem, seznam spočítá z gitu na vázaném SHA (musí být předek větve) a porovná s `h`, zapíše terminální status (success / failure)
//      a pustí `newfn-run` s tímto seznamem.
// Jednorázovost: terminální status kontextu od `t` (nejde smazat, POUCENI(#641)) + běh tapu se stejným `r=`.
// Neportováno: zrcadlo ve webhooku PM (`checkPending` v TS), události pulpitu (`factory-events`) a zpráva s tlačítky — ta patří kanálu (adapter `approve`).
// Zobecnění: výchozí větev, jméno tap workflow a prostředí jsou parametry (data projektu), klíč jen z prostředí podle B_KEY_NAME, doručení jen přes adapter.

import { createHash, randomBytes } from 'node:crypto';
import { clip } from '#core/messages/pr-ref.mjs';
import { hasKey, hmac, safeEqual } from '#core/approval/b-approval-ok.mjs';
import { B_KEY_NAME } from '#core/approval/b-approval.mjs';
import { safeDeliver } from '#core/approval/deliver.mjs';
import { DEFAULT_OWNER_NAME } from '#core/dispatch/owner-names.mjs';

export const NF_CONTEXT = 'release-train/newfn-approval';
export const NF_CREATOR = 'github-actions[bot]';
export const NF_TTL_MS = 12 * 3600 * 1000; // = ttlHours schválení (shodné s ostatními klepnutími)
export const NF_KEY_NAME = B_KEY_NAME; // jedno jméno klíče pro všechna klepnutí (b-approval, nové funkce)
// #1087 (rozhodnutí Chatu): 6 — celý seznam jde jedním během deploy-new-fn (timeout jobu deploy 150 min); delší seznam = víc žádostí.
export const NF_MAX_FUNCTIONS = 6;

const NONCE_RE = /^[A-Za-z0-9_-]{22}$/;
const SHA_RE = /^[0-9a-f]{40}$/;
const RUN_RE = /^[1-9]\d{0,14}$/;
export const NF_NAME_RE = /^[A-Za-z0-9_]{1,63}$/;
const NAME_RE = NF_NAME_RE;
const ACTIONS = ['approve', 'reject'];
export const NF_PENDING_RE = /\br=([1-9]\d{0,14}) t=(\d{10}) h=([0-9a-f]{16}) n=([0-9a-f]{32}) x=([0-9a-f]{32})\b/;

const sign = (key, text) => hmac(key, text);

export const newNonce = (rand = randomBytes) => rand(16).toString('base64url');

/** Otisk seznamu funkcí (abecedně, bez duplicit): prvních 16 hex SHA-256 z `a,b,c`. Jiný seznam = jiný otisk = jiný HMAC. */
export function listHash(names) {
  return createHash('sha256').update([...new Set(names)].sort().join(',')).digest('hex').slice(0, 16);
}

/** HMAC žádosti: akce, běh kapitána, SHA větve, otisk seznamu, nonce tlačítka a čas vydání `t` (epoch s). */
export function nfMark(key, { action, run, t, sha, h, nonce }) {
  if (!ACTIONS.includes(action)) throw new Error(`neznámá akce otisku: ${action}`);
  return sign(key, `nf:${action}:${run}:${sha}:${h}:${nonce}:${t}`);
}

/** Popis statusu (GitHub: nejvýš 140 znaků). */
export const pendingDescription = ({ run, t, h, mark, rejectMark }) => `Nové funkce · r=${run} t=${t} h=${h} n=${mark} x=${rejectMark}`;
export const approvedDescription = (n, h = '') => `Schváleno klepnutím (${n} funkcí)${h ? ` h=${h}` : ''}`;
/** #1084 (bod 6): neúspěšné nasazení schváleného seznamu → `error` na SHA žádosti; kapitán pak pošle novou žádost (coveredBy → retry). */
export const DEPLOY_FAILED_DESCRIPTION = 'Nasazení selhalo — kapitán pošle novou žádost';
export const REJECTED_DESCRIPTION = 'Zamítnuto klepnutím';
export const UNSENT_DESCRIPTION = 'Žádost se nepodařilo doručit — schválení se nevyžádalo';

// ── stav žádosti na SHA výchozí větve ────────────────────────────────────────────────────────────────────────────────────

const TERMINAL = new Set(['success', 'failure', 'error']);
export const latestOf = (statuses) => (statuses ?? []).find((s) => s?.context === NF_CONTEXT);
/** Terminální status kontextu od času vydání (ms). Status bez čitelného času = vyřízený (fail closed). */
export const settledSince = (statuses, issuedAt) => (statuses ?? []).some((s) => {
  if (s?.context !== NF_CONTEXT || !TERMINAL.has(s?.state)) return false;
  const created = Date.parse(s?.created_at ?? '');
  return !Number.isFinite(created) || created >= issuedAt;
});

/**
 * Čeká žádost na klepnutí? Nejnovější status kontextu = pending od github-actions[bot], HMAC sedí na akci, nonce, SHA, `h`, běh a `t`,
 * mladší 12 h, ne z budoucnosti, od `t` žádný terminální status. `statuses` = CELÝ výpis (nejnovější první). Zrcadlo checkNfPending (TS).
 * @returns { ok: true, run, h, issuedAt } | { ok: false, reason }
 */
export function checkPending(statuses, { key, sha, nonce, action }, { now = Date.now() } = {}) {
  const latest = latestOf(statuses);
  if (!latest) return { ok: false, reason: 'na tomto SHA žádná žádost není' };
  if (latest.state !== 'pending') return { ok: false, reason: `už vyřízeno (${latest.state})` };
  if (latest.creator?.login !== NF_CREATOR) return { ok: false, reason: 'status nezaložil kapitán' };
  const d = NF_PENDING_RE.exec(String(latest.description ?? ''));
  if (!ACTIONS.includes(action)) return { ok: false, reason: 'neznámá akce tlačítka' };
  const want = action === 'reject' ? d?.[5] : d?.[4];
  if (!d || !NONCE_RE.test(String(nonce ?? '')) || !SHA_RE.test(String(sha ?? ''))
    || !safeEqual(want, nfMark(key, { action, run: d[1], t: d[2], sha, h: d[3], nonce }))) return { ok: false, reason: 'tlačítko neodpovídá poslední žádosti (starší zpráva?)' };
  const issued = Number(d[2]) * 1000;
  if (now - issued > NF_TTL_MS) return { ok: false, reason: 'platnost (12 h) vypršela' };
  if (issued - now > 5 * 60 * 1000) return { ok: false, reason: 'žádost je z budoucnosti' };
  if (settledSince(statuses, issued)) return { ok: false, reason: 'už vyřízeno (klepnutí na tuto žádost už proběhlo)' };
  return { ok: true, run: d[1], h: d[3], issuedAt: issued };
}

/** Živá žádost pro stejný seznam (pending od kapitána, stejné `h`, platná podle `t`, nevyřízená) — jen proti zdvojení zpráv, ne bezpečnost. */
export function livePendingFor(statuses, h, now = Date.now()) {
  const latest = latestOf(statuses);
  const d = NF_PENDING_RE.exec(String(latest?.description ?? ''));
  if (latest?.state !== 'pending' || latest.creator?.login !== NF_CREATOR || !d || d[3] !== h) return false;
  const issued = Number(d[2]) * 1000;
  return now - issued <= NF_TTL_MS && !settledSince(statuses, issued);
}

// ── žádost (kapitán) ─────────────────────────────────────────────────────────────────────────────────────────────────

const TAP_ACTIVE = ['queued', 'in_progress', 'waiting', 'pending', 'requested'];

/** Běží nebo čeká tap workflow (klepnutí / postupné nasazení)? Pak se žádná nová žádost neposílá. `workflow` = soubor tap workflow z dat projektu (names.newFnTapWorkflow). */
export async function tapActive(gh, workflow) {
  for (const st of TAP_ACTIVE) {
    if (((await gh.call('GET', `/actions/workflows/${encodeURIComponent(workflow)}/runs?status=${st}&per_page=5`))?.workflow_runs ?? []).length) return true;
  }
  return false;
}

/**
 * POUCENI(#986): dedup jen podle živého pendingu nestačil — po Zamítnout (failure) by kapitán poslal stejnou žádost každou hodinu a po
 * Nasadit (success) se po sloučení otisků první funkce změní `h` a přišla by žádost na funkce, které právě běží. Vyřízená žádost
 * (success / failure od kapitána) proto platí, dokud její seznam POKRÝVÁ dnešní (jméno navíc = nová žádost). Seznam vyřízené žádosti
 * se počítá z gitu na jejím SHA (`namesAt`). Test: __tests__/newfn-approval.test.mjs.
 * @returns null (nic nebrání) | { status: 'pending'|'approved'|'rejected', reason }
 */
export async function coveredBy(statuses, sha, names, { h, now, namesAt, owner = DEFAULT_OWNER_NAME }) {
  if (livePendingFor(statuses, h, now)) return { status: 'pending', reason: `žádost na stejný seznam čeká (${sha.slice(0, 12)})` };
  const latest = latestOf(statuses);
  // POUCENI(#1084): `success` zapisuje tap PŘED nasazením — po neúspěšném deployi visel a kapitán novou žádost neposlal (bod 6). Neúspěch
  // přepíše status na `error` (settleFailed) a ten tady UKONČÍ hledání ve starších commitech → nová žádost. Test: newfn-approval.test.mjs.
  if (latest?.creator?.login === NF_CREATOR && latest?.state === 'error') return { status: 'retry', reason: `předchozí žádost ${sha.slice(0, 12)} skončila chybou` };
  if (latest?.creator?.login !== NF_CREATOR || !['success', 'failure'].includes(latest?.state)) return null;
  let old;
  try { old = new Set(await namesAt(sha)); } catch (err) { return { status: 'pending', reason: `seznam vyřízené žádosti ${sha.slice(0, 12)} nejde spočítat (${clip(err.message, 60)}) — fail closed` }; }
  if (!names.every((n) => old.has(n))) return null;
  return latest.state === 'failure'
    ? { status: 'rejected', reason: `stejný seznam ${owner} zamítl (${sha.slice(0, 12)}) — platí do změny seznamu funkcí` }
    : { status: 'approved', reason: `seznam už schválen (${sha.slice(0, 12)}) — nasazuje se / nasazeno` };
}

/**
 * Pošle žádost na `names` (už oříznuté na NF_MAX_FUNCTIONS) vázanou na `sha`. Nic neposílá, když běží / čeká release-newfn-tap.yml, nebo
 * když na posledních `lookback` commitech výchozí větve je živá žádost na stejný seznam či vyřízená žádost, jejíž seznam ten dnešní pokrývá
 * (`coveredBy`; hodinový kapitán by jinak psal každou hodinu). `namesAt(sha)` = seznam nových funkcí podle gitu na daném SHA.
 * @returns { status: 'sent'|'pending'|'approved'|'rejected'|'empty'|'unsent'|'nokey', reason? }
 */
export async function requestApproval(gh, { names, more = 0, sha, key, deliver, runId, runUrl = '', rand = randomBytes, now = Date.now(), lookback = 30, namesAt, branch, tapWorkflow, repo = gh?.repo ?? '', envName = 'teamwain-workflows' }) {
  if (!names.length) return { status: 'empty', reason: 'žádné nové funkce' };
  if (!hasKey(key)) return { status: 'nokey', reason: `v environmentu ${envName} chybí klíč ${NF_KEY_NAME}` };
  if (!SHA_RE.test(String(sha ?? '')) || !RUN_RE.test(String(runId ?? ''))) return { status: 'empty', reason: 'chybí SHA výchozí větve nebo číslo běhu' };
  if (!branch || !tapWorkflow || typeof deliver !== 'function') return { status: 'empty', reason: 'chybí výchozí větev, tap workflow nebo kanál (approve adapter)' };
  const h = listHash(names);
  if (await tapActive(gh, tapWorkflow)) return { status: 'pending', reason: `${tapWorkflow} běží nebo čeká` };
  const commits = await gh.call('GET', `/commits?sha=${encodeURIComponent(branch)}&per_page=${lookback}`);
  for (const c of commits ?? []) {
    if (!SHA_RE.test(String(c?.sha ?? ''))) continue;
    const cov = await coveredBy(await gh.call('GET', `/commits/${c.sha}/statuses?per_page=100`), c.sha, names, { h, now, namesAt });
    if (cov?.status === 'retry') break;
    if (cov) return cov;
  }
  const nonces = { approve: newNonce(rand), reject: newNonce(rand) };
  if (nonces.approve === nonces.reject) return { status: 'empty', reason: 'náhodný zdroj vrátil dvakrát stejný nonce' };
  const t = Math.floor(now / 1000);
  const mk = (action) => nfMark(key, { action, run: runId, t, sha, h, nonce: nonces[action] });
  const description = pendingDescription({ run: runId, t, h, mark: mk('approve'), rejectMark: mk('reject') });
  if (description.length > 140) return { status: 'empty', reason: 'popis statusu je delší než 140 znaků' };
  await gh.call('POST', `/statuses/${sha}`, { state: 'pending', context: NF_CONTEXT, description, ...(runUrl ? { target_url: runUrl } : {}) });
  // Doručení jen přes adapter `approve` (jádro posílá data pro vykreslení a tokeny, nikdy klíč). Selhání = status `error` (žádost se nevyžádala).
  const sent = await safeDeliver(deliver, { kind: 'newfn', repo, runUrl, items: [], names: [...names], sha, tokens: nonces, more });
  if (!sent.sent) {
    await gh.call('POST', `/statuses/${sha}`, { state: 'error', context: NF_CONTEXT, description: UNSENT_DESCRIPTION });
    return { status: 'unsent', reason: `žádost nešlo doručit (${clip(sent.error ?? '?', 80)})` };
  }
  return { status: 'sent', h };
}

// ── klepnutí (release-newfn-tap.yml) ─────────────────────────────────────────────────────────────────────────────────

/** Vstupy dispatche jsou cizí text → striktní tvary. @returns { action, sha, run, nonce } | null */
export function parseTapInputs({ action, sha, run, nonce }) {
  if (!ACTIONS.includes(action) || !SHA_RE.test(String(sha ?? '')) || !RUN_RE.test(String(run ?? '')) || !NONCE_RE.test(String(nonce ?? ''))) return null;
  return { action, sha, run: String(run), nonce };
}

/**
 * Ověří klepnutí ZNOVU a zapíše výsledek. `namesAt(sha)` = seznam nových funkcí podle evidence NA VÁZANÉM SHA (git), `onMaster(sha)` = je SHA
 * předek výchozí větve, `usedBefore(run)` = už běžel tap pro tuto žádost. Seznam musí dát otisk `h` ze statusu.
 * @returns { ok: true, action, names } | { ok: false, reason }
 */
export async function applyTap(gh, { action, sha, run, nonce, key, namesAt, onMaster, usedBefore = async () => false, now = Date.now(), runUrl = '' }) {
  if (await usedBefore(run)) return { ok: false, reason: 'už vyřízeno (klepnutí na tuto žádost už běželo)' };
  let statuses;
  try { statuses = await gh.paginate(`/commits/${sha}/statuses`, { strict: true }); } catch (err) { return { ok: false, reason: `statusy nejdou načíst celé (${clip(err.message, 60)})` }; }
  const chk = checkPending(statuses, { key, sha, nonce, action }, { now });
  if (!chk.ok) return chk;
  if (chk.run !== run) return { ok: false, reason: 'žádost je z jiného běhu kapitána' };
  if (!(await onMaster(sha))) return { ok: false, reason: 'SHA žádosti není na výchozí větvi' };
  const names = await namesAt(sha);
  if (!names.length || names.length > NF_MAX_FUNCTIONS || listHash(names) !== chk.h) return { ok: false, reason: 'seznam funkcí na SHA žádosti nedává otisk ze žádosti' };
  const ok = action === 'approve';
  await gh.call('POST', `/statuses/${sha}`, { state: ok ? 'success' : 'failure', context: NF_CONTEXT, description: ok ? approvedDescription(names.length, chk.h) : REJECTED_DESCRIPTION, ...(runUrl ? { target_url: runUrl } : {}) });
  return { ok: true, action, names, h: chk.h };
}

/** Zpráva po klepnutí: schválení je tiché ✅ (výsledek nasazení pošle newfn-run), zamítnutí ✅, nepoužité klepnutí 🟡. */
export function tapMessage(r) {
  if (r.ok && r.action === 'approve') return `✅ Nasazuji jedním během ${r.names.length} nových funkcí: ${r.names.join(', ')} — výsledek přijde zprávou`;
  if (r.ok) return `✅ Zamítnuto: ${r.names.join(', ')} — nic se nenasazuje; ruční cesta /schvaluji deploy-new-fn <jméno> zůstává`;
  return `🟡 Klepnutí na nové funkce se nepoužilo (${clip(r.reason, 80)}) → napište to své AI`;
}

// ── seznam v běhu deploy-new-fn.yml (#1084, bod 7) ────────────────────────────────────────────────────────────────────

/**
 * POUCENI(#1084): běh deploy-new-fn.yml se seznamem smí nasadit JEN přesně schválený seznam. Kotva je git na SHA žádosti (stejný zdroj
 * jako tap): SHA musí být předek výchozí větve, seznam z evidence na něm = vstup (jako množina) a jeho otisk = `h`. Jiný seznam = nové schválení.
 * Druhá pojistka (#1087): nejnovější status kontextu na SHA žádosti je `success` od github-actions[bot] s `h=<tento otisk>` (zapsal ho tap
 * po ověření HMAC). Po `error` (settle) nebo bez klepnutí běh neprojde. `namesAt` / `onMaster` / `statusesAt(sha)` (celý výpis, nejnovější
 * první) jsou vložené (testy bez gitu a sítě). Test: newfn-approval.test.mjs.
 * @returns { ok: true, names } | { ok: false, reason }
 */
export async function verifyRunList({ names, h, sha, namesAt, onMaster, statusesAt }) {
  if (!Array.isArray(names) || !names.length || names.length > NF_MAX_FUNCTIONS || names.some((n) => !NAME_RE.test(String(n))) || new Set(names).size !== names.length) {
    return { ok: false, reason: `seznam funkcí: 1–${NF_MAX_FUNCTIONS} různých jmen — delší seznam rozdělte na víc žádostí` };
  }
  if (!/^[0-9a-f]{16}$/.test(String(h ?? '')) || !SHA_RE.test(String(sha ?? ''))) return { ok: false, reason: 'seznam bez otisku žádosti (list_hash 16 hex + request_sha 40 hex) — schválení na seznam dává jen klepnutí' };
  if (listHash(names) !== h) return { ok: false, reason: 'otisk seznamu nesedí — seznam se od schválení změnil, je potřeba nové schválení' };
  if (!(await onMaster(sha))) return { ok: false, reason: 'SHA žádosti není na výchozí větvi' };
  let approved;
  try { approved = await namesAt(sha); } catch (err) { return { ok: false, reason: `seznam žádosti nejde spočítat (${clip(err.message, 60)}) — fail closed` }; }
  if (listHash(approved) !== h) return { ok: false, reason: 'seznam z evidence na SHA žádosti nedává otisk — běh odmítnut' };
  let latest;
  try { latest = latestOf(await statusesAt(sha)); } catch (err) { return { ok: false, reason: `status klepnutí nejde načíst (${clip(err.message, 60)}) — fail closed` }; }
  const approvedH = /\bh=([0-9a-f]{16})$/.exec(String(latest?.description ?? ''))?.[1];
  if (latest?.state !== 'success' || latest?.creator?.login !== NF_CREATOR || approvedH !== h) {
    return { ok: false, reason: `na SHA žádosti není schválení klepnutím s tímto otiskem (poslední status: ${latest?.state ?? 'žádný'}) — běh odmítnut` };
  }
  return { ok: true, names: [...names] };
}

/**
 * Neúspěšné nasazení (job `run` v release-newfn-tap.yml) → `error` na SHA žádosti, ale jen když je nejnovější status kontextu náš `success`
 * (jinak už žádost vyřídilo něco jiného a nepřepisuje se). Kapitán pak v další hodině pošle novou žádost (bod 6).
 * @returns { written: boolean, reason }
 */
export async function settleFailed(gh, { sha, runUrl = '' }) {
  if (!SHA_RE.test(String(sha ?? ''))) return { written: false, reason: 'neplatné SHA' };
  const latest = latestOf(await gh.paginate(`/commits/${sha}/statuses`, { strict: true }));
  if (latest?.state !== 'success' || latest?.creator?.login !== NF_CREATOR) return { written: false, reason: `poslední status není schválení (${latest?.state ?? 'žádný'})` };
  await gh.call('POST', `/statuses/${sha}`, { state: 'error', context: NF_CONTEXT, description: DEPLOY_FAILED_DESCRIPTION, ...(runUrl ? { target_url: runUrl } : {}) });
  return { written: true, reason: 'error zapsán — nová žádost přijde s dalším během kapitána' };
}
