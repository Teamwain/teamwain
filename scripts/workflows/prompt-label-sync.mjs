#!/usr/bin/env node
// Ported from <upstream> scripts/ops/prompt-label-sync.mjs @ 8e2a2651357968b9afe7009bccd2138089b9f61a (UPSTREAM.md)
//
// scripts/workflows/prompt-label-sync.mjs - after a PR is merged into the default branch, aligns the labels of the prompt issues it
// names via `Refs #N`: the issue gets `labels.state.slouceno`, loses the other `prompt:*` state labels and is closed.
// Generalisation: the default branch is `project.defaultBranch` (was `master`), label names come from `files.workQueue`, imports are #core/*.
// Input from the PR is DATA only (numbers after `Refs`); nothing from it is executed. Runs from the trusted teamwain ref, never from the PR head.
//   node scripts/workflows/prompt-label-sync.mjs [--dry-run] [--event=<file>]   (GH_TOKEN, GITHUB_REPOSITORY, GITHUB_EVENT_PATH)
//   node scripts/workflows/prompt-label-sync.mjs --pushed [--dry-run]            after a push (T281, #1642): the PRs merged into the default branch lately, from the API (GITHUB_SHA)
//   node scripts/workflows/prompt-label-sync.mjs --backfill 1098,1099 [--apply]  one-off clean-up (dry-run by default; never called by CI)
// Exit: 0 = done / nothing to do, 1 = API error for some issue, 2 = input error.

import { readFileSync } from 'node:fs';
import { pathToFileURL } from 'node:url';
import { ghClient } from '#core/github/gh.mjs';
import { loadProjectConfig } from '#core/config/index.mjs';
import { loadWorkQueue } from '#core/queue/prompt-issue.mjs';
import { LEGACY_LANGUAGE, pickLanguage, t } from '#core/i18n/index.mjs';

/** Default branch of the project (`project.defaultBranch`, teamwain.config.json); upstream had `master` hard-wired. */
export const defaultBranchOf = () => loadProjectConfig().project.defaultBranch;

export const MAX_REFS = 20;
export const MAX_BACKFILL = 20;

