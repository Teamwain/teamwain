// Ported from <upstream> scripts/ops/lib/prompt-issue.mjs @ f10df66ff0732660f2eca10cd23e7910af356701 (UPSTREAM.md)
// scripts/ops/lib/prompt-issue.mjs — P2 FRONTA-RIZIKO: hlavička `prompt-meta`, validace issue, „je spustitelné“ a řazení fronty.
// ČISTÉ funkce (bez sítě); jen loadWorkQueue čte deploy/work-queue.json. Všechny konstanty (povolené hodnoty, sekce, limity,
// noční směna) jsou v tom souboru, nic natvrdo.
//
// 🔴 FAIL CLOSED: neplatná hlavička, chybějící `touches`, neznámý čas, cokoli nejasného = issue NENÍ spustitelné.

import { CONFIG_FILE, loadProjectConfig, loadProjectFile, projectRoot } from '#core/config/index.mjs';
import { existsSync } from 'node:fs';
import { join } from 'node:path';
import { isSafeGlob, touchesCollide } from '#core/risk/risk.mjs';
import { globToRegExp } from '#core/merge/conflict-allowlist.mjs';
import { canonicalModel, modelTiersOf } from '#core/dispatch/model-tier.mjs';
import { loadTrustClosure, touchesRuleErrors } from '#core/dispatch/touches-rules.mjs';
import { LEGACY_LANGUAGE, translator } from '#core/i18n/index.mjs';
import { BUDGET_PCT_RANGE } from '#core/dispatch/usage-ledger.mjs';
import { headingVariants, markPattern } from '#core/protocol/tokens.mjs';
import { FIRST_VERSION_BUDGET_MINUTES, FIRST_VERSION_MARK } from '#core/human/constants.mjs';

/** Štítky release trainu (`labels` v deploy/release-train.json) — odtud je štítek „oprava produkce“ (hotfix). */
export function loadReleaseLabels(root = projectRoot()) {
  const labels = loadProjectFile('releaseTrain', root).labels;
  if (!labels || typeof labels !== 'object') throw new Error('release-train.json: chybí labels');
  return labels;
}

export function loadWorkQueue(root = projectRoot()) {
  const cfg = loadProjectFile('workQueue', root);
  validateWorkQueue(cfg);
  cfg.modelTiers = modelTiersOf(root); // T2l2: tier → model name of the project (dispatch.models), defaults small=haiku, medium=sonnet, large=opus
  return cfg;
}

