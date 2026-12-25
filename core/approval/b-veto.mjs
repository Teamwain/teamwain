// Ported from <upstream> scripts/release/lib/b-veto.mjs @ 8e2a2651357968b9afe7009bccd2138089b9f61a (UPSTREAM.md)
// scripts/release/lib/b-veto.mjs — VETO-B2-4 (#1009): kapitán zná veto B2. PR rizika B smí projít `verify` bez klepnutí jen s podpisem
// Recenzenta B (`release-train/recenzent-b`, tag `veto`, VETO-B2-2 `checkSigned`) na PŘESNÉ hlavě, po `nb`, bez `/veto_N` (`b-reject`)
// a bez události hlavy v timeline. Plán (bez obsahu souborů) jen rozhodne, zda PR pustit do slotu nebo nechat čekat mimo `riskb`.
// 🔴 FAIL CLOSED: cokoli nečitelné (výpis, čas, konfigurace, výjimka) = ne / `tap` (vlastník dostane klepnutí). Režim `tap` = žádný dotaz.
// Čisté funkce (`headEventSeen`, `vetoReady`, `vetoPlanState`, `planVetoFields`) + funkce nad vloženým klientem GitHubu (testy: __tests__/b-veto.test.mjs).

import { checkSigned, rejectSeen, epochOf, RECENZENT_CONTEXT, PUBLIC_KEY_RE } from './recenzent-sign.mjs';
import { vetoEligibility, vetoMode } from './veto-paths.mjs';
import { prefetchReaders, PR_FILES_CAP } from '#core/risk/pr-risk.mjs';
import { vetoReason } from './b-approval-ok.mjs';
import { DEFAULT_OWNER_NAME } from '#core/dispatch/owner-names.mjs';

/** Události timeline, po kterých podpis na hlavě neplatí (hlava se mohla vyměnit a vrátit, zápis `/veto` na SHA mimo větev může selhat). */
export const HEAD_EVENTS = ['head_ref_force_pushed', 'head_ref_deleted', 'head_ref_restored', 'closed', 'reopened'];
/** Okno před časem podpisu `t`, ve kterém událost hlavy podpis ruší (s). */
export const HEAD_EVENT_SLACK_S = 300;
const SHA_RE = /^[0-9a-f]{40}$/;
const BRANCH_RE = /^[\w][\w./-]*$/;

/**
 * T2v1 (port): the veto path is live only when `riskB.mode === 'veto'` AND `riskB.recenzent.publicKey` is a valid Ed25519 SPKI key; anything else = tap
 * (fail closed). Upstream gets the same effect later (checkSigned rejects a bad key); this makes the mode decision explicit in one place.
 */
export const vetoActive = (cfg) => vetoMode(cfg) === 'veto' && PUBLIC_KEY_RE.test(cfg?.riskB?.recenzent?.publicKey ?? '');

/** Nastala od `t − 300 s` událost hlavy z HEAD_EVENTS? Výpis, který není pole, neplatné `t` nebo nečitelný čas události = ano. */
export function headEventSeen(events, { t } = {}) {
  if (!Array.isArray(events) || !Number.isSafeInteger(t) || t <= 0) return true;
  for (const e of events) {
    if (!HEAD_EVENTS.includes(e?.event)) continue;
    const ms = typeof e.created_at === 'string' ? Date.parse(e.created_at) : NaN;
    if (!Number.isFinite(ms)) return true;
    if (Math.floor(ms / 1000) >= t - HEAD_EVENT_SLACK_S) return true;
  }
  return false;
}

/** Statusy přesné hlavy (všechny stránky) + timeline PR (všechny stránky); chyba = výjimka. */
export async function fetchVetoInputs(gh, { n, sha }) {
  if (!Number.isSafeInteger(n) || n <= 0 || !SHA_RE.test(sha ?? '')) throw new Error('neplatné číslo PR nebo SHA');
  const statuses = await gh.paginate(`/commits/${sha}/statuses`, { strict: true });
  const events = await gh.paginate(`/issues/${n}/timeline`, { strict: true });
  return { statuses, events };
}

