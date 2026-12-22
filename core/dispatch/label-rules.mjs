// Ported from <upstream> scripts/ops/lib/dispatch-label.mjs @ 8de3c4039e59f2457559709d3d91b41a889656c7 (UPSTREAM.md), split in three files (350 lines per file); port changes (T2l2) are listed in docs/rozhodnuti/T2l2-vyber-prace.md
// Port change (T2l2): the owner (OWNER_LOGIN upstream) = `actors` (trust.actors; empty = nobody = no label is ever given); the project paths (human gates, model-only paths, rule files, the canary) are data (`dispatch.label`, `labelRulesOf`).
// label-rules.mjs — which files keep the label `ready-to-ship` with the owner (human gates), which only need a stronger model, and the factory canary. Data driven (dispatch.label).
import { globToRegExp } from '#core/merge/conflict-allowlist.mjs';
import { opusOnlyPatterns } from '#core/queue/issue-repo-check.mjs';
import { loadWorkQueue } from '#core/queue/prompt-issue.mjs';
import { labelsOf } from './work-shared.mjs';
import { DEFAULT_OWNER_NAME } from './owner-names.mjs';

const list = (a, what) => { if (a === undefined) return []; if (!Array.isArray(a) || !a.every((s) => typeof s === 'string' && s !== '')) throw new Error(`dispatch config: label.${what} musí být seznam řetězců`); return a; };

/**
 * Compiled rules of the project (`dispatch.label`): `humanPatterns` (globs only the owner may label: IAM, approvals, secrets, signing, ...), `modelOnlyPatterns` (opusOnly paths that merely need a stronger model),
 * `ruleFiles` (files of the labelling rules themselves - never labelled by the Dispatcher), optional `canary` { label, file, author, refs, lineRe, branchRe }. Invalid = exception (fail closed); absent = no human gates,
 * no model-only paths (so EVERY opusOnly path blocks the label) and no canary.
 */
export function labelRulesOf(raw) {
  const r = raw ?? {};
  const humanPatterns = list(r.humanPatterns, 'humanPatterns');
  const modelOnlyPatterns = list(r.modelOnlyPatterns, 'modelOnlyPatterns');
  let canary = null;
  if (r.canary !== undefined) {
    const c = r.canary;
    if (!c || typeof c !== 'object' || ![c.label, c.file, c.author, c.lineRe, c.branchRe].every((s) => typeof s === 'string' && s !== '') || !Number.isInteger(c.refs) || c.refs <= 0) throw new Error('dispatch config: label.canary = { label, file, author, refs, lineRe, branchRe }');
    try { canary = { label: c.label, file: c.file, author: c.author, refs: c.refs, lineRe: new RegExp(c.lineRe), branchRe: new RegExp(c.branchRe) }; } catch { throw new Error('dispatch config: label.canary.lineRe / branchRe není regulární výraz'); }
  }
  return Object.freeze({ humanPatterns, modelOnlyPatterns, ruleFiles: list(r.ruleFiles, 'ruleFiles'), humanRes: humanPatterns.map((g) => globToRegExp(g)), modelOnlyRes: modelOnlyPatterns.map((g) => globToRegExp(g)), canary });
}
export const DEFAULT_LABEL_RULES = labelRulesOf({});

/** `limits.day.opusOnlyTouches` of the work queue (a backup of forbiddenTouches, #1127); unreadable = null (fail closed → no label). */
export function defaultOpusOnly(load = loadWorkQueue) {
  try { return opusOnlyPatterns(load()); } catch { return null; }
}

export const modelOnlyPath = (f, rules = DEFAULT_LABEL_RULES) => rules.modelOnlyRes.some((re) => re.test(String(f)));
/** A file on a human gate (only the owner labels)? */
export const humanGatePath = (f, rules = DEFAULT_LABEL_RULES) => rules.humanRes.some((re) => re.test(String(f)));

/**
 * Proč soubory PR brání štítku Recenzenta B / Dispečera (prázdné = nebrání). Stejné pravidlo čte recenzent.md KROK 2.
 * POUCENI(#1149): změny Teamwain (.claude/** mimo settings, .husky/**) štítkuje Recenzent B / Dispečer po chat-ok na přesné hlavě; klepnutí vlastníka
 * (riskB.requireTap) zůstává. Bez štítku dál: lidské brány (HUMAN_LABEL_PATTERNS), pravidla štítkování (LABEL_RULE_FILES), nečitelný opusOnlyTouches.
 */
