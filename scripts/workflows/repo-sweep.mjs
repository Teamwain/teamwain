#!/usr/bin/env node
// Ported from <upstream> scripts/ops/lib/repo-sweep.mjs @ 8e2a2651357968b9afe7009bccd2138089b9f61a (UPSTREAM.md)
//
// scripts/workflows/repo-sweep.mjs - weekly clean-up of prompt issues and branches (job `sweep` of the prompt-label-sync workflow).
//   issues:   open `prompt` + `prompt:slouceno` -> close; open `prompt:review` / `prompt:bezi` with a MERGED PR (`Refs #N`) -> syncMergedPr.
//   branches: only branches of PRs into the default branch merged / closed more than 7 days ago; never the default branch, open-PR branches
//             or the train prefixes. Generalisation: the default branch is `project.defaultBranch` (was `master`).
// Input from PRs / issues is DATA only. Limits MAX_ISSUES / MAX_BRANCHES per run. `dryRun` writes nothing.
//   node scripts/workflows/repo-sweep.mjs [--dry-run] [--no-branches]   (GH_TOKEN, GITHUB_REPOSITORY)

import { appendFileSync } from 'node:fs';
import { pathToFileURL } from 'node:url';
import { ghClient } from '#core/github/gh.mjs';
import { loadWorkQueue } from '#core/queue/prompt-issue.mjs';
import { LEGACY_LANGUAGE, t } from '#core/i18n/index.mjs';
import { emit } from '#core/protocol/tokens.mjs';
import { defaultBranchOf, extractRefs, syncLabels, syncMergedPr, mergedLabelLines, projectLanguage } from './prompt-label-sync.mjs';

export const MAX_ISSUES = 150;
export const MAX_BRANCHES = 200;
export const BRANCH_AGE_DAYS = 7;
export const PR_LOOKBACK = 300;
// Prefixy větví vlaku (scripts/release/**: release/batch-<běh>, release-train/*) + captain/ a batch/ ze zadání.
export const PROTECTED_PREFIXES = ['release/', 'release-train/', 'captain/', 'batch/'];

const names = (issue) => (issue.labels ?? []).map((l) => (typeof l === 'string' ? l : l?.name)).filter(Boolean);

async function closedPulls(gh, base) {
  const out = [];
  for (let page = 1; out.length < PR_LOOKBACK; page += 1) {
    const rows = await gh.call('GET', `/pulls?state=closed&base=${encodeURIComponent(base)}&sort=updated&direction=desc&per_page=100&page=${page}`);
    out.push(...rows);
    if (rows.length < 100) break;
  }
  return out.slice(0, PR_LOOKBACK);
}

async function openIssues(gh, label) {
  const rows = await gh.call('GET', `/issues?state=open&labels=${encodeURIComponent(label)}&per_page=100`);
  return rows.filter((i) => !i.pull_request);
}

/** Nejnovější uzavřené PR (podle `closed_at`) pro každou větev naší repo; čistá funkce. */
export function latestClosedByRef(closed, repo) {
  const latest = new Map();
  for (const pr of closed) {
    const ref = pr.head?.ref;
    const at = Date.parse(pr.closed_at ?? '');
    if (!ref || Number.isNaN(at) || pr.head?.repo?.full_name !== repo) continue; // větev z forku není naše
    const cur = latest.get(ref);
    if (!cur || at > cur.at) latest.set(ref, { at, sha: pr.head?.sha ?? null });
  }
  return latest;
}

/** Větve ke smazání z uzavřených PR; rozhoduje nejnovější PR větve (stáří 7 dní se počítá od něj). Čistá funkce. */
export function branchesToDelete({ closed, openHeads, now = Date.now(), repo, maxAgeDays = BRANCH_AGE_DAYS, defaultBranch }) {
  if (!defaultBranch) throw new Error('defaultBranch is required (the default branch must never be deleted)');
  const out = [];
  for (const [ref, { at }] of latestClosedByRef(closed, repo)) {
    if (ref === defaultBranch || openHeads.has(ref) || PROTECTED_PREFIXES.some((p) => ref.startsWith(p))) continue;
    if (now - at < maxAgeDays * 86400000) continue;
    out.push(ref);
  }
  return out;
}

const MAX_OPEN_PAGES = 10;
/** Otevřená PR se stránkováním; `complete: false`, když další stránka nejde načíst (větve se pak nemažou). */
async function openPulls(gh) {
  const rows = [];
  for (let page = 1; page <= MAX_OPEN_PAGES; page += 1) {
    let got;
    try { got = await gh.call('GET', `/pulls?state=open&per_page=100&page=${page}`); } catch { return { rows, complete: false }; }
    rows.push(...got);
    if (got.length < 100) return { rows, complete: true };
  }
  return { rows, complete: false };
}

