// Ported from <upstream> scripts/ops/lib/issue-gate-api.mjs @ f10df66ff0732660f2eca10cd23e7910af356701 (UPSTREAM.md)
// scripts/ops/lib/issue-gate-api.mjs — DISPECER-AUTO-1 řez 2 (#999): vstupy brány validátoru přes GitHub REST (Dispečer na serveru nemá klon).
// Jen čtení se stávajícím PAT (Contents, Issues = Read). Stejný tvar jako loadRepoInputs (issue-gate.mjs), aby checkIssueAgainstRepo byla jedna.
// 🔴 FAIL CLOSED: strom `truncated`, nečitelný obsah souboru nebo chyba porovnání commitu = výjimka / čtečka hází → brána blokuje.

import { loadContents } from './gh-contents.mjs';
import { parseMeta } from './prompt-issue.mjs';
import { gateProblems } from './issue-gate.mjs';
import { touchExists } from './issue-repo-check.mjs';

// Generalised: the ref is the project's defaultBranch (teamwain.config.json), passed in `ctx.ref` / `ref` — no hard-coded `master`.
// POUCENI(#1003): contents API = 1 volání na soubor; `touches: src/**` of a large project ≈ 955 volání/tick by vyčerpalo PAT (5 000/h) a zastavilo Dispečera.
// Proto strop kódových souborů na issue (nad ním blok „nejde ověřit“) a cache obsahu podle blob SHA v rámci ticku.
export const maxGateFiles = 60;

/** Bloby masteru (path → blob SHA), jednou za tick. `truncated` = nejde spolehlivě ověřit existenci touches → výjimka. */
async function masterBlobs(gh, ref) {
  const t = await gh.call('GET', `/git/trees/${encodeURIComponent(ref)}?recursive=1`);
  if (!t || !Array.isArray(t.tree)) throw new Error('strom masteru nejde přečíst');
  if (t.truncated) throw new Error('strom masteru je zkrácený (truncated) — touches nejde ověřit');
  return new Map(t.tree.filter((e) => e.type === 'blob').map((e) => [e.path, e.sha]));
}

/** Seznam souborů masteru. */
export async function loadMasterTree(gh, ref) {
  return [...(await masterBlobs(gh, ref)).keys()];
}

/** Kódové soubory masteru, které kontrola pro dané touches čte (stejná shoda jako touchExists v checkIssueAgainstRepo). */
export function gateFilesFor(cfg, touches, repoFiles) {
  const codeExt = cfg.repoCheck.security.codeFileExtensions;
  return repoFiles.filter((f) => codeExt.some((e) => f.endsWith(e)) && (touches ?? []).some((t) => touchExists(t, [f])));
}

/** Obsah souborů s cache podle blob SHA (ctx.blobSha / ctx.cache sdílené v ticku); bez SHA se čte vždy. Chyba se ukládá jako Error (fail closed). */
async function contentsCached(gh, files, ctx) {
  const cache = ctx.cache ?? new Map();
  const shaOf = (f) => ctx.blobSha?.get(f);
  const missing = files.filter((f) => !shaOf(f) || !cache.has(shaOf(f)));
  const fresh = missing.length ? await loadContents(gh, missing, ctx.ref) : new Map();
  const out = new Map();
  for (const f of files) {
    const sha = shaOf(f);
    if (fresh.has(f)) { out.set(f, fresh.get(f)); if (sha) cache.set(sha, fresh.get(f)); } else out.set(f, cache.get(sha));
  }
  return out;
}

/** Je commit v masteru? `/compare/master...<sha>`: behind / identical = ano; 404 = ne; jiná chyba = výjimka (fail closed). */
export async function commitInMasterApi(gh, sha, ref) {
  try {
    const c = await gh.call('GET', `/compare/${encodeURIComponent(ref)}...${encodeURIComponent(sha)}`);
    return c?.status === 'behind' || c?.status === 'identical';
  } catch (err) {
    if (err?.status === 404) return false;
    throw err;
  }
}

/** JSON souboru na masteru (registr funkcí, release-train) přes loadContents; chybí = null, chyba = výjimka. */
async function jsonOnMaster(gh, path, ref) {
  if (path === undefined) return null;
  const v = (await loadContents(gh, [path], ref)).get(path);
  if (v instanceof Error) throw v;
  return v === null ? null : JSON.parse(v);
}

