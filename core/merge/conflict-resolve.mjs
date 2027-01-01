// Ported from <upstream> scripts/release/lib/conflict-resolve.mjs @ a323f90beacd3515ab2185e7d936e8ce78f4dec2 (UPSTREAM.md)
// scripts/release/lib/conflict-resolve.mjs — kapitán vyřeší konflikt s masterem SÁM, když leží jen v souborech z allowlistu
// (lib/conflict-allowlist.mjs). PR-CONFLICT-1b. Volá ho preparePr (lib/captain.mjs), když update-branch vrátí 422 „merge conflict“.
//
// Postup (vše v čerstvém klonu v dočasné složce, ne v checkoutu jobu):
//   1. hlavička PR == ta, kterou viděl kapitán (jinak se nic nedělá),
//   2. `git merge origin/<base>` do větve PR,
//   3. konflikt v .github/workflows/ NEBO master přináší změnu workflow → odloženo (push tokenem bez `workflows` by GitHub odmítl, #438);
//      na cestě „workflow“ (CAPTAIN-WF-1, token s právem workflows po schválení vlastníkem) se změna workflow z masteru pushnout smí,
//      konflikt PŘÍMO ve workflow se ale dál neřeší (odloženo, ruční merge),
//   4. konfliktní soubory ⊆ allowlist, jinak ship-blocked se seznamem,
//   5. strategie podle allowlistu (master / union / generated), u `generated` pak generátory z APP repa (docs-generate, anchor-status),
//   6. generátory smí změnit jen soubory se strategií `generated`, jinak ship-blocked,
//   7. commit „captain: vyřešen konflikt ve vygenerovaných souborech (…)“, OBYČEJNÝ push (žádný force) do větve PR.
//
// 🔒 Kód z PR se tu NESPOUŠTÍ: git merge bez hooků (čerstvý `git init`), merge drivery a filtry z .gitattributes bez konfigurace
// v .git/config nic nedělají a generátory jsou z masteru APP repa — strom PR jen čtou jako data.
// Token se do gitu dává přes proměnné prostředí GIT_CONFIG_* (ne v URL ani v argumentech příkazu).

