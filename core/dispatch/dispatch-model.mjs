// Ported from <upstream> scripts/ops/lib/dispatch-model.mjs @ 8de3c4039e59f2457559709d3d91b41a889656c7 (UPSTREAM.md); port changes (T2l1b) are listed in docs/rozhodnuti/T2l1b-model-tokeny.md
// dispatch-model.mjs — Dispatcher config (model, routines), opusPaths, Routine choice and escalation. Pure functions; the data comes from the project (files.dispatch).
// FAIL CLOSED: unknown model / disabled kind / unclear = no Routine.
// Port change: no project file path is read here (DISPATCH_FILE / loadDispatch moved to core/config/dispatch.mjs); validateDispatch checks only the sections this slice reads.

import { entriesCollide } from '#core/risk/risk.mjs';
import { opusOnlyPatterns } from '#core/queue/issue-repo-check.mjs';
import { loadWorkQueue } from '#core/queue/prompt-issue.mjs';
import { pathCovered } from '#core/train/touches-scope.mjs';
import { DEFAULT_MODELS, canonicalModel, modelsProblem } from './model-tier.mjs';
import { labelRulesOf } from './label-rules.mjs';
import { validateFactoryRepos } from './factory-repos.mjs';
import { validateWatches } from './watch-config.mjs';
import { validateControl } from './control-config.mjs';
import { accountsProblem, rolesProblem } from './accounts.mjs';

export const DRUHY = ['implementator', 'recenzent', 'opravar', 'dorovnani', 'chat', 'revize', 'zadavatel'];

/** Konfigurace musí mít všechno, co kód čte; jinak chyba hned při načtení. */
export function validateDispatch(cfg) {
  const need = (c, m) => { if (!c) throw new Error(`dispatch config: ${m}`); };
  const posInt = (v) => Number.isInteger(v) && v > 0;
  need(cfg?.schemaVersion === 1, 'schemaVersion musí být 1');
  need(cfg.routines && typeof cfg.routines === 'object', 'chybí routines');
  const order = cfg.model?.order;
  need(Array.isArray(order) && order.length > 0, 'chybí model.order');
  for (const [k, r] of Object.entries(cfg.routines)) {
    need(/^[a-z][a-z0-9-]*$/.test(k), `klíč Routine „${k}“ (jen a-z, 0-9, -)`);
    need(DRUHY.includes(r?.druh), `${k}: neznámý druh „${r?.druh}“`);
    need(order.includes(r.model), `${k}: model „${r.model}“ není v model.order`);
    need(r.enabled === undefined || typeof r.enabled === 'boolean', `${k}: enabled musí být true/false`);
    need(r.druh !== 'recenzent' || ['A', 'B'].includes(r.riziko), `${k}: recenzent musí mít riziko A nebo B`);
  }
  need(cfg.chat === undefined || (posInt(cfg.chat.waitMin) && posInt(cfg.chat.minIntervalMin)), 'chat.waitMin / chat.minIntervalMin musí být kladná celá čísla');
  const rv = cfg.revize; // DLUH-105: chybí = vypnuto
  const hour = (v) => Number.isInteger(v) && v >= 0 && v <= 23;
  need(rv === undefined || (posInt(rv.target) && posInt(rv.minIntervalMin) && posInt(rv.maxPerDay) && hour(rv.hoursFrom) && hour(rv.hoursTo) && rv.hoursFrom <= rv.hoursTo), 'revize: target / minIntervalMin / maxPerDay kladná celá, hoursFrom ≤ hoursTo (0–23)');
  need(cfg.models === undefined || modelsProblem(cfg.models) === null, modelsProblem(cfg.models) ?? '');
  need(cfg.models === undefined || Object.values(cfg.models).every((m) => order.includes(m)), 'models: každá úroveň musí být v model.order');
  need(cfg.chat?.stopApp === undefined || (typeof cfg.chat.stopApp === 'string' && cfg.chat.stopApp !== ''), 'chat.stopApp musí být neprázdný řetězec');
  need(rv?.timezone === undefined || typeof rv.timezone === 'string', 'revize.timezone musí být řetězec (IANA pásmo)');
  need(accountsProblem(cfg.accounts) === null, `dispatch.${accountsProblem(cfg.accounts)}`); // T8i: dispatch.accounts (names of variables only)
  need(rolesProblem(cfg.roles, cfg.accounts) === null, `dispatch.${rolesProblem(cfg.roles, cfg.accounts)}`); // T59e: dispatch.roles.reviewerB.account
  labelRulesOf(cfg.label); // throws with a precise message (T2l2)
  if (cfg.factoryRepos !== undefined) validateFactoryRepos(cfg.factoryRepos);
  validateWatches(cfg); // T2l3: stallWatch / mergeWatch / flowWatch / canaryWatch / metrics
  validateControl(cfg); // T2l4: bot / stateIssue / commands / sign
  need(Array.isArray(cfg.model.extraOpusPaths) && posInt(cfg.model.escalateAfterFailures), 'chybí model.extraOpusPaths / escalateAfterFailures');
  const t = cfg.tick;
  need(posInt(t?.maxFiresPerTick) && posInt(t.inFlightTimeoutMin) && posInt(t.cooldownMin) && posInt(t.fireTimeoutMs) && posInt(t.ledgerRetentionDays) && posInt(t.maxFailuresPerHead), 'chybí tick.*');
  need(t.maxParallelHelpers === undefined || posInt(t.maxParallelHelpers), 'tick.maxParallelHelpers musí být kladné celé číslo (nebo chybět = společný strop)');
  need(typeof cfg.captain?.workflow === 'string' && posInt(cfg.captain.staleHours), 'chybí captain.workflow / staleHours');
  const tw = cfg.tokenWatch;
  need(tw && Number.isInteger(tw.weekReset?.weekday) && typeof tw.unitsPerRun === 'object' && Object.keys(tw.unitsPerRun).length > 0 && tw.thresholds && tw.pctPerUnitInitial > 0 && tw.ewmaAlpha > 0, 'chybí tokenWatch.*');
  need(tw.usageFile === undefined || (typeof tw.usageFile === 'string' && /^\/[A-Za-z0-9_./-]+$/.test(tw.usageFile) && !tw.usageFile.includes('..')), 'tokenWatch.usageFile musí být absolutní cesta (nebo chybět)');
  return cfg;
}