/** Konfigurace musí mít všechno, co kód čte; jinak chyba hned při načtení (ne v půlce zpracování). */
export function validateWorkQueue(cfg) {
  const need = (cond, msg) => { if (!cond) throw new Error(`work-queue.json: ${msg}`); };
  const strs = (a) => Array.isArray(a) && a.length > 0 && a.every((s) => typeof s === 'string' && s !== '');
  need(cfg?.schemaVersion === 1, 'schemaVersion musí být 1');
  need(typeof cfg.timezone === 'string' && cfg.timezone !== '', 'chybí timezone');
  need(typeof cfg.labels?.prompt === 'string' && cfg.labels.state && typeof cfg.labels.needsChanges === 'string', 'chybí labels.prompt / state / needsChanges');
  for (const k of ['navrh', 'pripraveno', 'bezi', 'review', 'slouceno', 'blokovano']) need(typeof cfg.labels.state[k] === 'string', `chybí labels.state.${k}`);
  const m = cfg.meta;
  need(m && typeof m.version === 'string' && strs(m.required) && Array.isArray(m.optional) && Array.isArray(m.listFields), 'chybí meta.version / required / optional / listFields');
  need(strs(m.values?.model) && Array.isArray(m.values?.priority) && strs(m.values?.risk) && strs(m.values?.window), 'chybí meta.values');
  need(Number.isInteger(m.budget?.min) && Number.isInteger(m.budget?.max), 'chybí meta.budget.min / max');
  // Review of PR #58: upstream had these as constants; from config a list field must also be in listFields, else `removes` is a string
  // and the repo check would iterate its characters.
  if (Array.isArray(m.optional) && m.optional.includes('removes')) need(Array.isArray(m.listFields) && m.listFields.includes('removes'), 'meta.optional má removes, ale meta.listFields ne');
  const day = cfg.limits?.day;
  if (day?.opusOnlyTouches !== undefined) need(strs(day.opusOnlyTouches), 'limits.day.opusOnlyTouches musí být seznam řetězců');
  if (day?.dispatchedRoutineModels !== undefined) need(day.dispatchedRoutineModels && typeof day.dispatchedRoutineModels === 'object' && Object.values(day.dispatchedRoutineModels).every(strs), 'limits.day.dispatchedRoutineModels musí být objekt seznamů řetězců');
  need(typeof m.deadlineFormat === 'string', 'chybí meta.deadlineFormat');
  need(Array.isArray(m.rules?.modelRequiresReason), 'meta.rules.modelRequiresReason není seznam');
  need(strs(cfg.sections?.required) && typeof cfg.sections.modelLine === 'string', 'chybí sections.required / modelLine');
  need(strs(cfg.priorityOrder?.order), 'chybí priorityOrder.order');
  const pm = cfg.priorityOrder.match;
  need(typeof pm?.['oprava-produkce']?.releaseTrainLabel === 'string' && pm['oprava-produkce'].releaseTrainLabel !== '', 'chybí priorityOrder.match.oprava-produkce.releaseTrainLabel');
  need(typeof pm?.c8?.labelPattern === 'string', 'chybí priorityOrder.match.c8.labelPattern');
  try { new RegExp(pm.c8.labelPattern, 'i'); } catch { need(false, 'priorityOrder.match.c8.labelPattern není platný regulární výraz'); }
  const l = cfg.limits;
  need(Number.isInteger(l?.maxParallelSessions) && Number.isInteger(l.opravarMaxRunsPerIssue) && Number.isInteger(l.budgetMaxMinutes), 'chybí limits');
  need(/^\d\d:\d\d$/.test(l.night?.start ?? '') && /^\d\d:\d\d$/.test(l.night?.lastStart ?? '') && strs(l.night?.models) && strs(l.night?.risks) && Number.isInteger(l.night?.maxIssues), 'chybí limits.night');
  const V = l.day?.reviewByValidator; // #999: chybí = brána vypnutá; je-li zadaná, musí být úplná (jinak výjimka = nic se nespustí)
  need(V === undefined || (V !== null && typeof V === 'object' && typeof V.enabled === 'boolean' && typeof V.label === 'string' && V.label !== '' && typeof V.labelActor === 'string' && V.labelActor !== '' && Number.isInteger(V.toleranceSec) && V.toleranceSec >= 0), 'limits.day.reviewByValidator: enabled (bool), label, labelActor, toleranceSec (celé ≥ 0)');
  need(typeof cfg.review?.commentHeading === 'string' && strs(cfg.review?.checks), 'chybí review.commentHeading / checks');
  need(typeof cfg.startPhrase === 'string' && cfg.startPhrase.includes('{n}'), 'startPhrase musí obsahovat {n}');
  const rc = cfg.repoCheck;
  need(typeof rc?.newFileMarker === 'string' && rc.newFileMarker.length === 1, 'chybí repoCheck.newFileMarker (jeden znak)');
  need(strs(rc.haikuForbiddenTouches) && strs(rc.security?.paths) && strs(rc.security.codeFileExtensions) && strs(rc.security.codePatterns), 'chybí repoCheck.haikuForbiddenTouches / security');
  need(typeof rc.security.criteriaHeading === 'string' && typeof rc.security.criteriaPattern === 'string' && typeof rc.masterCommitPattern === 'string', 'chybí repoCheck.security.criteriaHeading / criteriaPattern / masterCommitPattern');
  const ns = cfg.nightShift;
  need(strs(ns?.authorAssociations) && strs([ns?.reviewHeading, ns?.reservationHeading, ns?.noteHeading]) && /^\d\d:\d\d$/.test(ns?.summary?.at ?? '') && Number.isInteger(ns?.summary?.toleranceMin), 'chybí nightShift.authorAssociations / reviewHeading / reservationHeading / noteHeading / summary.at / summary.toleranceMin');
  try { for (const re of [rc.masterCommitPattern, rc.security.criteriaPattern, ...rc.security.codePatterns]) new RegExp(re, 'i'); } catch { need(false, 'repoCheck: neplatný regulární výraz'); }
}

