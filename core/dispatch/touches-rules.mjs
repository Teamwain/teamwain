// Ported from <upstream> scripts/ops/lib/touches-rules.mjs @ 8de3c4039e59f2457559709d3d91b41a889656c7 (UPSTREAM.md); port changes (T2l1b) are listed in docs/rozhodnuti/T2l1b-model-tokeny.md
// touches-rules.mjs — TOUCHES-PASTI-1 (#1649): two `touches` traps the issue validator catches before a session starts.
// PURE functions (no network); only loadTrustClosure reads the release-train data file of the project. The issue body is untrusted text:
// it is only matched by regexes, never executed, and no file is read based on a path taken from it.
//
// FAIL CLOSED: an unreadable or invalid trustClosure is an error, never a silent pass.
// Port change: the project paths are data. Trap 1 needs `rules = { newModulePattern, trainFiles }` (the project's `dispatch.touchesRules`);
// without it trap 1 is off (a project without a trust closure has nothing to guard). An invalid pattern is an error (fail closed).

import { loadProjectFile, projectRoot } from '#core/config/index.mjs';
import { globToRegExp } from '#core/merge/conflict-allowlist.mjs';

/** `riskB.trustClosure` of the project's release-train file (files.releaseTrain); unreadable / not a list of strings = null (callers treat null as an error). */
export function loadTrustClosure(root = projectRoot()) {
  try {
    const list = loadProjectFile('releaseTrain', root)?.riskB?.trustClosure;
    return Array.isArray(list) && list.length > 0 && list.every((s) => typeof s === 'string' && s !== '') ? list : null;
  } catch { return null; }
}

/** Valid `touchesRules`: { newModuleRe: RegExp, trainFiles: string[] }; absent = null (trap 1 off); present but invalid = { error }. */
export function touchesRulesOf(rules) {
  if (rules === undefined || rules === null) return null;
  const files = rules.trainFiles;
  if (typeof rules.newModulePattern !== 'string' || !Array.isArray(files) || files.length === 0 || !files.every((f) => typeof f === 'string' && f !== '')) return { error: 'touchesRules: newModulePattern (regex) and trainFiles (non-empty list of paths) are required' };
  try { return { newModuleRe: new RegExp(rules.newModulePattern), trainFiles: files }; } catch { return { error: 'touchesRules.newModulePattern is not a regular expression' }; }
}

const normalize = (s) => String(s ?? '').replace(/\r\n?/g, '\n');
const clean = (t) => String(t).replace(/^\+/, '');
const isGlob = (t) => /[*?]/.test(t);
const covers = (entry, file) => (isGlob(entry) ? globToRegExp(entry).test(file) : entry === file);

/** Body without the first HTML comment (the `prompt-meta` header block). */
function bodyWithoutHeader(body) {
  const text = normalize(body);
  const open = text.indexOf('<!--');
  if (open === -1) return text;
  const close = text.indexOf('-->', open);
  return close === -1 ? text.slice(0, open) : text.slice(0, open) + text.slice(close + 3);
}

/** Header fields → touches list with `+` on new files (the form the issue author wrote). */
export function markedTouches(meta) {
  const added = new Set(meta?.newFiles ?? []);
  return (meta?.touches ?? []).map((t) => (added.has(t) ? `+${t}` : t));
}

/** Exception line `trust-closure: ne — <reason of at least 3 words>` (fixed shape, outside the header). */
export function trustClosureOptOut(body) {
  for (const line of bodyWithoutHeader(body).split('\n')) {
    const m = /^\s*(?:[-*]\s+)?trust-closure:\s*ne\s+—\s+(.+?)\s*$/.exec(line);
    if (m && m[1].split(/\s+/).filter((w) => /[\p{L}\p{N}]/u.test(w)).length >= 3) return true;
  }
  return false;
}

/**
 * Trap 1 (#1594, #1640): touches edits a file from riskB.trustClosure AND adds a new module matching `rules.newModulePattern` (outside __tests__/),
 * but has none of `rules.trainFiles` → the new module will need to join trustClosure and the PR goes red.
 * @returns {string[]} errors (empty = ok)
 */
export function trustClosureErrors(touches, body, trustClosure = loadTrustClosure(), rules = null) {
  const r = touchesRulesOf(rules);
  if (r === null) return [];
  if (r.error) return [r.error];
  const list = (Array.isArray(touches) ? touches : []).map(String);
  const newModules = list.filter((t) => t.startsWith('+')).map(clean).filter((f) => r.newModuleRe.test(f) && !/(?:^|\/)__tests__\//.test(f));
  if (newModules.length === 0) return [];
  if (!Array.isArray(trustClosure)) return ['riskB.trustClosure of the release-train file is unreadable — the new-module check cannot run (fail closed)'];
  const edited = list.filter((t) => !t.startsWith('+'));
  const hits = trustClosure.filter((f) => edited.some((e) => covers(e, f)));
  if (hits.length === 0 || list.some((t) => r.trainFiles.includes(clean(t))) || trustClosureOptOut(body)) return [];
  return [`nový modul ${newModules.join(', ')} vedle souboru z riskB.trustClosure (${hits.slice(0, 3).join(', ')}): přidejte do touches ${r.trainFiles.join(' + ')}, nebo řádek \`trust-closure: ne — <důvod>\` v těle`];
}

/**
 * Trap 2 (#1571): every wiring-register path `docs/platform/zapojeni/Z-<ID>.md` mentioned in the body (outside the header) must be in touches.
 * @returns {string[]} errors (empty = ok)
 */
export function zapojeniErrors(touches, body) {
  const entries = (Array.isArray(touches) ? touches : []).map(clean);
  const found = new Set(bodyWithoutHeader(body).match(/(?<![\w./-])docs\/platform\/zapojeni\/Z-[A-Za-z0-9_-]+\.md(?![\w.-])/g) ?? []);
  return [...found].filter((f) => !entries.some((e) => covers(e, f))).map((f) => `řádek registru ${f} chybí v touches (#1571)`);
}

/** Both traps for a parsed header + full body (called from validateIssue). */
export function touchesRuleErrors(meta, body, trustClosure = loadTrustClosure(), rules = null) {
  const touches = markedTouches(meta);
  return [...trustClosureErrors(touches, body, trustClosure, rules), ...zapojeniErrors(touches, body)];
}