/**
 * opusPaths = limits.day.opusOnlyTouches + security.paths z work-queue.json (neopisuje se) + extraOpusPaths.
 * POUCENI(#1127): haikuForbiddenTouches je zákaz pro Haiku, ne důvod pro Opus — jinak by celá Teamwain (release scripts, workflows) jela na Opusu.
 * Chybí opusOnlyTouches → záloha forbiddenTouches (opusOnlyPatterns); chybí obojí → haikuForbiddenTouches jako dřív (fail closed).
 */
export function opusPaths(cfg, wq = loadWorkQueue()) {
  const only = opusOnlyPatterns(wq) ?? wq.repoCheck.haikuForbiddenTouches;
  return [...new Set([...only, ...wq.repoCheck.security.paths, ...cfg.model.extraOpusPaths])];
}

/** Soubory PR (přesné cesty) zasahují opusPaths? */
export const filesNeedOpus = (files, paths) => (files ?? []).some((f) => pathCovered(f, paths));
/** `touches` issue (složky / globy) zasahují opusPaths? Kolizní sémantika (konzervativně). */
export const touchesNeedOpus = (touches, paths) => (touches ?? []).some((t) => paths.some((p) => entriesCollide(t, p)));

/**
 * Eskalace modelu: každých `after` neúspěchů téhož druhu a cíle = o stupeň výš v `order`. Nad nejvyšším stupněm = null (nic, jen `stav`).
 * Recenzent (#1004): model se nemění (určuje ho riziko — jiný režim = tiché ukončení session); po `tick.maxFailuresPerHead`
 * neúspěších téže hlavy null (čeká na novou hlavu / Chat). `failures` počítá volající jen pro tutéž hlavu (failuresOf se `sha`).
 * @returns {string | null}
 */
export function escalate(model, failures, cfg, { druh = null } = {}) {
  // DLUH-105: revize nikdy výš než Sonnet; po maxFailuresPerHead neúspěších null
  if (druh === 'recenzent' || druh === 'revize' || druh === 'zadavatel') return cfg.model.order.includes(model) && failures < cfg.tick.maxFailuresPerHead ? model : null;
  const order = cfg.model.order;
  const i = order.indexOf(model);
  if (i === -1) return null;
  const j = i + Math.floor(Math.max(0, failures) / cfg.model.escalateAfterFailures);
  return j < order.length ? order[j] : null;
}

/**
 * Klíč zapnuté Routine pro druh a model (přesná shoda modelu); jiný model nebo vypnutý druh = null.
 * POUCENI(#1017): recenzent musí sedět i v riziku (`risk` = `riziko` Routine); Sonnet pro riziko B ≠ Recenzent A — bez shody null.
 * Test: review-model.test.mjs, dispatcher.test.mjs.
 */