const signParams = (cfg, { repo, n, sha, now }) => ({
  repo, n, sha, now,
  publicKey: cfg?.riskB?.recenzent?.publicKey,
  maxAgeDays: cfg?.riskB?.recenzent?.maxAgeDays,
  vetoMin: cfg?.riskB?.vetoMin,
});

// POUCENI(#1009): podpis platí jen na PŘESNÉ hlavě (bez approvedChain — merge masteru je nový kód, který Recenzent neviděl); `b-reject`
// v JAKÉMKOLI stavu (i success, i novější success po failure) = veto; timeline (force-push/zavření a návrat SHA od t − 300 s) = ne, protože
// `/veto` na SHA mimo větev nemusí jít zapsat. Test: __tests__/b-veto.test.mjs.
/**
 * Verify: smí PR rizika B projít vetem? Pořadí: režim `veto` → `b-reject` / Zamítnout (`vetoReason`) → `checkSigned` (přesná hlava) → `now ≥ nb` → timeline.
 * @returns {{ ok: boolean, wait?: true, block?: 'veto' | 'head', t?: number, nb?: number, reason: string }}
 */
export function vetoReady({ statuses, events, repo, n, sha, cfg, now, owner = DEFAULT_OWNER_NAME } = {}) {
  try {
    if (vetoMode(cfg) !== 'veto') return { ok: false, reason: 'režim tap' };
    if (!Array.isArray(statuses)) return { ok: false, reason: 'výpis statusů není pole' };
    if (rejectSeen(statuses) || vetoReason(statuses)) return { ok: false, block: 'veto', reason: `${owner} dal veto (b-reject / Zamítnout)` };
    const c = checkSigned(statuses, signParams(cfg, { repo, n, sha, now }));
    if (!c.ok) return { ok: false, reason: `podpis Recenzenta: ${c.reason}` };
    const nowS = epochOf(now);
    if (!(nowS >= c.nb)) return { ok: false, wait: true, t: c.t, nb: c.nb, reason: 'lhůta na veto ještě běží' };
    if (headEventSeen(events, { t: c.t })) return { ok: false, block: 'head', t: c.t, nb: c.nb, reason: 'hlava se od podpisu měnila (timeline)' };
    return { ok: true, t: c.t, nb: c.nb, reason: 'ok' };
  } catch (err) {
    return { ok: false, reason: `kontrola veta selhala: ${String(err?.message ?? err).slice(0, 120)} (fail closed)` };
  }
}

export const PLAN_STATES = ['ready', 'wait-nb', 'wait-sign', 'vetoed', 'tap'];

/**
 * Plán (bez obsahu souborů, o sloučení nerozhoduje): `ready` | `wait-nb` | `wait-sign` | `vetoed` | `tap`.
 * `labeledAt` = `created_at` události `labeled` štítku ready-to-ship. Podpis s událostí hlavy = `tap` i před `nb` (přísnější než nutné:
 * verify by ho stejně nepřijal, vlastník dostane klepnutí hned). Cokoli nečitelné = `tap`.
 */
export function vetoPlanState({ statuses, events, repo, n, sha, cfg, now, labeledAt } = {}) {
  try {
    if (vetoMode(cfg) !== 'veto' || !Array.isArray(statuses)) return 'tap';
    if (rejectSeen(statuses) || vetoReason(statuses)) return 'vetoed';
    const nowS = epochOf(now);
    const c = checkSigned(statuses, signParams(cfg, { repo, n, sha, now }));
    if (c.ok) {
      if (headEventSeen(events, { t: c.t })) return 'tap';
      return nowS >= c.nb ? 'ready' : 'wait-nb';
    }
    const waitMin = Number(cfg?.riskB?.recenzent?.signWaitMin);
    const labeledMs = typeof labeledAt === 'string' ? Date.parse(labeledAt) : NaN;
    const noRecenzent = !statuses.some((s) => s?.context === RECENZENT_CONTEXT);
    if (noRecenzent && waitMin > 0 && Number.isFinite(labeledMs) && Number.isSafeInteger(nowS)) {
      const ageS = nowS - Math.floor(labeledMs / 1000);
      if (ageS >= -HEAD_EVENT_SLACK_S && ageS < waitMin * 60) return 'wait-sign';
    }
    return 'tap';
  } catch {
    return 'tap';
  }
}

