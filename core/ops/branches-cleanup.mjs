#!/usr/bin/env node
// Ported from <upstream> scripts/ops/branches-cleanup.mjs @ 8de3c4039e59f2457559709d3d91b41a889656c7 (UPSTREAM.md). Port change (T4e, issue #154): the schedule and the safeguards (`minAgeH`, `keep`) come from `teamwain.config.json › workflows.branchesCleanup` (upstream: deploy/slop.json › branches),
// the default branch is a parameter (HARD_KEEP no longer names `master`), the repo and the token come from the environment. Everything else 1:1 (a dry run by default, tags archiv/* are never deleted).
// core/ops/branches-cleanup.mjs — VETVE-AUTO-1 (#984): Teamwain sama uklízí větve.
// Doplňuje `delete_branch_on_merge` (ten maže jen větve sloučených PR). Tady jde o zbytek:
//   • větev, jejíž poslední PR je sloučený a hlava větve = hlava PR → smazat (pojistka),
//   • větev, jejíž poslední PR byl zavřen bez sloučení, nebo která nemá žádné PR a je starší než minAgeH → tag `archiv/<jméno>` + smazat.
// Nikdy: výchozí větev, větve z `keep` (deploy/slop.json › branches), větev s OTEVŘENÝM PR, větev mladší než minAgeH.
// Pořadí: nejdřív se NAČTE všechno (všechny stránky větví, PR i tagů a data posledních commitů), teprve pak se rozhoduje a maže.
// Tagy `archiv/*` se nikdy nemažou.
//
//   GITHUB_TOKEN=… GITHUB_REPOSITORY=o/r node core/ops/branches-cleanup.mjs            # --dry-run (výchozí): jen vypíše plán
//   GITHUB_TOKEN=… GITHUB_REPOSITORY=o/r node core/ops/branches-cleanup.mjs --ostre    # provede
// Exit: 0 = hotovo, 1 = aspoň jedna operace selhala (větev se v tom případě nesmaže) nebo selhalo načtení stavu (nic se nemaže), 2 = špatné použití / chybí token.

import { appendFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { loadProjectConfig } from '#core/config/index.mjs';
import { AI_SCHEDULE_BRANCH } from '#core/dispatch/ai-mode.mjs';
import { MAP_BRANCH } from '#core/repomap/build.mjs';
import { TRIAL_BRANCH } from '#core/security/internal-guard.mjs';
import { githubAddresses } from '#core/github/host.mjs';
import { PREVIEW_BRANCH } from '#adapters/deploy-pages/lib/preview.mjs';

const PER_PAGE = 100;
const MAX_PAGES = 100; // pojistka proti nekonečné smyčce; při dosažení se běh přeruší dřív, než se cokoli smaže
export const ARCHIVE_PREFIX = 'archiv/';
// Tvrdé výjimky, které nejdou vypnout konfigurací (výchozí větev se hlídá zvlášť, je to parametr). `docs-regen/*` = větev bot PR z docs-regenerate.yml, `deploy-records/*` = PR s otisky nasazení.
// T88d (#823): větve bez PR, které drží rozvrh hodinové úlohy a mapu repa. T183 (#1389): i náhledy a obrázky appky (`current/` = stav „před“). T259 (#1584): i větev zkoušky, ze které Cloudflare staví zkušební appku.
export const HARD_KEEP = ['docs-regen/*', 'deploy-records/*', AI_SCHEDULE_BRANCH, MAP_BRANCH, PREVIEW_BRANCH, TRIAL_BRANCH];
export const DEFAULTS = { minAgeH: 48, keep: [] };

const globToRe = (g) => new RegExp(`^${g.replace(/[.+?^${}()|[\]\\]/g, '\\$&').replace(/\*/g, '.*')}$`);
export const matchesAny = (name, globs) => globs.some((g) => globToRe(g).test(name));
export const archiveTagName = (branch) => `${ARCHIVE_PREFIX}${branch.replaceAll('/', '-')}`;

/**
 * Čistá logika: z načtených dat spočítá plán. Žádná síť, žádný čas jinak než přes `now`.
 * branches: [{name, sha, committedAt (ISO)}] · prs: [{number, state, merged, headRef, headSha, createdAt}] (jen z tohoto repa)
 * tags: {jménoTagu: sha} (existující `archiv/*`) · defaultBranch: jméno výchozí větve
 * Vrací [{branch, sha, action: 'keep'|'delete'|'archive', reason, tag?}]; `tag` je jméno, které se má založit (chybí = tag už existuje se stejnou SHA).
 */
export function planCleanup({ branches, prs, tags = {}, now, config = {}, defaultBranch }) {
  const cfg = { ...DEFAULTS, ...config };
  const keepGlobs = [...HARD_KEEP, ...(cfg.keep ?? [])];
  const minAgeMs = cfg.minAgeH * 3600_000;
  const byHead = new Map();
  for (const p of prs) {
    if (!byHead.has(p.headRef)) byHead.set(p.headRef, []);
    byHead.get(p.headRef).push(p);
  }
  const taken = new Map(Object.entries(tags)); // jména tagů zabraná na GitHubu nebo už přidělená v tomto plánu
  const plan = [];
  for (const b of [...branches].sort((x, y) => x.name.localeCompare(y.name))) {
    const keep = (reason) => plan.push({ branch: b.name, sha: b.sha, action: 'keep', reason });
    if (!defaultBranch) throw new Error('branches-cleanup: chybí výchozí větev (defaultBranch)');
    if (b.name === defaultBranch || matchesAny(b.name, keepGlobs)) { keep('výjimka (výchozí větev / keep)'); continue; }
    const mine = (byHead.get(b.name) ?? []).sort((x, y) => x.number - y.number);
    if (mine.some((p) => p.state === 'open')) { keep('má otevřené PR'); continue; }
    const last = mine.at(-1);
    if (last?.merged && last.headSha === b.sha) { plan.push({ branch: b.name, sha: b.sha, action: 'delete', reason: `PR #${last.number} sloučené, hlava souhlasí` }); continue; }
    const ageMs = now - Date.parse(b.committedAt);
    if (!Number.isFinite(ageMs)) { keep('neznámé datum posledního commitu'); continue; }
    if (ageMs < minAgeMs) { keep(`poslední commit mladší než ${cfg.minAgeH} h`); continue; }
    const reason = !last ? 'bez PR, starší než limit'
      : last.merged ? `PR #${last.number} sloučené, ale větev má jinou hlavu (${b.sha.slice(0, 7)} ≠ ${last.headSha.slice(0, 7)})`
        : `PR #${last.number} zavřené bez sloučení`;
    let tag = archiveTagName(b.name);
    if (taken.get(tag) === b.sha) { plan.push({ branch: b.name, sha: b.sha, action: 'archive', reason, tagExists: tag }); continue; }
    if (taken.has(tag)) tag = `${tag}-${b.sha.slice(0, 7)}`;
    if (taken.has(tag) && taken.get(tag) !== b.sha) { keep(`kolize jména tagu ${tag}`); continue; }
    if (taken.get(tag) === b.sha) { plan.push({ branch: b.name, sha: b.sha, action: 'archive', reason, tagExists: tag }); continue; }
    taken.set(tag, b.sha);
    plan.push({ branch: b.name, sha: b.sha, action: 'archive', reason, tag });
  }
  return plan;
}

export function summarize(plan, failed = 0) {
  const n = (a) => plan.filter((p) => p.action === a).length;
  return `smazáno ${n('delete')} · archivováno ${n('archive')} · ponecháno ${n('keep')}${failed ? ` · SELHALO ${failed}` : ''}`;
}

export function renderPlan(plan, { dry }) {
  const mark = { delete: '🗑 smazat', archive: '📦 archivovat', keep: '✋ ponechat' };
  const rows = plan.map((p) => `| \`${p.branch}\` | ${mark[p.action]} | ${p.tag ?? p.tagExists ?? ''} | ${p.reason} |`);
  return [`### Úklid větví${dry ? ' (DRY-RUN — nic se nemění)' : ''}`, '', '| větev | akce | tag | důvod |', '|---|---|---|---|', ...rows, '', `**${summarize(plan)}**`].join('\n');
}

const enc = (name) => name.split('/').map(encodeURIComponent).join('/');

/** Tenká vrstva nad REST API; `fetchFn` se vyměňuje v testech. */
export function githubClient({ token, repo, fetchFn = fetch, host }) {
  const { api } = githubAddresses(host);
  const call = async (method, path, body) => {
    const res = await fetchFn(`${api}/repos/${repo}${path}`, {
      method,
      headers: { Authorization: `Bearer ${token}`, Accept: 'application/vnd.github+json', 'X-GitHub-Api-Version': '2022-11-28', 'User-Agent': 'teamwain-branches-cleanup', ...(body ? { 'Content-Type': 'application/json' } : {}) },
      body: body ? JSON.stringify(body) : undefined,
      signal: AbortSignal.timeout(30_000),
    });
    if (!res.ok) { const e = new Error(`${method} ${path} → HTTP ${res.status}`); e.status = res.status; throw e; }
    return res.status === 204 ? null : res.json();
  };
  /** Všechny stránky (nebo výjimka — nikdy částečný výsledek). */
  const pages = async (path, pick = (x) => x) => {
    const out = [];
    for (let page = 1; page <= MAX_PAGES; page++) {
      const data = pick(await call('GET', `${path}${path.includes('?') ? '&' : '?'}per_page=${PER_PAGE}&page=${page}`));
      out.push(...data);
      if (data.length < PER_PAGE) return out;
    }
    throw new Error(`${path}: více než ${MAX_PAGES} stránek — běh se přerušuje bez mazání`);
  };
  return {
    call,
    defaultBranch: async () => (await call('GET', '')).default_branch,
    branches: () => pages('/branches'),
    pulls: () => pages('/pulls?state=all&sort=created&direction=desc'),
    // matching-refs bere prefix bez koncového lomítka (s ním vrací HTTP 400); filtr na `archiv/` děláme sami.
    archiveTags: async () => (await pages('/git/matching-refs/tags/archiv')).map((r) => [r.ref.replace('refs/tags/', ''), r.object.sha]).filter(([t]) => t.startsWith(ARCHIVE_PREFIX)),
    commitDate: async (sha) => (await call('GET', `/commits/${sha}`)).commit.committer.date,
    branchSha: async (name) => (await call('GET', `/git/ref/heads/${enc(name)}`)).object.sha,
    createTag: (tag, sha) => call('POST', '/git/refs', { ref: `refs/tags/${tag}`, sha }),
    deleteBranch: (name) => call('DELETE', `/git/refs/heads/${enc(name)}`),
  };
}

/** Načte vše potřebné k plánu. Nic nemění. */
export async function loadState(gh, repo, { now }) {
  const [defaultBranch, rawBranches, rawPulls, tagPairs] = await Promise.all([gh.defaultBranch(), gh.branches(), gh.pulls(), gh.archiveTags()]);
  const prs = rawPulls.filter((p) => p.head?.repo?.full_name === repo).map((p) => ({
    number: p.number, state: p.state, merged: Boolean(p.merged_at), headRef: p.head.ref, headSha: p.head.sha, createdAt: p.created_at,
  }));
  const openHeads = new Set(prs.filter((p) => p.state === 'open').map((p) => p.headRef));
  // Datum commitu stačí zjistit u větví, o kterých se vůbec bude rozhodovat podle stáří.
  const branches = [];
  for (const b of rawBranches) {
    const needsDate = b.name !== defaultBranch && !openHeads.has(b.name) && !matchesAny(b.name, HARD_KEEP);
    branches.push({ name: b.name, sha: b.commit.sha, committedAt: needsDate ? await gh.commitDate(b.commit.sha) : new Date(now).toISOString() });
  }
  return { defaultBranch, branches, prs, tags: Object.fromEntries(tagPairs) };
}

/** Provede plán. Každá větev zvlášť: když selže tag nebo kontrola, větev se NEMAŽE. Vrací počet selhání. */
export async function applyPlan(gh, plan, { log = console.log, defaultBranch, keepGlobs = HARD_KEEP } = {}) {
  if (!defaultBranch) throw new Error('branches-cleanup: chybí výchozí větev (defaultBranch)');
  let failed = 0;
  for (const p of plan.filter((x) => x.action !== 'keep')) {
    try {
      // Poslední pojistka: master, výjimky a větev, která mezitím dostala nový commit, se nemažou.
      if (p.branch === defaultBranch || matchesAny(p.branch, keepGlobs)) throw new Error('výjimka — mazání zamítnuto');
      if (await gh.branchSha(p.branch) !== p.sha) { log(`✋ ${p.branch}: mezitím se změnila hlava, ponecháno`); continue; }
      if (p.action === 'archive' && p.tag) {
        try { await gh.createTag(p.tag, p.sha); } catch (e) { if (e.status !== 422) throw e; if ((await gh.archiveTags()).find(([t, s]) => t === p.tag)?.[1] !== p.sha) throw e; }
      }
      await gh.deleteBranch(p.branch);
      log(`${p.action === 'archive' ? '📦' : '🗑'} ${p.branch}${p.tag ? ` → ${p.tag}` : ''}`);
    } catch (e) { failed++; log(`❌ ${p.branch}: ${e.message} (větev ponechána)`); }
  }
  return failed;
}

/** Safeguards of the project: `workflows.branchesCleanup` (missing = the DEFAULTS above; `cron` belongs to the caller template only). */
export function loadConfig(root) {
  const { minAgeH, keep } = loadProjectConfig(root).workflows?.branchesCleanup ?? {};
  return { ...DEFAULTS, ...(minAgeH === undefined ? {} : { minAgeH }), ...(keep === undefined ? {} : { keep }) };
}

export async function main(argv = process.argv.slice(2), { env = process.env, fetchFn = fetch, log = console.log, err = console.error, now = Date.now(), config } = {}) {
  const unknown = argv.filter((a) => a !== '--dry-run' && a !== '--ostre');
  if (unknown.length || (argv.includes('--dry-run') && argv.includes('--ostre'))) { err(`branches-cleanup: špatné parametry (${argv.join(' ')}); povoleno je --dry-run (výchozí) nebo --ostre`); return 2; }
  const token = (env.GITHUB_TOKEN ?? '').trim();
  const repo = (env.GITHUB_REPOSITORY ?? '').trim();
  if (!token || !/^[\w.-]+\/[\w.-]+$/.test(repo)) { err('branches-cleanup: chybí GITHUB_TOKEN nebo GITHUB_REPOSITORY'); return 2; }
  let cfg;
  try { cfg = config ?? loadConfig(); } catch (e) { err(`branches-cleanup: ${e.message}`); return 2; }
  const dry = !argv.includes('--ostre');
  const gh = githubClient({ token, repo, fetchFn });
  let state;
  try { state = await loadState(gh, repo, { now }); } catch (e) {
    // Chyba čtení (např. 403/404 na /pulls, vypršený čas): nic se nesmí smazat, běh skončí chybou a důvod je vidět v souhrnu.
    const msg = `❌ Úklid větví selhal při načítání stavu: ${e.message}. Nic nebylo smazáno ani archivováno.`;
    err(msg);
    if (env.GITHUB_STEP_SUMMARY) appendFileSync(env.GITHUB_STEP_SUMMARY, `### Úklid větví\n\n**${msg}**\n`);
    return 1;
  }
  const plan = planCleanup({ ...state, now, config: cfg });
  const report = renderPlan(plan, { dry });
  log(report);
  let failed = 0;
  if (!dry) failed = await applyPlan(gh, plan, { log, defaultBranch: state.defaultBranch, keepGlobs: [...HARD_KEEP, ...(cfg.keep ?? [])] });
  const line = summarize(plan, failed);
  log(line);
  if (env.GITHUB_STEP_SUMMARY) appendFileSync(env.GITHUB_STEP_SUMMARY, `${report}\n${failed ? `\n**${line}**\n` : ''}`);
  return failed ? 1 : 0;
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) process.exit(await main());
