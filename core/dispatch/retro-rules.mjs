// retro-rules.mjs — T20b (#459): when the same cause repeats in the same area, the factory PROPOSES a rule (an issue; it never changes anything itself).
// Input: the rows of the retro ledger (T20a, `readRetro`). Output: at most one `prompt:navrh` issue per cause+area and week, risk B (a human approves), text composed
// deterministically from the locale catalog by the cause (no LLM). State lives in GitHub (the issues carry a marker), so no new file and no new config key (`rules.maxLines` is optional).
import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs';
import { join, relative } from 'node:path';
import { t } from '#core/i18n/index.mjs';
import { RETRO_CAUSES, readRetro, retroLedgerPath } from './retro-ledger.mjs';

export const RULE_LABEL = 'teamwain:pravidlo';
/** A cause must repeat in the same area at least this many times (distinct tasks) within the window. */
export const RULE_MIN_REPEAT = 2;
export const RULE_WINDOW_DAYS = 14;
/** One proposal per cause+area and this many days (a closed or open one counts alike). */
export const RULE_COOLDOWN_DAYS = 7;
/** A proposal closed as `not_planned` is not repeated for the same cause+area for this many days. */
export const RULE_REJECT_DAYS = 30;
/** At most this many new proposals per tick (a flood guard; the rest waits for the next tick). */
export const RULE_MAX_PER_TICK = 3;
export const RULES_MAX_LINES = 400;
/** The size of a rule paragraph the proposal may add (the spec: <= 5 lines). */
export const RULE_ADD_LINES = 5;
export const RULES_DIR = '.claude/rules';
/** What the proposal changes, by cause: `rules` = a paragraph in `.claude/rules/<area>.md`, `template` = the task template, `touches` = a recommendation for `touches`. */
export const RULE_KINDS = Object.freeze({
  'stop-missing-info': 'template', 'stop-out-of-touches': 'touches', 'ci-failure': 'rules', 'review-rounds': 'rules', 'guessed-returned': 'template',
  'merge-conflict': 'touches', timeout: 'template', budget: 'template', 'slop-guard': 'rules', 'ui-tokens': 'rules',
});
const DAY = 86_400_000;
const MARK_RE = /<!--\s*retro-rule:\s*([a-z-]+)\s*\|\s*(\S+)\s*-->/u;
export const ruleMark = (cause, area) => `<!-- retro-rule: ${cause} | ${area} -->`;
const slug = (area) => String(area).replace(/[^A-Za-z0-9._-]+/g, '-').replace(/^-+|-+$/g, '') || 'unknown';

/**
 * Causes repeated in the same area: distinct tasks (issues) with the cause in the window, `n >= min`. `unknown` is never proposed (nothing to act on).
 * @returns {{ cause: string, area: string, n: number, issues: number[], prs: number[] }[]} sorted by n desc, then cause, then area
 */
export function findRepeats(rows, { now = new Date(), days = RULE_WINDOW_DAYS, min = RULE_MIN_REPEAT } = {}) {
  const from = now.getTime() - days * DAY;
  const groups = new Map();
  for (const r of Array.isArray(rows) ? rows : []) {
    const ts = Date.parse(r?.ts);
    if (!(ts >= from && ts <= now.getTime())) continue;
    for (const cause of r.causes ?? []) {
      if (cause === 'unknown' || !RETRO_CAUSES.includes(cause)) continue;
      const key = `${cause}\u0000${r.area}`;
      const g = groups.get(key) ?? { cause, area: r.area, issues: new Set(), prs: new Set() };
      g.issues.add(r.issue); if (Number.isInteger(r.pr)) g.prs.add(r.pr);
      groups.set(key, g);
    }
  }
  return [...groups.values()].filter((g) => g.issues.size >= min)
    .map((g) => ({ cause: g.cause, area: g.area, n: g.issues.size, issues: [...g.issues].sort((a, b) => a - b), prs: [...g.prs].sort((a, b) => a - b) }))
    .sort((a, b) => b.n - a.n || a.cause.localeCompare(b.cause) || a.area.localeCompare(b.area));
}

/** Lines of `.claude/rules/**.md` under `root`: `{ total, files: [{ path, lines }] }` (largest first); no directory = zero. Never follows symlinks, never throws. */
export function rulesStats(root) {
  const files = [];
  const walk = (dir) => {
    let names; try { names = readdirSync(dir); } catch { return; }
    for (const name of names.sort()) {
      const p = join(dir, name);
      let st; try { st = statSync(p, { throwIfNoEntry: false }); } catch { continue; }
      if (!st || st.isSymbolicLink?.()) continue;
      if (st.isDirectory()) walk(p);
      else if (name.endsWith('.md')) { try { files.push({ path: relative(root, p).split('\\').join('/'), lines: readFileSync(p, 'utf8').split('\n').length }); } catch { /* unreadable = not counted */ } }
    }
  };
  if (existsSync(join(root, RULES_DIR))) walk(join(root, RULES_DIR));
  return { total: files.reduce((s, f) => s + f.lines, 0), files: files.sort((a, b) => b.lines - a.lines || a.path.localeCompare(b.path)) };
}

const maxLinesOf = (cfg) => (Number.isInteger(cfg?.rules?.maxLines) && cfg.rules.maxLines > 0 ? cfg.rules.maxLines : RULES_MAX_LINES);