const waitReasons = (owner) => ({ 'wait-nb': 'lhůta na veto běží', 'wait-sign': 'čeká na podpis Recenzenta B', vetoed: `${owner} dal veto (b-reject nebo Zamítnout)` });

/** Stav plánu → pole záznamu PR pro `applyRiskGate`: `ready` → `bVetoHint`, čekání / veto → `vetoWait`, `tap` → nic (PR jde do `riskb`). */
export function planVetoFields(state, owner = DEFAULT_OWNER_NAME) {
  if (state === 'ready') return { vetoState: state, bVetoHint: true };
  const reasons = waitReasons(owner);
  if (reasons[state]) return { vetoState: state, vetoWait: reasons[state] };
  return { vetoState: 'tap' };
}

/**
 * Plán: stav veta jednoho PR rizika B bez klepnutí. `statusesOf(sha)` sdílí plán s `filterNeedsRequest` (statusy jednou na hlavu).
 * Nezpůsobilé PR (`vetoEligibility` stage `plan`), režim `tap` nebo výjimka = `tap` (beze změny proti dnešku).
 */
export async function planVetoState(gh, { n, sha, title, files, riskReasons, labeledAt, cfg, runtimeSa, riskConfig, defaultBranch, statusesOf, now = new Date() }) {
  try {
    // Port: the plan stage gets the caller's `riskConfig` too (upstream let it default to loadRisk() = a file read relative to the project root).
    if (!vetoActive(cfg)) return 'tap';
    if (!vetoEligibility({ stage: 'plan', files, title, riskReasons, riskConfig }, cfg, runtimeSa).ok) return 'tap';
    const statuses = await statusesOf(sha);
    const events = await gh.paginate(`/issues/${n}/timeline`, { strict: true });
    const state = vetoPlanState({ statuses, events, repo: gh.repo, n, sha, cfg, now, labeledAt });
    if (state !== 'ready') return state;
    // MINUTY-6B (#1514): `ready` slibuje slot, ale verify veto pustí jen po `vetoEligibility('final')` (patch, nový endpoint, obsah souborů). Plán ji počítá
    // STEJNOU funkcí (`finalVetoEligibility`), jinak by slot propálil hosted job `verify` na PR, které verify vzápětí odloží. Nepustí-li ho, je to `tap`.
    const el = await finalVetoEligibility(gh, { n, sha, title, riskReasons, cfg, runtimeSa, riskConfig, defaultBranch });
    return el.ok ? 'ready' : 'tap';
  } catch {
    return 'tap';
  }
}

/** Souhrn do řádku plánu (jen v režimu `veto`, bez textu PR). */
export function vetoPlanLine(prs) {
  const c = (s) => prs.filter((p) => p.vetoState === s).length;
  return `veto: připraveno ${c('ready')}, čeká na podpis ${c('wait-sign')}, na lhůtu ${c('wait-nb')}, vetováno ${c('vetoed')}`;
}

/** Soubory PR z `/pulls/N/files` (strict): cesty vč. `previous_filename`, status a patch pro obě jména. */
export async function prFilesForVeto(gh, n) {
  const pf = await gh.paginate(`/pulls/${n}/files`, { strict: true });
  if (!Array.isArray(pf) || pf.length >= PR_FILES_CAP) throw new Error('seznam souborů PR je neúplný');
  const files = [];
  const fileStatus = {};
  const patches = {};
  for (const f of pf) {
    for (const name of [f?.filename, f?.previous_filename]) {
      if (typeof name !== 'string' || !name) continue;
      if (!files.includes(name)) files.push(name);
      fileStatus[name] = f.status;
      if (typeof f.patch === 'string') patches[name] = f.patch;
    }
  }
  return { files, fileStatus, patches };
}