const normalize = (s) => String(s ?? '').replace(/\r\n?/g, '\n');
// T23c (#431): `budgetPct` is built in (no change of old work-queue.json files needed): the limit of the task in % of the weekly limit, validated by validateMeta.
const knownFields = (cfg) => new Set([...cfg.meta.required, ...cfg.meta.optional, 'budgetPct']);

/**
 * První HTML komentář v těle `<!-- prompt-meta v1 … -->` → { meta, errors }. Řádky `pole: hodnota`;
 * `depends` / `touches` / `shared` jsou seznamy oddělené čárkou (prázdné = []; v `touches` značí `+cesta` nový soubor); `priority` a `budget` se převedou na číslo.
 */
export function parseMeta(body, config = loadWorkQueue(), lang = LEGACY_LANGUAGE) {
  const text = normalize(body);
  const errors = [];
  const T = translator(lang);
  const open = text.indexOf('<!--');
  if (open === -1) return { meta: null, errors: [T('queue.parse.noHeader')] };
  const close = text.indexOf('-->', open);
  if (close === -1) return { meta: null, errors: [T('queue.parse.notClosed')] };
  const lines = text.slice(open + 4, close).split('\n');
  const first = /^\s*prompt-meta\s+(\S+)\s*$/.exec(lines[0]);
  if (!first) return { meta: null, errors: [T('queue.parse.notPromptMeta')] };
  if (first[1] !== config.meta.version) errors.push(T('queue.parse.version', { found: first[1], expected: config.meta.version }));
  const known = knownFields(config);
  const meta = {};
  for (const raw of lines.slice(1)) {
    const line = raw.trim();
    if (line === '') continue;
    const m = /^([A-Za-z][A-Za-z0-9]*)\s*:\s*(.*)$/.exec(line);
    if (!m) { errors.push(T('queue.parse.badLine', { line: line.slice(0, 60) })); continue; }
    const [, key, value] = m;
    if (!known.has(key)) { errors.push(T('queue.parse.unknownField', { key })); continue; }
    if (Object.prototype.hasOwnProperty.call(meta, key)) { errors.push(T('queue.parse.duplicate', { key })); continue; }
    const v = value.trim();
    if (key === 'touches') {
      // Značka nového souboru (`+cesta`): do touches jde cesta bez značky, seznam nových souborů je v meta.newFiles.
      const marker = config.repoCheck.newFileMarker;
      const items = v === '' ? [] : v.split(',').map((x) => x.trim()).filter(Boolean);
      meta.touches = items.map((x) => (x.startsWith(marker) ? x.slice(marker.length) : x));
      meta.newFiles = items.filter((x) => x.startsWith(marker)).map((x) => x.slice(marker.length));
    } else if (config.meta.listFields.includes(key)) meta[key] = v === '' ? [] : v.split(',').map((x) => x.trim()).filter(Boolean);
    else if (key === 'priority' || key === 'budget' || key === 'budgetPct') meta[key] = /^\d+$/.test(v) ? Number(v) : v;
    else if (key === 'model') meta[key] = canonicalModel(v, config.modelTiers); // T2l2: a tier (small|medium|large) resolves to the project's model; an old name stays
    else meta[key] = v;
  }
  return { meta, errors };
}