import { spawnSync } from 'node:child_process';
import { mkdtempSync, mkdirSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { matchRule, isWorkflowPath, CONFLICT_ALLOWLIST } from './conflict-allowlist.mjs';
import { gitHeaderKey, gitRemote } from '#core/github/host.mjs';

export const COMMIT_SUBJECT_PREFIX = 'captain: vyřešen konflikt ve vygenerovaných souborech';
export const BOT_NAME = 'github-actions[bot]';
export const BOT_EMAIL = '41898282+github-actions[bot]@users.noreply.github.com';

/** git ve složce `cwd`; `env` se přidá k čistému prostředí (bez zděděných GIT_*). Vrací { code, stdout, stderr }. */
export function makeGit(cwd, env = {}) {
  const base = Object.fromEntries(Object.entries(process.env).filter(([k]) => !k.startsWith('GIT_')));
  return (args, { allowFail = false, input } = {}) => {
    const r = spawnSync('git', args, { cwd, env: { ...base, GIT_TERMINAL_PROMPT: '0', ...env }, encoding: 'utf8', input, maxBuffer: 64 * 1024 * 1024 });
    const out = { code: r.status ?? 1, stdout: r.stdout ?? '', stderr: r.stderr ?? String(r.error?.message ?? '') };
    if (!allowFail && out.code !== 0) { const e = new Error(`git ${args.join(' ')} → ${out.code}: ${out.stderr.trim().slice(0, 400)}`); e.git = out; throw e; }
    return out;
  };
}

/** Hlavička Authorization jen pro adresu GitHubu projektu přes GIT_CONFIG_* (token se neobjeví v argumentech ani v remote URL). */
export function authEnv(token, { host } = {}) {
  if (!token) return {};
  return {
    GIT_CONFIG_COUNT: '1',
    GIT_CONFIG_KEY_0: gitHeaderKey(host),
    GIT_CONFIG_VALUE_0: `AUTHORIZATION: basic ${Buffer.from(`x-access-token:${token}`).toString('base64')}`,
  };
}

// ── Vygenerované oblasti ─────────────────────────────────────────────────────────────────────────────────────────────

/**
 * Text bez vygenerovaných oblastí: obsah bloků GENERATED (včetně hlavičky s generated_at / source_hash), banner
 * ANCHOR-STATUS, jednořádkové značky ANCHOR-STATUS-INLINE (+ jejich řádek `> …`) a pole `anchor_status:` ve frontmatteru.
 * Dvě verze souboru, které se liší JEN v těchto oblastech, dají stejný výsledek.
 */
export function stripGenerated(text) {
  return String(text)
    .replace(/<!--\s*GENERATED:([\w.-]+)\s+START[\s\S]*?<!--\s*GENERATED:\1\s+END\s*-->/g, '<!-- GENERATED:$1 -->')
    .replace(/<!--\s*ANCHOR-STATUS:START\s*-->[\s\S]*?<!--\s*ANCHOR-STATUS:END\s*-->\n?/g, '')
    .replace(/<!--\s*ANCHOR-STATUS-INLINE\s*-->\n(?:>[^\n]*\n?)?/g, '')
    .replace(/^anchor_status:[^\n]*\n/m, '');
}

// ── Union řádků tabulky (registr zapojení) ───────────────────────────────────────────────────────────────────────────

const MARK_OURS = /^<{7}(?: |$)/;
const MARK_SEP = /^={7}$/;
const MARK_THEIRS = /^>{7}(?: |$)/;
const isRowOrBlank = (l) => l.trim() === '' || l.trimStart().startsWith('|');

/**
 * Výstup `git merge-file` se značkami (ours = PR, theirs = master) → union: v každém konfliktu nejdřív řádky masteru,
 * pak řádky PR, které master nemá. Jen řádky tabulky a prázdné řádky; ID řádku (1. buňka) musí zůstat jedinečné.
 * @returns { text } | { problem }
 */
export function unionFromMarked(marked) {
  const lines = marked.split('\n');
  const out = [];
  for (let i = 0; i < lines.length; i += 1) {
    if (!MARK_OURS.test(lines[i])) { out.push(lines[i]); continue; }
    const ours = [];
    const theirs = [];
    let j = i + 1;
    for (; j < lines.length && !MARK_SEP.test(lines[j]); j += 1) ours.push(lines[j]);
    for (j += 1; j < lines.length && !MARK_THEIRS.test(lines[j]); j += 1) theirs.push(lines[j]);
    if (j >= lines.length) return { problem: 'neúplné značky konfliktu' };
    const bad = [...ours, ...theirs].find((l) => !isRowOrBlank(l));
    if (bad !== undefined) return { problem: `konflikt mimo řádky tabulky („${bad.trim().slice(0, 60)}“)` };
    out.push(...theirs, ...ours.filter((l) => l.trim() === '' || !theirs.includes(l)));
    i = j;
  }
  const text = out.join('\n');
  const ids = new Map();
  for (const l of text.split('\n')) {
    const m = l.match(/^\|\s*([^|]*?)\s*\|/);
    if (!m || m[1] === '' || m[1] === '#' || /^:?-+:?$/.test(m[1])) continue;
    ids.set(m[1], (ids.get(m[1]) ?? 0) + 1);
  }
  const dup = [...ids].filter(([, c]) => c > 1).map(([id]) => id);
  if (dup.length) return { problem: `řádek ${dup.join(', ')} upravily obě strany (ID by bylo dvakrát)` };
  return { text };
}

// ── Řešení konfliktu ve složce s rozpracovaným merge ────────────────────────────────────────────────────────────────

/** Obsah souboru ve stage 1/2/3 indexu (base / ours = PR / theirs = master), nebo null. */
function stage(git, n, path) {
  const r = git(['show', `:${n}:${path}`], { allowFail: true });
  return r.code === 0 ? r.stdout : null;
}

/** `git merge-file -p` nad třemi texty (ours = PR, base, theirs = master); `mode` = '--ours' | '--theirs' | ''. */
function mergeFile(git, tmp, { base, ours, theirs }, mode) {
  const f = (name, text) => { const p = join(tmp, name); writeFileSync(p, text ?? ''); return p; };
  const args = ['merge-file', '-p', ...(mode ? [mode] : []), '-L', 'PR', '-L', 'base', '-L', 'master', f('ours', ours), f('base', base), f('theirs', theirs)];
  const r = git(args, { allowFail: true });
  if (r.code < 0 || r.code > 127) throw new Error(`git merge-file selhal: ${r.stderr.trim()}`);
  return r.stdout;
}

/**
 * Rozpracovaný merge (`git merge` skončil konfliktem) ve složce `git` → vyřešené a přidané soubory, nebo důvod.
 * Nic necommituje. @returns { ok: true, files: [{ path, strategy }], needGenerators } | { ok: false, reason, files? }
 */
export function resolveIndex(git, conflicted, { allowlist = CONFLICT_ALLOWLIST, workdir } = {}) {
  const rules = conflicted.map((path) => ({ path, rule: matchRule(path, allowlist) }));
  const outside = rules.filter((r) => !r.rule).map((r) => r.path);
  if (outside.length) return { ok: false, reason: `konflikt mimo allowlist vygenerovaných souborů: ${outside.join(', ')}`, files: outside };

  const tmp = mkdtempSync(join(tmpdir(), 'captain-merge-'));
  try {
    const files = [];
    for (const { path, rule } of rules) {
      const s = { base: stage(git, 1, path), ours: stage(git, 2, path), theirs: stage(git, 3, path) };
      if (rule.strategy === 'master') {
        if (s.theirs === null) git(['rm', '-q', '--', path]);
        else { writeFileSync(join(workdir, path), s.theirs); git(['add', '--', path]); }
      } else if (rule.strategy === 'union') {
        if (s.ours === null || s.theirs === null) return { ok: false, reason: `${path}: jedna strana soubor smazala — union nejde` };
        const u = unionFromMarked(mergeFile(git, tmp, s, ''));
        if (u.problem) return { ok: false, reason: `${path}: ${u.problem}`, files: [path] };
        writeFileSync(join(workdir, path), u.text);
        git(['add', '--', path]);
      } else if (rule.strategy === 'generated') {
        if (s.ours === null || s.theirs === null) return { ok: false, reason: `${path}: jedna strana soubor smazala — nejde o vygenerovaný blok` };
        const asPr = mergeFile(git, tmp, s, '--ours');
        const asMaster = mergeFile(git, tmp, s, '--theirs');
        if (stripGenerated(asPr) !== stripGenerated(asMaster)) return { ok: false, reason: `${path}: konflikt i mimo vygenerované bloky a bannery kotev`, files: [path] };
        writeFileSync(join(workdir, path), asMaster);
        git(['add', '--', path]);
      } else {
        return { ok: false, reason: `${path}: neznámá strategie „${rule.strategy}“ v allowlistu` };
      }
      files.push({ path, strategy: rule.strategy });
    }
    return { ok: true, files, needGenerators: files.some((f) => f.strategy === 'generated') };
  } finally {
    rmSync(tmp, { recursive: true, force: true });
  }
}

/** Seznam souborů do commitu / komentáře: „a, b, c“ (nejvýš 6, pak „+N“). */
export const fileList = (files) => {
  const names = files.map((f) => (typeof f === 'string' ? f : f.path));
  return names.length > 6 ? `${names.slice(0, 6).join(', ')} +${names.length - 6}` : names.join(', ');
};

/**
 * Sloučí `ref` (master nebo prefix dávky) do právě checkoutnuté větve (HEAD) a vyřeší konflikt v souborech z allowlistu. Nic necommituje.
 * Používá ho resolveConflict (update-branch s konfliktem) i dávka (lib/batch-build.mjs, AD): v obou případech je HEAD větev PR a `ref`
 * to, co se do ní slučuje, takže strategie allowlistu (ours = PR, theirs = master) platí stejně.
 * @returns { ok: true, clean: true }                          — merge je čistý (nebyl konflikt), rozpracovaný merge zůstává v indexu
 *          { ok: true, clean: false, files }                  — konflikt vyřešen, vše přidáno do indexu
 *          { ok: false, deferred?, how?, reason, files? }
 * @param workflowsAllowed  true jen na cestě „workflow“ (CAPTAIN-WF-1): změnu workflow z masteru smí pushnout do větve PR. Dávka (AD) ho nikdy nenastavuje.
 */
export async function mergeAndResolve({ git, workdir, ref, generators, allowlist = CONFLICT_ALLOWLIST, workflowsAllowed = false }) {
  // Master přináší změnu workflow → push tokenem bez `workflows` GitHub odmítne; stejný případ jako 403 z update-branch (#438).
  const wf = git(['diff', '--name-only', `HEAD...${ref}`, '--', '.github/workflows/']).stdout.split('\n').filter(Boolean);

  const m = git(['-c', 'merge.conflictStyle=merge', '-c', `user.name=${BOT_NAME}`, '-c', `user.email=${BOT_EMAIL}`, 'merge', '--no-ff', '--no-commit', '--no-edit', ref], { allowFail: true });
  const conflicted = git(['diff', '--name-only', '--diff-filter=U']).stdout.split('\n').filter(Boolean);
  if (m.code !== 0 && conflicted.length === 0) return { ok: false, reason: `git merge selhal: ${(m.stderr || m.stdout).trim().slice(0, 200)}` };
  if (conflicted.length === 0) return { ok: true, clean: true };

  const wfConflict = conflicted.filter(isWorkflowPath);
  if (wfConflict.length) return { ok: false, deferred: true, how: 'workflows-conflict', reason: `odloženo (konflikt ve workflow: ${wfConflict.join(', ')})`, files: wfConflict };
  if (wf.length && !workflowsAllowed) return { ok: false, deferred: true, how: 'workflows', reason: 'odloženo (workflow, ruční update-branch)' };

  const r = resolveIndex(git, conflicted, { allowlist, workdir });
  if (!r.ok) return r;

  if (r.needGenerators) {
    const before = new Set(git(['status', '--porcelain']).stdout.split('\n').filter(Boolean));
    const g = await generators(workdir, r.files);
    if (!g.ok) return { ok: false, reason: `generátor selhal: ${g.reason}`, files: r.files.map((f) => f.path) };
    // Generátor smí sáhnout jen na soubory se strategií `generated` (bloky GENERATED a bannery), nic jiného.
    const changed = git(['status', '--porcelain', '--untracked-files=all']).stdout.split('\n').filter((l) => l && !before.has(l)).map((l) => l.slice(3));
    const foreign = changed.filter((p) => matchRule(p, allowlist)?.strategy !== 'generated');
    if (foreign.length) return { ok: false, reason: `generátor změnil soubor mimo vygenerované oblasti: ${foreign.join(', ')}` };
    if (changed.length) git(['add', '--', ...changed]);
  }

  const left = git(['diff', '--name-only', '--diff-filter=U']).stdout.split('\n').filter(Boolean);
  if (left.length) return { ok: false, reason: `konflikt zůstal nevyřešený: ${left.join(', ')}` };
  return { ok: true, clean: false, files: r.files };
}

/**
 * Celé řešení nad PŘIPRAVENÝM klonem (`git` ve složce webu, remote `origin` s master a větví PR).
 * @param generators async (workdir, files) => { ok: true } | { ok: false, reason } — přegeneruje vygenerované oblasti
 * @returns { ok: true, sha, files } | { ok: false, deferred?, how?, reason, files? }
 */
export async function resolveConflict({ git, workdir, baseRef, headRef, headSha, generators, allowlist = CONFLICT_ALLOWLIST, push = true, workflowsAllowed = false }) {
  git(['checkout', '-q', '-B', 'captain-pr', `refs/remotes/origin/${headRef}`]);
  const head = git(['rev-parse', 'HEAD']).stdout.trim();
  if (head !== headSha) return { ok: false, reason: `větev PR se mezitím změnila (${headSha.slice(0, 8)} → ${head.slice(0, 8)})` };

  const r = await mergeAndResolve({ git, workdir, ref: `refs/remotes/origin/${baseRef}`, generators, allowlist, workflowsAllowed });
  if (!r.ok) return r;
  // GitHub hlásil konflikt, lokální merge je čistý: nesoulad se neřeší naslepo (nic se nepushne).
  if (r.clean) return { ok: false, reason: 'GitHub hlásí konflikt, ale lokální merge je čistý — neřeší se automaticky' };

  const subject = `${COMMIT_SUBJECT_PREFIX} (${fileList(r.files)})`;
  const body = ['Kapitán sloučení (release train) sloučil master do větve PR a vyřešil konflikt jen v souborech z allowlistu', 'scripts/release/lib/conflict-allowlist.mjs:', ...r.files.map((f) => `- ${f.path} (${f.strategy})`)].join('\n');
  git(['-c', `user.name=${BOT_NAME}`, '-c', `user.email=${BOT_EMAIL}`, 'commit', '-q', '--no-verify', '-m', subject, '-m', body]);
  const sha = git(['rev-parse', 'HEAD']).stdout.trim();

  if (push) {
    // Obyčejný push: když se větev mezitím pohnula, GitHub ho odmítne a kapitán nic nepřepíše.
    const p = git(['push', '-q', 'origin', `HEAD:refs/heads/${headRef}`], { allowFail: true });
    if (p.code !== 0) {
      const msg = `${p.stderr}${p.stdout}`;
      if (/workflows?`?\s+(scope|permission)/i.test(msg) && workflowsAllowed) return { ok: false, deferred: true, how: 'workflows-setup', reason: 'odloženo (workflow, identita s právem workflows není připravená)', detail: 'token CAPTAIN_WORKFLOWS_TOKEN nemá právo Workflows (Read and write)' };
      if (/workflows?`?\s+(scope|permission)/i.test(msg)) return { ok: false, deferred: true, how: 'workflows', reason: 'odloženo (workflow, ruční update-branch)' };
      return { ok: false, reason: `push vyřešeného konfliktu odmítnut: ${msg.trim().split('\n').slice(-2).join(' ').slice(0, 200)}` };
    }
  }
  return { ok: true, sha, files: r.files, subject };
}

/** Default: no project generators — a conflict that needs generation fails closed. */
export const noGenerators = async () => ({ ok: false, reason: 'no generators configured for this project' });

// ── Produkční zapojení (GitHub Actions, job prepare) ─────────────────────────────────────────────────────────────────

/**
 * Resolver pro preparePr: čerstvý klon projektu v dočasné složce, pak resolveConflict.
 * @param token     token kapitána (github.token: contents write, BEZ workflows) — fetch + push webu;
 *                  na cestě „workflow“ CAPTAIN_WORKFLOWS_TOKEN (jen v jobu s environmentem captain-workflows, po schválení)
 * @param generators  async (workdir, files) => { ok } — projektové generátory (jádro žádné nezná; bez nich selže strategie `generated`)
 * @param allowlist   projektová allowlist pravidla (výchozí prázdná)
 * @param workflowsAllowed  true jen s tokenem cesty „workflow“: změnu workflow z masteru smí pushnout do větve PR
 */
export function githubConflictResolver({ repo, token, generators = noGenerators, allowlist = CONFLICT_ALLOWLIST, root, remoteUrl, workflowsAllowed = false, host } = {}) {
  return async (pull) => {
    const dir = root ?? mkdtempSync(join(process.env.RUNNER_TEMP ?? tmpdir(), 'captain-conflict-'));
    const web = join(dir, 'project');
    try {
      mkdirSync(web, { recursive: true });
      const git = makeGit(web, authEnv(token, { host }));
      git(['init', '-q']);
      git(['remote', 'add', 'origin', remoteUrl ?? gitRemote(repo, host)]);
      git(['fetch', '-q', '--no-tags', '--filter=blob:none', 'origin', `+refs/heads/${pull.base.ref}:refs/remotes/origin/${pull.base.ref}`, `+refs/heads/${pull.head.ref}:refs/remotes/origin/${pull.head.ref}`]);
      return await resolveConflict({ git, workdir: web, baseRef: pull.base.ref, headRef: pull.head.ref, headSha: pull.head.sha, generators, allowlist, workflowsAllowed });
    } catch (err) {
      return { ok: false, reason: `řešení konfliktu spadlo: ${String(err.message).slice(0, 200)}` };
    } finally {
      if (!root) rmSync(dir, { recursive: true, force: true });
    }
  };
}