export async function sweep({ gh, cfg, dryRun = false, log = () => {}, now = Date.now(), defaultBranch = defaultBranchOf(), lang = LEGACY_LANGUAGE, branches = true }) {
  const res = { closedIssues: [], syncedIssues: [], deletedBranches: [], errors: [], capped: [], skipped: [] };
  const closed = await closedPulls(gh, defaultBranch);

  // 1) Issue prompt:slouceno → zavřít.
  const merged = (await openIssues(gh, cfg.labels.state.slouceno)).filter((i) => names(i).includes(cfg.labels.prompt));
  if (merged.length > MAX_ISSUES) res.capped.push(t('workflows.sweep.cappedMergedIssues', { count: merged.length, max: MAX_ISSUES }, lang));
  const budget = { left: MAX_ISSUES };
  for (const i of merged.slice(0, budget.left)) {
    const r = await syncLabels({ gh, refs: [i.number], prNumber: null, cfg, dryRun, log, lang });
    r.changed.forEach((n) => res.closedIssues.push(n));
    r.errors.forEach(([n, why]) => res.errors.push(`#${n}: ${why}`));
    budget.left -= 1;
  }

  // 2) Issue review / bezi, na která míří sloučené PR.
  const mergedPulls = closed.filter((p) => p.merged_at && p.base?.ref === defaultBranch);
  const target = new Map();
  for (const p of mergedPulls) for (const n of extractRefs(p.body ?? '')) if (!target.has(n)) target.set(n, p.number);
  for (const label of [cfg.labels.state.review, cfg.labels.state.bezi]) {
    for (const i of await openIssues(gh, label)) {
      if (!names(i).includes(cfg.labels.prompt) || names(i).includes(cfg.labels.state.slouceno)) continue;
      const pr = target.get(i.number);
      if (!pr || res.syncedIssues.includes(i.number)) continue;
      if (budget.left <= 0) { res.capped.push('issue review/bezi'); break; }
      budget.left -= 1;
      const r = await syncMergedPr({ gh, n: pr, cfg, dryRun, log, defaultBranch, lang });
      for (const line of mergedLabelLines(r)) log(line);
      if (r.error) res.errors.push(`PR #${pr}: ${r.error}`);
      else if (r.result?.changed.includes(i.number)) res.syncedIssues.push(i.number);
    }
  }

  // 3) Větve. T107B (#1238): kdo úklid větví vypnul, tomu je nesmaže ani týdenní úklid (`--no-branches` z noční úlohy).
  if (!branches) return res;
  const open = await openPulls(gh);
  if (!open.complete) {
    res.capped.push(t('workflows.sweep.cappedOpenPulls', {}, lang));
    return res;
  }
  const openHeads = new Set(open.rows.map((p) => p.head?.ref));
  const latest = latestClosedByRef(closed, gh.repo);
  const doomed = branchesToDelete({ closed, openHeads, now, repo: gh.repo, defaultBranch });
  if (doomed.length > MAX_BRANCHES) res.capped.push(t('workflows.sweep.cappedBranches', { count: doomed.length, max: MAX_BRANCHES }, lang));
  for (const ref of doomed.slice(0, MAX_BRANCHES)) {
    const path = ref.split('/').map(encodeURIComponent).join('/');
    try {
      let current;
      try { current = await gh.call('GET', `/git/ref/heads/${path}`); } catch (e) { if (e.status === 404) { res.skipped.push(t('workflows.sweep.skipGone', { ref }, lang)); continue; } throw e; }
      if (!latest.get(ref).sha || current?.object?.sha !== latest.get(ref).sha) { res.skipped.push(t('workflows.sweep.skipHeadDiffers', { ref }, lang)); continue; }
      if (!dryRun) {
        try { await gh.call('DELETE', `/git/refs/heads/${path}`); } catch (e) { if (e.status !== 404 && e.status !== 422) throw e; continue; }
      }
      res.deletedBranches.push(ref);
    } catch (e) { res.errors.push(t('workflows.sweep.branchError', { ref, message: String(e.message ?? e).slice(0, 120) }, lang)); }
  }
  return res;
}

/** Step summary of the run in the language of the project; `label` = the project's merged-state label (default: the token of the registry in that language). */
export function formatSummary(r, { dryRun = false, lang = LEGACY_LANGUAGE, label = emit('label.slouceno', lang) } = {}) {
  const l = (a) => (a.length ? a.slice(0, 50).join(', ') + (a.length > 50 ? ', …' : '') : '—');
  const row = (key, items, vars = {}) => t(`workflows.sweep.${key}`, { count: items.length, list: l(items), ...vars }, lang);
  return [
    t(dryRun ? 'workflows.sweep.titleDry' : 'workflows.sweep.title', {}, lang),
    row('closedIssues', r.closedIssues.map((n) => `#${n}`), { label }),
    row('syncedIssues', r.syncedIssues.map((n) => `#${n}`)),
    row(dryRun ? 'deletedBranchesDry' : 'deletedBranches', r.deletedBranches),
    ...((r.skipped ?? []).length ? [row('skippedBranches', r.skipped)] : []),
    ...(r.capped.length ? [t('workflows.sweep.capped', { list: r.capped.join('; ') }, lang)] : []),
    ...(r.errors.length ? [t('workflows.sweep.errors', { count: r.errors.length }, lang), ...r.errors.slice(0, 10).map((e) => `  - ${e}`)] : []),
  ].join('\n');
}

async function main() {
  return runSweep(isDryRun(process.argv, process.env));
}

// Port fix (review PR #82): upstream writes only on an exact opt-out; anything but DRY_RUN=false (yes, '', True) is a dry run (fail closed).
export function isDryRun(argv, env) { return argv.includes('--dry-run') || env.DRY_RUN !== 'false'; }

async function runSweep(dryRun) {
  const lang = projectLanguage();
  const r = await sweep({ gh: ghClient(), cfg: loadWorkQueue(), dryRun, log: (m) => console.log(m), lang, branches: !process.argv.includes('--no-branches') });
  const text = formatSummary(r, { dryRun, lang, label: loadWorkQueue().labels.state.slouceno });
  console.log(text);
  if (process.env.GITHUB_STEP_SUMMARY) appendFileSync(process.env.GITHUB_STEP_SUMMARY, `${text}\n`);
  return r.errors.length ? 1 : 0;
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) main().then((c) => process.exit(c), (e) => { console.error(`❌ ${e.message}`); process.exit(2); });