export function routineFor(druh, model, cfg, { risk = null } = {}) {
  const hit = Object.entries(cfg.routines).find(([, r]) => r.druh === druh && r.model === model && r.enabled !== false && (druh !== 'recenzent' || r.riziko === risk));
  return hit ? hit[0] : null;
}

/**
 * Kandidáti Routine pro druh a model: nejdřív přesná shoda, pak náhrada (V35, #1644): recenzent B `sonnet → opus`,
 * ostatní druhy `haiku → sonnet`. Recenzent B nikdy na haiku; vypnutá Routine se nenabízí; `routineFor` zůstává beze změny.
 * @returns {string[]} klíče Routine v pořadí pokusů
 */
export function routineCandidates(druh, model, cfg, { risk = null } = {}) {
  const keys = (m) => Object.entries(cfg.routines ?? {})
    .filter(([, r]) => r.druh === druh && r.model === m && r.enabled !== false && (druh !== 'recenzent' || r.riziko === risk)).map(([k]) => k);
  const M = modelsOf(cfg); // T2l3: tiers (small / medium / large) of the project instead of the model literals
  const recB = druh === 'recenzent' && risk === 'B';
  if (recB && model === M.small) return [];
  const fallback = recB ? (model === M.medium ? [M.large] : []) : (model === M.small ? [M.medium] : []);
  const exact = keys(model);
  return exact.length ? [...exact, ...fallback.flatMap(keys)] : []; // vypnutá přesná Routine = rozhodnutí Chatu / stupně, ne důvod pro náhradu
}

/**
 * Vybere první Routine s čitelným tokenem. POUCENI(#1572): Routine zapnutá bez tokenu na serveru nesmí zastavit práci — zkusí se náhrada
 * (nejvýš jeden pokus na kandidáta, hodnota tokenu se nelogují). Žádná náhrada = původní chování (přeskočit). Test: dispatch-model-fallback.test.mjs.
 * @returns {{ routine: string|null, sec: object|null, lines: string[] }}
 */
export function pickRoutine(candidates, readSecret) {
  const lines = [];
  let firstFail = null;
  for (const routine of candidates) {
    let sec; try { sec = readSecret(routine); } catch { sec = { ok: false, reason: 'token nejde přečíst' }; }
    if (sec.ok) {
      if (firstFail) lines.push(`${firstFail}: bez tokenu → náhrada ${routine}`);
      return { routine, sec, lines };
    }
    firstFail ??= routine;
    if (candidates.length === 1) lines.push(`${routine}: ${sec.reason} — přeskočeno`);
  }
  if (candidates.length > 1) lines.push(`${candidates[0]}: bez tokenu a žádná náhrada s tokenem — přeskočeno`);
  return { routine: null, sec: null, lines };
}

/** Riziko kandidáta recenzenta: přesně `A`, jinak B (nejasné = přísnější). */
export const reviewRisk = (c) => (c.risk === 'A' ? 'A' : 'B');

/**
 * Základní model kandidáta před eskalací.
 * - implementator: `forbidden` (opusOnlyTouches, #999/#1127) nebo `touches` zasahují opusPaths → opus; jinak hlavička `model: opus` s `modelReason`
 *   (rozhodl Chat, #1127) → opus; jinak sonnet (i hlavička opus bez modelReason / haiku — #887 KROK 3).
 *   Routine to přijme přes `claim --day <model> N` díky limits.day.dispatchedRoutineModels (#938 řez 3).
 * - recenzent (#1017): riziko A → sonnet. Riziko B → sonnet jen když `reviewOpus === false` (review-model.mjs, nic nejasného),
 * bez značky `recenzent-wait:opus` (`forceOpus`), bez kódu veta (`kod`, podpis = Opus) a Routine `recenzent-b-sonnet` (druh recenzent, sonnet, riziko B) je zapnutá; jinak opus.
 * - opravar: `forbidden` (pr.files / touches z Refs v opusOnlyTouches, #1097/#1127), opusPaths, štítek opravar-1 (druhý pokus) nebo hotfix → opus,
 *   jinak `docsOnly` (všechny soubory třídy docs, gate-risk) → haiku, jinak sonnet.
 * - recenzent riziko A: `docsOnly` → haiku, jinak sonnet.
 * - chat, `tell` (T238): only a message for a person about a stopped change -> the model of `tellModel` (opus, else an enabled sonnet).
 * - chat (MODEL-USPORA-1): necitlivá PR (`sensitive === false`) + zapnutá Routine chat/sonnet → sonnet; jinak opus (vč. DEN — STOP).
 * - dorovnani: haiku.
 * Haiku (SAMOCHOD-6 #1128) jen se zapnutou Routine `<druh>/haiku` (routineFor s rizikem); chybí cfg nebo Routine → sonnet jako dřív (nic se nezasekne).
 */