/** Hodnoty a pravidla hlavičky → seznam chyb (prázdný = platné). */
export function validateMeta(meta, config = loadWorkQueue(), lang = LEGACY_LANGUAGE, { firstVersion = false } = {}) {
  const errors = [];
  const m = config.meta;
  const T = translator(lang); // T7q: the texts for people come from the catalog `queue` (cs = today's literals)
  if (!meta) return [T('queue.meta.missing')];
  for (const k of m.required) if (!Object.prototype.hasOwnProperty.call(meta, k)) errors.push(T('queue.meta.requiredField', { field: k }));
  if (meta.label !== undefined && String(meta.label) === '') errors.push(T('queue.meta.labelEmpty'));
  if (meta.model !== undefined && !m.values.model.includes(String(meta.model).toLowerCase())) errors.push(T('queue.meta.modelNotAllowed', { value: meta.model, allowed: m.values.model.join('|') }));
  if (meta.priority !== undefined && !m.values.priority.includes(meta.priority)) errors.push(T('queue.meta.priorityNotAllowed', { value: meta.priority, allowed: m.values.priority.join('|') }));
  if (meta.risk !== undefined && !m.values.risk.includes(meta.risk)) errors.push(T('queue.meta.riskNotAllowed', { value: meta.risk, allowed: m.values.risk.join('|') }));
  if (meta.window !== undefined && !m.values.window.includes(meta.window)) errors.push(T('queue.meta.windowNotAllowed', { value: meta.window, allowed: m.values.window.join('|') }));
  if (meta.deadline !== undefined) {
    const d = /^(\d{4})-(\d{2})-(\d{2})$/.exec(meta.deadline);
    const ok = d && new Date(Date.UTC(+d[1], +d[2] - 1, +d[3])).toISOString().slice(0, 10) === meta.deadline;
    if (!ok) errors.push(T('queue.meta.deadlineNotDate', { value: meta.deadline, format: m.deadlineFormat }));
  }
  if (meta.budget !== undefined) {
    const max = firstVersion ? FIRST_VERSION_BUDGET_MINUTES : Math.min(m.budget.max, config.limits.budgetMaxMinutes);
    if (!Number.isInteger(meta.budget) || meta.budget < m.budget.min || meta.budget > max) errors.push(T('queue.meta.budgetRange', { value: meta.budget, min: m.budget.min, max }));
  }
  if (meta.budgetPct !== undefined && !(Number.isInteger(meta.budgetPct) && meta.budgetPct >= BUDGET_PCT_RANGE.min && meta.budgetPct <= BUDGET_PCT_RANGE.max)) {
    errors.push(T('dispatch.budget.metaRange', { value: meta.budgetPct, min: BUDGET_PCT_RANGE.min, max: BUDGET_PCT_RANGE.max }));
  }
  for (const k of ['touches', 'shared']) {
    for (const p of meta[k] ?? []) if (!isSafeGlob(p)) errors.push(T('queue.meta.pathNotRelative', { field: k, path: p }));
  }
  for (const d of meta.depends ?? []) if (!/^#?[1-9]\d{0,6}$/.test(d)) errors.push(T('queue.meta.dependsNotNumber', { value: d }));
  if (meta.model !== undefined && (m.rules?.modelRequiresReason ?? []).includes(String(meta.model).toLowerCase()) && !String(meta.modelReason ?? '').trim()) {
    errors.push(T('queue.meta.modelNeedsReason', { value: meta.model }));
  }
  return errors;
}

/** Řádky těla mimo bloky ```. */
function proseLines(body) {
  const out = [];
  let fenced = false;
  for (const line of normalize(body).split('\n')) {
    if (/^\s*(```|~~~)/.test(line)) { fenced = !fenced; continue; }
    if (!fenced) out.push(line);
  }
  return out;
}

/** Model z řádku `MODEL: Sonnet (…)` → malými písmeny, nebo null. */
export function modelFromBody(body, config = loadWorkQueue()) {
  const esc = config.sections.modelLine.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  // Povolená tučná/podtržená obalka (`**MODEL: Haiku 5.5**`, `**MODEL:** Haiku`) i chybějící mezera (`MODEL:Sonnet`).
  const start = new RegExp(`^\\s*(?:\\*\\*|__)?${esc}\\s*(?:\\*\\*|__)?\\s*`);
  const line = proseLines(body).find((l) => start.test(l));
  if (!line) return null;
  const m = /^([A-Za-z]+)/.exec(line.replace(start, ''));
  return m ? m[1].toLowerCase() : '';
}

/** `touchesRules` of the project's dispatch data (files.dispatch); no dispatch file = null (trap 1 off). An unreadable file is NOT swallowed (fail closed). */
function projectTouchesRules(root = projectRoot()) {
  if (!existsSync(join(root, CONFIG_FILE))) return null; // no project at all (a unit test with an explicit config): nothing to read
  if (!loadProjectConfig(root).files.dispatch) return null;
  return loadProjectFile('dispatch', root)?.touchesRules ?? null;
}

/**
 * OPRAVAR-K-CHATU-1: paths from the `mimo-touches:` line of the Opravář REPORT (label needs-chat). The text is untrusted data: a path passes only the regex, `isSafeGlob`
 * and existence (`exists`: in the PR or on the default branch); max 20. No valid path = [] (fail closed). Port change: the default `exists` reads the project root.
 */
export function mimoTouchesOf(text, exists = (f) => existsSync(join(projectRoot(), f))) {
  const m = new RegExp(`^(?:-\\s*)?(?:${markPattern('word.outsideTouches')})\\s*(.+)$`, 'm').exec(normalize(text)); // T7r: every language (`mimo-touches:` / `outside-touches:`)
  if (!m) return [];
  const raw = m[1].split(',').map((x) => x.trim().replace(/^`(.*)`$/, '$1'));
  return [...new Set(raw)].filter((f) => /^[\w.@-]+(?:\/[\w.@-]+)*\.[\w-]+$/.test(f) && isSafeGlob(f) && exists(f)).slice(0, 20);
}
const coveredBy = (f, entries) => entries.some((e) => (/[*?]/.test(e) ? globToRegExp(e).test(f) : f === e || f.startsWith(`${e.replace(/\/+$/, '')}/`)));

/**
 * POUCENI(#1543): "a fix outside touches" is decided by Chat (extends touches), not by the owner → label needs-chat. Resolved only when: the last Opravář REPORT with `mimo-touches:` (`report`),
 * the issue from Refs updated after it (`updated_at`), a newer `## RECENZE — oprav` (`fix`), and ALL paths of the REPORT are now covered by the issue's `touches`. Anything missing = needs-chat stays.
 */
export function needsChatResolved({ report, fix, issues = [], touches = [], files = [], exists = (f) => existsSync(join(projectRoot(), f)) } = {}) {
  const t = Date.parse(report?.created_at ?? '');
  if (!Number.isFinite(t) || !(Date.parse(fix?.created_at ?? '') > t)) return false;
  if (!issues.some((i) => Date.parse(i?.updated_at ?? '') > t)) return false;
  const paths = mimoTouchesOf(report.body, (f) => files.includes(f) || exists(f));
  const entries = (Array.isArray(touches) ? touches : []).map((x) => String(x).replace(/^\+/, ''));
  return paths.length > 0 && paths.every((f) => coveredBy(f, entries));
}

/** Celé issue → seznam chyb: hlavička, hodnoty, povinné sekce, řádek MODEL:, shoda modelu. */
export function validateIssue(body, config = loadWorkQueue(), { touchesRules = projectTouchesRules(), trustClosure, lang = LEGACY_LANGUAGE } = {}) {
  const { meta, errors } = parseMeta(body, config, lang);
  const out = [...errors];
  // POUCENI(#1640): a new module next to a riskB.trustClosure file without the release-train file, or a register row outside touches = red PR / scope return, caught only at review
  // → errors here, not warnings. T2l2: the rules are project data (dispatch.touchesRules); no rules = trap 1 off. Test: core/queue/__tests__/validate-touches-rules.test.mjs.
  if (meta) out.push(...validateMeta(meta, config, lang, { firstVersion: proseLines(body).includes(FIRST_VERSION_MARK) }), ...touchesRuleErrors(meta, body, trustClosure !== undefined ? trustClosure : touchesRules ? loadTrustClosure() : null, touchesRules));
  const lines = proseLines(body);
  // T7q: a required section is read through the registry (`headingVariants`): `## KONTEXT` and `## CONTEXT` are the same section, so a project with Czech sections (PM) and an English one both work.
  for (const h of config.sections.required) {
    const found = headingVariants(h).some((v) => lines.some((l) => l.startsWith(v) && !/^[\p{L}\p{N}]/u.test(l.slice(v.length))));
    if (!found) out.push(translator(lang)('queue.issue.missingSection', { heading: h }));
  }
  const bodyModel = modelFromBody(body, config) === null ? null : canonicalModel(modelFromBody(body, config), config.modelTiers).toLowerCase();
  const T = translator(lang);
  if (bodyModel === null) out.push(T('queue.issue.missingModelLine', { line: config.sections.modelLine }));
  else if (meta?.model !== undefined && bodyModel !== String(meta.model).toLowerCase()) out.push(T('queue.issue.modelMismatch', { meta: meta.model, line: config.sections.modelLine, body: bodyModel || T('queue.issue.emptyValue') }));
  return out;
}

// ── Spustitelnost ───────────────────────────────────────────────────────────────────────────────────────────────────────────

export const toMin = (hhmm) => Number(hhmm.slice(0, 2)) * 60 + Number(hhmm.slice(3));
const depNumber = (d) => Number(String(d).replace('#', ''));

/** Minuty od půlnoci v časovém pásmu z konfigurace, nebo null při neplatném čase. */
export function minutesInZone(now, timezone) {
  const d = now instanceof Date ? now : new Date(now);
  if (Number.isNaN(d.getTime())) return null;
  const parts = new Intl.DateTimeFormat('en-GB', { timeZone: timezone, hour: '2-digit', minute: '2-digit', hourCycle: 'h23' }).formatToParts(d);
  const h = Number(parts.find((p) => p.type === 'hour').value);
  const mi = Number(parts.find((p) => p.type === 'minute').value);
  return h * 60 + mi;
}

/** Je `now` v noční směně (od `start` do `lastStart` včetně; přes půlnoc, když `start` ≥ `lastStart`)? */
export function inNightWindow(now, config = loadWorkQueue()) {
  const t = minutesInZone(now, config.timezone);
  if (t === null) return false;
  const { start, lastStart } = config.limits.night;
  const [from, to] = [toMin(start), toMin(lastStart)];
  return from < to ? t >= from && t <= to : t >= from || t <= to;
}

/**
 * Smí se issue teď spustit? `issue` = { number, state?, labels: [jméno], body }.
 * `closedOrMerged` = Set čísel splněných závislostí (zavřeno jako completed, nebo štítek prompt:slouceno); `running` = [{ number, touches, shared? }] (issue se štítkem prompt:bezi);
 * `night` = true, když rozhoduje noční směna (jen A + povolené modely + před lastStart); `nightStarted` = kolik issue už noc spustila.
 * @returns { ok, reasons[] } — ok jen bez jediného důvodu.
 */
export function runnable(issue, { closedOrMerged = new Set(), running = [], now = new Date(), night = false, nightStarted = 0, lang = LEGACY_LANGUAGE } = {}, config = loadWorkQueue()) {
  const reasons = [];
  const T = translator(lang);
  try {
    const labels = new Set((issue?.labels ?? []).map((l) => (typeof l === 'string' ? l : l?.name)));
    const L = config.labels;
    if (issue?.state !== undefined && issue.state !== 'open') reasons.push(T('queue.run.notOpen', { state: issue.state }));
    if (!labels.has(L.prompt)) reasons.push(T('queue.run.missingLabel', { label: L.prompt }));
    if (!labels.has(L.state.pripraveno)) reasons.push(T('queue.run.missingLabel', { label: L.state.pripraveno }));
    for (const s of ['bezi', 'blokovano']) if (labels.has(L.state[s])) reasons.push(T('queue.run.hasLabel', { label: L.state[s] }));

    const { meta, errors } = parseMeta(issue?.body, config);
    const invalid = validateIssue(issue?.body, config, { lang });
    if (invalid.length > 0) reasons.push(T('queue.run.invalid', { problems: invalid.join('; ') }));
    if (!meta || errors.length > 0) return { ok: false, reasons };

    for (const d of meta.depends ?? []) {
      const n = depNumber(d);
      if (!closedOrMerged.has(n)) reasons.push(T('queue.run.depUnmet', { n }));
    }

    if ((meta.touches ?? []).length === 0) reasons.push(T('queue.run.touchesEmpty'));
    else {
      for (const r of running) {
        if (r.number === issue.number) continue;
        const hits = touchesCollide(meta.touches, r.touches ?? [], { sharedA: meta.shared ?? [], sharedB: r.shared ?? [] });
        if (hits.length > 0) reasons.push(T('queue.run.overlap', { n: r.number, files: hits.slice(0, 3).join(', ') }));
        else if ((r.touches ?? []).length === 0) reasons.push(T('queue.run.runningNoTouches', { n: r.number }));
      }
    }
    if (running.filter((r) => r.number !== issue.number).length >= config.limits.maxParallelSessions) reasons.push(T('queue.run.maxParallel', { max: config.limits.maxParallelSessions }));

    if (night) {
      const N = config.limits.night;
      if (!N.risks.includes(meta.risk)) reasons.push(T('queue.run.nightRisk', { allowed: N.risks.join('/'), risk: meta.risk }));
      if (!N.models.includes(String(meta.model).toLowerCase())) reasons.push(T('queue.run.nightModel', { allowed: N.models.join('/'), model: meta.model }));
      if (!inNightWindow(now, config)) reasons.push(T('queue.run.nightWindow', { start: N.start, end: N.lastStart, tz: config.timezone }));
      if (nightStarted >= N.maxIssues) reasons.push(T('queue.run.nightCap', { max: N.maxIssues }));
    }
  } catch (err) {
    reasons.push(T('queue.run.error', { message: err?.message ?? err }));
  }
  return { ok: reasons.length === 0, reasons };
}

// ── Řazení fronty ───────────────────────────────────────────────────────────────────────────────────────────────────────────

/**
 * Třída priority: oprava-produkce → deadline → c8 → ostatni (jména a shody z deploy/work-queue.json).
 * Oprava produkce = GitHub štítek issue z deploy/release-train.json (`labels.<releaseTrainLabel>`), ne prefix labelu z hlavičky
 * (ten koliduje s čísly balíků P0x). C8 = label z hlavičky odpovídá `labelPattern` (např. `C8`, `C8-rez1`, ne `C80`).
 * `issueLabels` = jména štítků issue na GitHubu.
 */
export function priorityClass(meta, config = loadWorkQueue(), issueLabels = [], releaseLabels = loadReleaseLabels()) {
  const hotfix = releaseLabels[config.priorityOrder.match['oprava-produkce'].releaseTrainLabel];
  if (typeof hotfix === 'string' && hotfix !== '' && issueLabels.includes(hotfix)) return 'oprava-produkce';
  if (meta?.deadline) return 'deadline';
  if (new RegExp(config.priorityOrder.match.c8.labelPattern, 'i').test(String(meta?.label ?? ''))) return 'c8';
  return 'ostatni';
}

/** Seřadí položky `{ number, meta, labels? }` (`labels` = štítky issue na GitHubu): třída podle priorityOrder, pak deadline (dřívější první), pak priority 1–3, pak číslo issue. Neznámá třída jde na konec. */
export function sortQueue(items, config = loadWorkQueue(), releaseLabels = loadReleaseLabels()) {
  const order = config.priorityOrder.order;
  const rank = (c) => { const i = order.indexOf(c); return i === -1 ? order.length : i; };
  return [...items].sort((a, b) => {
    const ca = priorityClass(a.meta, config, a.labels ?? [], releaseLabels);
    const cb = priorityClass(b.meta, config, b.labels ?? [], releaseLabels);
    if (rank(ca) !== rank(cb)) return rank(ca) - rank(cb);
    if (ca === 'deadline' && a.meta.deadline !== b.meta.deadline) return a.meta.deadline < b.meta.deadline ? -1 : 1;
    const pa = Number.isInteger(a.meta?.priority) ? a.meta.priority : Infinity;
    const pb = Number.isInteger(b.meta?.priority) ? b.meta.priority : Infinity;
    if (pa !== pb) return pa - pb;
    return a.number - b.number;
  });
}