export function factoryLabelProblems(files, opusOnly, rules = DEFAULT_LABEL_RULES, owner = DEFAULT_OWNER_NAME) { // T2l4: the owner's shown name is data (owner-names.mjs)
  const p = [];
  const list = (files ?? []).map(String);
  const self = list.filter((f) => rules.ruleFiles.includes(f));
  if (self.length > 0) p.push(`mění pravidla štítkování (${self.join(', ')}) — štítkuje ${owner}`);
  if (!Array.isArray(opusOnly) || opusOnly.length === 0) return [...p, `opusOnlyTouches nejde přečíst (fail closed) — štítkuje ${owner}`];
  // POUCENI(#1301): fail closed — překážka je lidská brána NEBO cokoli z opusOnlyTouches, co není výslovně jen „náročné na model“ (MODEL_ONLY_PATTERNS).
  const opusRes = opusOnly.map((g) => globToRegExp(g));
  const hits = list.filter((f) => humanGatePath(f, rules) || (opusRes.some((re) => re.test(f)) && !modelOnlyPath(f, rules)));
  if (hits.length > 0) p.push(`sahá na lidské brány nebo cesty mimo MODEL_ONLY_PATTERNS (IAM, schvalování, tajemství, podpis, CLAUDE.md: ${hits.slice(0, 3).join(', ')}) — štítkuje ${owner}`);
  return p;
}

// HLIDAC-TOKU-3A (#1559): the factory canary - a PR of the project's canary workflow gets a signature instead of the Chat mark. The canary is project data (`dispatch.label.canary`).
// POUCENI(#1559): podpis jen pro PŘESNÝ diff — jeden soubor kanárka `modified`, +1/−1 řádek ve formátu průletu, autor github-actions[bot] (Bot),
// větev canary/<YYYYMMDD-HH> z téhož repa; cokoli jiného = bez podpisu + alarm (stall-watch.mjs). Test: scripts/ops/__tests__/canary.test.mjs.
export const isCanary = (pr, rules = DEFAULT_LABEL_RULES) => rules.canary !== null && labelsOf(pr).includes(rules.canary.label);
/** Přidané a odebrané řádky patche jednoho souboru (bez hlaviček). */
export function patchLines(patch) {
  const add = [], del = [];
  for (const l of String(patch ?? '').replace(/\r\n?/g, '\n').split('\n')) {
    if (/^(@@|\+\+\+|---|\\)/.test(l)) continue;
    if (l.startsWith('+')) add.push(l.slice(1)); else if (l.startsWith('-')) del.push(l.slice(1));
  }
  return { add, del };
}
/** Fakta kanárka z GET /pulls/N a /pulls/N/files — jen odvozené hodnoty, patch ani název větve se neukládají (POUCENI(#1017)). */
export function canaryFacts(detail, files, rules = DEFAULT_LABEL_RULES) {
  const re = rules.canary?.lineRe;
  const line = (f) => { const { add, del } = patchLines(f?.patch); return Boolean(re) && add.length === 1 && del.length === 1 && re.test(add[0]) && re.test(del[0]); };
  return { author: detail?.user?.login, authorType: detail?.user?.type, refOk: Boolean(rules.canary) && rules.canary.branchRe.test(String(detail?.head?.ref ?? '')), repoFull: detail?.head?.repo?.full_name,
    files: (Array.isArray(files) ? files : []).map((f) => ({ filename: f?.filename, status: f?.status, additions: f?.additions, deletions: f?.deletions, previous_filename: f?.previous_filename, lineOk: line(f) })) };
}
/** Proč PR NENÍ platný kanárek (prázdné = je). Chybí / chyba faktů = problém (fail closed); `pr.files` ze snímku musí sedět taky. */
export function canaryProblems(pr, { repo, rules = DEFAULT_LABEL_RULES } = {}) {
  const c = pr?.canary;
  const k = rules.canary;
  if (!k || !c || c.error) return ['fakta kanárka nejde načíst'];
  const p = [], files = Array.isArray(c.files) ? c.files : [], f = files[0];
  if (c.author !== k.author || c.authorType !== 'Bot') p.push('autor není workflow kanárka');
  if (c.refOk !== true) p.push('větev není canary/<datum-hh>');
  if (!repo || c.repoFull !== repo) p.push('větev z jiného repa');
  if (files.length !== 1 || !Array.isArray(pr.files) || pr.files.length !== 1 || pr.files[0] !== k.file) p.push('diff není přesně jeden soubor kanárka');
  if (!f || f.filename !== k.file || f.previous_filename) p.push('soubor není kanárek (nebo přejmenování)');
  else if (f.status !== 'modified') p.push('stav souboru není modified');
  if (f && (f.additions !== 1 || f.deletions !== 1)) p.push('změna není přesně jeden řádek');
  if (f && f.lineOk !== true) p.push('řádek mimo formát průletu');
  return p;
}