/** Čísla issue z `Refs #N` (i `Refs #1, #2`, `Refs #1 · Refs #2`); jen kladná celá čísla, bez duplicit, nejvýš MAX_REFS. */
export function extractRefs(body) {
  const out = [];
  const text = typeof body === 'string' ? body : '';
  for (const m of text.matchAll(/\brefs?\s+#\d+(?:\s*[,&+]\s*#\d+)*/gi)) {
    for (const n of m[0].matchAll(/#(\d{1,9})(?!\d)/g)) {
      const num = Number(n[1]);
      if (num > 0 && !out.includes(num)) out.push(num);
    }
  }
  return out.slice(0, MAX_REFS);
}

/** Co s issue: { skip: důvod } nebo { add: [...], remove: [...] } (jen štítky ze stavové konfigurace). */
export function labelPlan(issue, cfg) {
  if (issue.pull_request) return { skip: 'je to PR' };
  if (issue.state !== 'open') return { skip: 'issue je zavřené' };
  const names = (issue.labels ?? []).map((l) => (typeof l === 'string' ? l : l?.name)).filter(Boolean);
  if (!names.includes(cfg.labels.prompt)) return { skip: `bez štítku ${cfg.labels.prompt}` };
  const target = cfg.labels.state.slouceno;
  const remove = Object.values(cfg.labels.state).filter((s) => s !== target && names.includes(s));
  const add = names.includes(target) ? [] : [target];
  return { add, remove };
}

/** Událost pull_request closed: smí se jednat jen o sloučené PR do master. @returns { ok, number?, body?, reason? } */
export function readEvent(event, { repo = process.env.GITHUB_REPOSITORY, defaultBranch = defaultBranchOf() } = {}) {
  const pr = event?.pull_request;
  if (!pr) return { ok: false, reason: 'událost není pull_request' };
  if (pr.merged !== true) return { ok: false, reason: 'PR nebylo sloučeno' };
  if (pr.base?.ref !== defaultBranch) return { ok: false, reason: `base není ${defaultBranch} (${String(pr.base?.ref).slice(0, 40)})` };
  if (repo && event.repository?.full_name !== repo) return { ok: false, reason: 'jiné repo než GITHUB_REPOSITORY' };
  return { ok: true, number: pr.number, body: pr.body ?? '', sha: pr.merge_commit_sha ?? null };
}

/** Language of the project (`project.language`; an existing project without it = cs, parity with the upstream). */
export const projectLanguage = () => pickLanguage({ config: loadProjectConfig() });

/** Komentář při automatickém zavření (`prNumber` null = úklid bez znalosti PR); v jazyce projektu (katalog `workflows`). */
export function closeComment(prNumber, sha, lang = LEGACY_LANGUAGE) {
  const short = sha ? String(sha).slice(0, 8) : null;
  const where = !prNumber ? t('workflows.close.merged', {}, lang) : short ? t('workflows.close.mergedInPrSha', { pr: prNumber, sha: short }, lang) : t('workflows.close.mergedInPr', { pr: prNumber }, lang);
  return `${where} ${t('workflows.close.verification', {}, lang)}`;
}

/** Provede plán pro všechna `Refs`. Nejdřív přidá nový štítek, pak odebere staré (pád uprostřed nenechá issue bez stavu). */
export async function syncLabels({ gh, refs, prNumber, cfg, dryRun = false, log = () => {}, sha = null, lang = LEGACY_LANGUAGE }) {
  const result = { changed: [], skipped: [], errors: [] };
  for (const n of refs) {
    if (n === prNumber) { result.skipped.push([n, 'číslo samotného PR']); continue; }
    try {
      let issue;
      try { issue = await gh.call('GET', `/issues/${n}`); } catch (e) { if (e.status === 404) { result.skipped.push([n, 'neexistuje']); continue; } throw e; }
      const plan = labelPlan(issue, cfg);
      if (plan.skip) { result.skipped.push([n, plan.skip]); continue; }
      log(`#${n}: + [${plan.add.join(', ')}] − [${plan.remove.join(', ')}] + zavřít${dryRun ? ' (dry-run)' : ''}`);
      if (!dryRun) {
        if (plan.add.length) await gh.call('POST', `/issues/${n}/labels`, { labels: plan.add });
        for (const l of plan.remove) {
          try { await gh.call('DELETE', `/issues/${n}/labels/${encodeURIComponent(l)}`); } catch (e) { if (e.status !== 404) throw e; }
        }
        // Zavření až po štítcích (pád uprostřed nenechá zavřené issue bez stavu); komentář před zavřením.
        await gh.call('POST', `/issues/${n}/comments`, { body: closeComment(prNumber, sha, lang) });
        await gh.call('PATCH', `/issues/${n}`, { state: 'closed', state_reason: 'completed' });
      }
      result.changed.push(n);
    } catch (e) {
      result.errors.push([n, String(e.message ?? e).slice(0, 200)]);
    }
  }
  return result;
}

/**
 * Sloučené PR → štítky jeho `Refs`. Čte PR z API (ne z klienta); jiné než sloučené do master se přeskočí. Nikdy nehází: chyba = `error`.
 * `merged` (captain-finish po úspěšném PUT merge): PR načtené kapitánem před sloučením — bez nového GET, které může těsně po sloučení
 * ještě vrátit merged:false (recenze #1118 bod 5). Base i popis jsou dál z API, ne od klienta.
 */
export async function syncMergedPr({ gh, n, cfg, dryRun = false, log = () => {}, merged = null, defaultBranch = defaultBranchOf(), lang = LEGACY_LANGUAGE }) {
  try {
    const pr = merged ?? await gh.call('GET', `/pulls/${n}`);
    if (!merged && pr?.merged !== true) return { n, skip: 'PR není sloučené' };
    if (pr.base?.ref !== defaultBranch) return { n, skip: `base není ${defaultBranch}` };
    const refs = extractRefs(pr.body ?? '');
    if (refs.length === 0) return { n, skip: 'PR nemá žádné `Refs #N`' };
    return { n, refs, result: await syncLabels({ gh, refs, prNumber: n, cfg, dryRun, log, sha: pr.merge_commit_sha ?? null, lang }) };
  } catch (e) {
    return { n, error: String(e?.message ?? e).slice(0, 200) };
  }
}

/** Řádky pro log / souhrn běhu z výsledku syncMergedPr; chyby jako `⚠️ štítky #N: <kód>`. */
export function mergedLabelLines(r) {
  if (r.error) return [`⚠️ štítky #${r.n}: ${r.error}`];
  if (r.skip) return [`ℹ️ štítky #${r.n}: ${r.skip}`];
  const out = [`✅ štítky #${r.n}: Refs ${r.refs.map((x) => `#${x}`).join(', ')} → srovnáno ${r.result.changed.length}, přeskočeno ${r.result.skipped.length}`];
  for (const [i, why] of r.result.errors) out.push(`⚠️ štítky #${i}: ${why}`);
  return out;
}

/** `--backfill 1,2,3` → čísla PR (jen kladná celá, bez duplicit, nejvýš MAX_BACKFILL); jinak null. */
export function parseBackfill(arg) {
  if (typeof arg !== 'string' || !/^\d{1,9}(,\d{1,9})*$/.test(arg)) return null;
  const nums = [...new Set(arg.split(',').map(Number))];
  if (nums.some((x) => x <= 0) || nums.length > MAX_BACKFILL) return null;
  return nums;
}

/** Jednorázový úklid: pro každé sloučené PR srovná štítky jeho `Refs`. Bez `apply` jen vypíše plán. */
export async function backfill({ gh, prs, cfg, apply = false, log = console.log, defaultBranch = defaultBranchOf() }) {
  let errors = 0;
  for (const n of prs) {
    const r = await syncMergedPr({ gh, n, cfg, dryRun: !apply, log: (m) => log(`🎯 PR #${n} ${m}`), defaultBranch });
    for (const line of mergedLabelLines(r)) log(line);
    if (r.error || r.result?.errors.length) errors += 1;
  }
  log(`${apply ? '✅ zapsáno' : 'ℹ️ dry-run (nic nezapsáno; zapsat: --apply)'} — PR ${prs.length}, s chybou ${errors}`);
  return errors;
}

/** How far back a push looks: a run replaced by a newer push must not lose its PR; the weekly sweep takes the rest. */
export const PUSHED_HOURS = 24;

/**
 * T281 (#1642): the labels of the PRs merged into the default branch in the last PUSHED_HOURS (one job after a push, no `pull_request` event). An issue a person REOPENED stays open, unless this very push merged a PR for it.
 * @returns number of PRs with an error
 */
export async function syncPushed({ gh, sha, cfg, dryRun = false, log = console.log, defaultBranch = defaultBranchOf(), lang = LEGACY_LANGUAGE, now = Date.now() }) {
  const closed = await gh.call('GET', `/pulls?state=closed&base=${encodeURIComponent(defaultBranch)}&sort=updated&direction=desc&per_page=50`);
  if (!Array.isArray(closed)) throw new Error('unexpected answer of GitHub (pulls)');
  const merged = closed.filter((p) => p?.merged_at && now - Date.parse(p.merged_at) < PUSHED_HOURS * 3600000);
  let errors = 0;
  for (const pr of merged) {
    const client = pr.merge_commit_sha === sha ? gh : { ...gh, call: async (method, path, body) => {
      const r = await gh.call(method, path, body);
      return method === 'GET' && r?.state_reason === 'reopened' ? { ...r, state: 'closed' } : r; // labelPlan leaves a closed issue alone
    } };
    const r = await syncMergedPr({ gh: client, n: pr.number, cfg, dryRun, merged: pr, log: (m) => log(`🎯 PR #${pr.number} ${m}`), defaultBranch, lang });
    for (const line of mergedLabelLines(r)) log(line);
    if (r.error || r.result?.errors.length) errors += 1;
  }
  if (!merged.length) log('ℹ️ žádné nedávno sloučené PR');
  return errors;
}

async function main() {
  const args = process.argv.slice(2);
  const bi = args.indexOf('--backfill');
  if (bi >= 0) {
    const prs = parseBackfill(args[bi + 1]);
    if (!prs) { console.error(`❌ --backfill čeká čísla PR oddělená čárkou (nejvýš ${MAX_BACKFILL})`); return 2; }
    return (await backfill({ gh: ghClient(), prs, cfg: loadWorkQueue(), apply: args.includes('--apply') && !args.includes('--dry-run') })) ? 1 : 0;
  }
  const dryRun = args.includes('--dry-run') || process.env.DRY_RUN === 'true';
  if (args.includes('--pushed')) return (await syncPushed({ gh: ghClient(), sha: process.env.GITHUB_SHA, cfg: loadWorkQueue(), dryRun, lang: projectLanguage() })) ? 1 : 0;
  const file = args.find((a) => a.startsWith('--event='))?.slice(8) ?? process.env.GITHUB_EVENT_PATH;
  if (!file) { console.error('❌ chybí GITHUB_EVENT_PATH / --event='); return 2; }
  let ev;
  try { ev = readEvent(JSON.parse(readFileSync(file, 'utf8'))); } catch (e) { console.error(`❌ událost nejde přečíst: ${e.message}`); return 2; }
  if (!ev.ok) { console.log(`ℹ️ nic k práci: ${ev.reason}`); return 0; }
  const refs = extractRefs(ev.body);
  if (refs.length === 0) { console.log('ℹ️ PR nemá žádné `Refs #N`'); return 0; }
  const r = await syncLabels({ gh: ghClient(), refs, prNumber: ev.number, cfg: loadWorkQueue(), dryRun, sha: ev.sha, lang: projectLanguage(), log: (m) => console.log(`🎯 ${m}`) });
  for (const [n, why] of r.skipped) console.log(`⏭️ #${n}: ${why}`);
  for (const [n, why] of r.errors) console.error(`❌ #${n}: ${why}`);
  console.log(`✅ PR #${ev.number}: srovnáno ${r.changed.length}, přeskočeno ${r.skipped.length}, chyb ${r.errors.length}`);
  return r.errors.length ? 1 : 0;
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) main().then((c) => process.exit(c), (e) => { console.error(`❌ ${e.message}`); process.exit(2); });