/**
 * `vetoEligibility('final')` nad soubory přesné hlavy `sha` (patche, stavy, čtečky obsahu). JEDINÝ zdroj pravidla pro verify (`makeVetoOk`) i plán
 * (`planVetoState`, MINUTY-6B #1514). Chyba čtení = výjimka (verify → null, plán → `tap`); neplatný základ = `{ ok: false }`.
 */
export async function finalVetoEligibility(gh, { n, sha, title, riskReasons, cfg, runtimeSa, riskConfig, defaultBranch }) {
  // Port: `defaultBranch` (config.project.defaultBranch) replaces the hard-coded `master`; runtimeSa is passed by the caller (no PM path in core), missing = not eligible.
  if (typeof defaultBranch !== 'string' || !BRANCH_RE.test(defaultBranch) || defaultBranch.includes('..') || !runtimeSa) return { ok: false, reasons: ['chybí defaultBranch nebo runtimeSa'] };
  const { files, fileStatus, patches } = await prFilesForVeto(gh, n);
  const cmp = await gh.call('GET', `/compare/${defaultBranch}...${sha}`);
  const baseSha = cmp?.merge_base_commit?.sha;
  if (!SHA_RE.test(baseSha ?? '')) return { ok: false, reasons: ['základ (merge base) nejde zjistit'] };
  const { readFile, readBase } = await prefetchReaders(gh, { files, headSha: sha, baseSha, riskConfig });
  return vetoEligibility({ stage: 'final', files, fileStatus, patches, title, riskReasons, readFile, readBase, riskConfig: riskConfig ?? undefined }, cfg, runtimeSa);
}

/**
 * Verify (captain-review.mjs): `vetoOk(n, sha, risk, pull)` → `{ t, nb }` | null. Jen v režimu `veto` (jinak undefined = žádný dotaz navíc).
 * Statusy + timeline → soubory přesné hlavy (hlava před i po čtení = `sha`) → čtečky obsahu → `vetoEligibility('final')` → `vetoReady`.
 * Výjimka = null (PR počká, klepnutí v dalším slotu).
 */
export function makeVetoOk({ gh, cfg, runtimeSa, riskConfig, defaultBranch, now = () => new Date(), log = () => {} }) {
  if (!vetoActive(cfg)) return undefined;
  return async (n, sha, risk, pull) => {
    try {
      if (!SHA_RE.test(sha ?? '') || pull?.head?.sha !== sha) return null;
      const { statuses, events } = await fetchVetoInputs(gh, { n, sha });
      const early = vetoReady({ statuses, events, repo: gh.repo, n, sha, cfg, now: now() });
      if (!early.ok) { log(`#${n}: veto neplatí (${early.reason})`); return null; }
      const before = await gh.call('GET', `/pulls/${n}`);
      if (before?.head?.sha !== sha || before?.state !== 'open') return null;
      const el = await finalVetoEligibility(gh, { n, sha, title: before.title, riskReasons: risk?.reasons, cfg, runtimeSa, riskConfig, defaultBranch });
      if (!el.ok) { log(`#${n}: veto nejde (${el.reasons.length} důvodů, první: ${String(el.reasons[0]).slice(0, 120)})`); return null; }
      const after = await gh.call('GET', `/pulls/${n}`);
      if (after?.head?.sha !== sha || after?.state !== 'open') return null;
      const fresh = await fetchVetoInputs(gh, { n, sha });
      const r = vetoReady({ ...fresh, repo: gh.repo, n, sha, cfg, now: now() });
      return r.ok ? { t: r.t, nb: r.nb } : null;
    } catch (err) {
      log(`#${n}: kontrola veta selhala (${String(err?.message ?? err).slice(0, 120)}) — PR počká na klepnutí`);
      return null;
    }
  };
}

/** HH:MM v Praze z epochy (s) — do logu `verify`. */
export const pragueTime = (epoch) => new Intl.DateTimeFormat('cs-CZ', { timeZone: 'Europe/Prague', hour: '2-digit', minute: '2-digit', hour12: false }).format(new Date(epoch * 1000));