/** The path the proposal is about (shown in the body and used as `touches` of the new task). */
export function targetOf(finding) {
  const kind = RULE_KINDS[finding.cause];
  if (kind === 'rules') return `${RULES_DIR}/${slug(finding.area)}.md`;
  if (kind === 'template') return 'docs/templates/task.md';
  return finding.area === 'unknown' ? '**' : `${finding.area}/**`;
}

/** The issue (title + body + labels) of one finding; pure. `stats` = rulesStats() or null (unknown = no budget section). */
export function proposalFor(finding, { wq, cfg, stats = null, lang = 'en' } = {}) {
  const kind = RULE_KINDS[finding.cause];
  const max = maxLinesOf(cfg);
  const target = targetOf(finding);
  const over = stats ? Math.max(0, stats.total + (kind === 'rules' ? RULE_ADD_LINES : 0) - max) : 0;
  const refs = [...finding.issues.map((n) => `#${n}`), ...finding.prs.map((n) => `#${n}`)].join(', ');
  const shorten = over > 0
    ? `\n\n${t('dispatch.retroRules.shorten', { lines: stats.total, max, over, files: stats.files.slice(0, 3).map((f) => `${f.path} (${f.lines})`).join(', ') || '—' }, lang)}`
    : '';
  const touches = kind === 'rules' ? `+${target}` : target;
  const header = `<!-- prompt-meta v1\nlabel: RULE-${slug(finding.cause)}-${slug(finding.area)}\nmodel: sonnet\npriority: 3\nrisk: B\nbudget: 30\ntouches: ${touches}\n-->`;
  const body = `${header}\n${ruleMark(finding.cause, finding.area)}\n# ${t('dispatch.retroRules.title', { cause: finding.cause, area: finding.area }, lang)}\n\n`
    + `${t('dispatch.retroRules.body', { cause: finding.cause, area: finding.area, n: finding.n, days: RULE_WINDOW_DAYS, refs, kind: t(`dispatch.retroRules.kind.${kind}`, {}, lang), target }, lang)}\n\n`
    + `${t('dispatch.retroRules.changeHead', {}, lang)}\n${t(`dispatch.retroRules.change.${finding.cause}`, { area: finding.area, target }, lang)}${shorten}\n\n`
    + `${t('dispatch.retroRules.footer', {}, lang)}`;
  return { title: t('dispatch.retroRules.title', { cause: finding.cause, area: finding.area }, lang), body, labels: [wq.labels.prompt, wq.labels.state.navrh, RULE_LABEL] };
}

/**
 * Whether an existing proposal issue blocks a new one for this cause+area: any open one, one created within the cooldown (any state), one rejected (`not_planned`) within the reject window.
 * @param {object[]} issues issues of the proposal label (open + closed within the reject window)
 */
export function blockedBy(issues, finding, now) {
  for (const i of issues) {
    const m = MARK_RE.exec(String(i?.body ?? ''));
    if (!m || m[1] !== finding.cause || m[2] !== finding.area) continue;
    if (i.state === 'open') return 'open';
    if (Date.parse(i.created_at) >= now.getTime() - RULE_COOLDOWN_DAYS * DAY) return 'cooldown';
    if (i.state_reason === 'not_planned' && Date.parse(i.closed_at) >= now.getTime() - RULE_REJECT_DAYS * DAY) return 'rejected';
  }
  return null;
}

/**
 * One tick of the rule proposals. Reads the retro ledger next to the dispatch ledger and the proposal issues; creates issues only when `live`; a shadow tick only names what it would propose.
 * Never throws: an error is a line. @returns {Promise<{ created: number[], lines: string[] }>}
 */
export async function retroRulesTick({ client, ledgerFile, wq, cfg, root, now = new Date(), live = false, lang = 'en', rows = null, max = RULE_MAX_PER_TICK }) {
  const lines = []; const created = [];
  try {
    const found = findRepeats(rows ?? readRetro(retroLedgerPath(ledgerFile)), { now });
    if (found.length === 0 || !client) return { created, lines };
    const stats = root ? rulesStats(root) : null;
    const since = new Date(now.getTime() - RULE_REJECT_DAYS * DAY).toISOString();
    const q = `labels=${encodeURIComponent(RULE_LABEL)}`;
    const issues = [...await client.paginate(`/issues?state=open&${q}`), ...await client.paginate(`/issues?state=closed&${q}&since=${encodeURIComponent(since)}`)];
    let budget = max;
    for (const f of found) {
      if (budget <= 0) break;
      if (blockedBy(issues, f, now)) continue;
      const p = proposalFor(f, { wq, cfg, stats, lang });
      budget -= 1;
      if (!live) { lines.push(t('dispatch.retroRules.shadow', { cause: f.cause, area: f.area, n: f.n }, lang)); continue; }
      try {
        const issue = await client.call('POST', '/issues', { title: p.title, body: p.body, labels: p.labels });
        created.push(issue.number);
        issues.push({ body: p.body, state: 'open', created_at: now.toISOString() });
        lines.push(t('dispatch.retroRules.created', { n: issue.number, cause: f.cause, area: f.area }, lang));
      } catch (err) { lines.push(t('dispatch.retroRules.failed', { why: `${f.cause} ${f.area} HTTP ${err?.status ?? '?'}` }, lang)); }
    }
  } catch (err) { lines.push(t('dispatch.retroRules.failed', { why: String(err?.message ?? err).slice(0, 120) }, lang)); }
  return { created, lines };
}