/**
 * Vstupy checkIssueAgainstRepo pro jedno issue. Obsah se předem načte jen pro soubory, které kontrola čte (kód zasažený touches);
 * `readFile` pro uloženou chybu hází (nikdy „soubor bez onCall“), `commitInMaster` odpovídá z předem načtených výsledků.
 * `ctx` = { ref, repoFiles, criticalFunctions, shared } sdílené v ticku (loadGateContext).
 */
export async function loadRepoInputsApi(gh, cfg, meta, body, ctx) {
  const wanted = gateFilesFor(cfg, meta?.touches, ctx.repoFiles);
  if (wanted.length > maxGateFiles) throw new Error(`příliš velké touches: ${wanted.length} kódových souborů > ${maxGateFiles}`);
  const contents = wanted.length ? await contentsCached(gh, wanted, ctx) : new Map();
  const issues = {};
  for (const d of meta?.depends ?? []) {
    const n = Number(String(d).replace('#', ''));
    try { issues[n] = await gh.call('GET', `/issues/${n}`); } catch (e) { issues[n] = e?.status === 404 ? null : { unverifiable: true, error: `HTTP ${e?.status ?? '?'}` }; }
  }
  const commits = new Map();
  for (const m of String(body ?? '').matchAll(new RegExp(cfg.repoCheck.masterCommitPattern, 'gi'))) commits.set(m[1], await commitInMasterApi(gh, m[1], ctx.ref));
  return {
    repoFiles: ctx.repoFiles,
    issues,
    criticalFunctions: ctx.criticalFunctions,
    criticalFunctionsChecked: ctx.criticalFunctionsChecked === true,
    shared: ctx.shared,
    commitInMaster: (sha) => commits.get(sha) === true,
    readFile: (f) => {
      if (!contents.has(f)) return null;
      const v = contents.get(f);
      if (v instanceof Error) throw new Error(`obsah ${f} nejde přečíst (${v.message})`);
      return v;
    },
  };
}

/** Sdílený kontext ticku: strom masteru (+ blob SHA a cache obsahu) + critical funkce + [shared] (jednou za tick). */
/** `project` = { defaultBranch }, `files` = { functionsRegistry?, releaseTrain } z teamwain.config.json (loadProjectConfig). */
export async function loadGateContext(gh, { project, files }) {
  const ref = project.defaultBranch;
  const registry = await jsonOnMaster(gh, files.functionsRegistry, ref);
  const train = await jsonOnMaster(gh, files.releaseTrain, ref);
  const blobSha = await masterBlobs(gh, ref);
  return {
    ref,
    repoFiles: [...blobSha.keys()],
    blobSha,
    cache: new Map(),
    criticalFunctions: (registry?.functions ?? []).filter((f) => f.class === 'critical').map((f) => f.name),
    criticalFunctionsChecked: Boolean(files.functionsRegistry),
    shared: train?.shared ?? null,
  };
}

/** Brána jednoho issue přes API (události štítků + vstupy repa). Chyba čtení = problém (fail closed), tick pokračuje. */
export async function gateViaApi(gh, issue, { cfg, ctx }) {
  try {
    if (ctx instanceof Error) throw ctx;
    const meta = parseMeta(issue.body, cfg).meta ?? {};
    // Strop před jakýmkoli dalším voláním API (#1003): velké touches = blok „nejde ověřit“, viditelný v `stav`.
    const n = gateFilesFor(cfg, meta.touches, ctx.repoFiles).length;
    if (n > maxGateFiles) return { problems: [`nejde ověřit (příliš velké touches: ${n} kódových souborů > ${maxGateFiles})`] };
    const labelEvents = await gh.paginate(`/issues/${issue.number}/events`);
    const repoInputs = await loadRepoInputsApi(gh, cfg, meta, issue.body, ctx);
    return gateProblems(issue, { cfg, repoInputs, labelEvents });
  } catch (err) {
    return { problems: [`vstupy brány nejde načíst: ${String(err?.message ?? err).slice(0, 120)} (fail closed)`] };
  }
}