/**
 * POUCENI(#1128): Haiku jen tam, kde výstup hlídají kontroly — Dorovnání a PR čistě dokumentační (gate-risk docs);
 * vypnutá / chybějící Routine Haiku = dnešní Sonnet, jinak by kandidát stál („Routine není“). Test: haiku-routing.test.mjs.
 */
// T2l2: the decisions below are made in TIERS (small = cheap mechanical, medium = default, large = the expensive one); the concrete model of a tier is project data (`dispatch.models`, defaults haiku / sonnet / opus).
export const modelsOf = (cfg, wq) => cfg?.models ?? wq?.modelTiers ?? DEFAULT_MODELS;
const smallOr = (c, cfg, fallback, M) => (cfg && routineFor(c.druh, M.small, cfg, { risk: reviewRisk(c) }) !== null ? M.small : fallback);

/**
 * T238 (#1536): the model of the Chat watch that writes the message for a person about a stopped change (T236): the large one when the project has it switched on, else the medium one;
 * null = no watch at all, the message is written without an AI (core/ops/stopped-message.mjs). A message decides nothing; every decision about risk B keeps the rule of `baseModel`.
 */
export function tellModel(cfg, wq = null) {
  const M = modelsOf(cfg, wq);
  return [M.large, M.medium].find((m) => routineFor('chat', m, cfg) !== null) ?? null;
}

export function baseModel(c, { paths, wq = null, cfg = null } = {}) {
  const M = modelsOf(cfg, wq);
  if (c.druh === 'implementator') {
    const table = wq?.limits?.day?.dispatchedRoutineModels;
    if (!table) return null; // bez tabulky by Routine číslo odmítla (fail closed)
    // #999: cesty jen pro Opus vždy Opus (přednost před opusPaths i hlavičkou); escalate jde jen nahoru, nad Opusem null.
    const header = canonicalModel(c.headerModel, M).toLowerCase(); // a tier or an old model name in the header
    const byHeader = header === M.large && String(c.headerModelReason ?? '').trim() !== '';
    const model = c.forbidden || touchesNeedOpus(c.touches, paths) || byHeader ? M.large : M.medium;
    return (table[model] ?? []).includes(header) ? model : null;
  }
  if (c.druh === 'recenzent') {
    if (reviewRisk(c) === 'A') return c.docsOnly === true ? smallOr(c, cfg, M.medium, M) : M.medium;
    const sonnetOk = c.reviewOpus === false && c.forceOpus !== true && c.kod !== true && cfg && routineFor('recenzent', M.medium, cfg, { risk: 'B' }) !== null;
    return sonnetOk ? M.medium : M.large;
  }
  // #1097: bez Opusu by gateByStage kandidáta s `forbidden` zahodil v každém stupni (Sonnet) — PR s package.json apod. by stálo navždy.
  if (c.druh === 'opravar') {
    if (c.forbidden || c.secondAttempt || c.hotfix || filesNeedOpus(c.files, paths)) return M.large;
    // POUCENI(#1221): Haiku Opravář jen u rizika A; kandidát bez `risk` = B = Sonnet. Test: haiku-routing.test.mjs.
    return c.docsOnly === true && reviewRisk(c) === 'A' ? smallOr(c, cfg, M.medium, M) : M.medium;
  }
  // SAMOCHOD-9: recenze rizika B = Opus (#1127); MODEL-USPORA-1: Sonnet jen u necitlivých PR (`sensitive === false`) a se zapnutou Routine chat/sonnet.
  if (c.druh === 'chat' && c.tell === true) return (cfg && tellModel(cfg, wq)) ?? M.large;
  if (c.druh === 'chat') return c.sensitive === false && cfg && routineFor('chat', M.medium, cfg) !== null ? M.medium : M.large;
  if (c.druh === 'revize') return M.medium; // DLUH-105 (#1222)
  if (c.druh === 'zadavatel') return M.medium; // T10h (#281): turning an idea into tasks is Sonnet work; the tasks themselves carry the model rule
  if (c.druh === 'dorovnani') return smallOr(c, cfg, M.medium, M);
  return null;
}
