// core/rename/migrate.mjs — `teamwain migrate` (T63b+c, #607): moves an existing project from the old names (tovarna) to Teamwain.
// Files: tovarna.*.json → teamwain.*.json, .github/workflows/tovarna-*.yml → teamwain-*.yml, .tovarna/ → .teamwain/ (and every other
// path segment that starts with `tovarna`), then the contents of the files Teamwain owns in the project (workflows, config, deploy data,
// agent rules, the state directory) by the ONE table core/rename/map.mjs, incl. `uses: moodal-sro/tovarna/…` → `teamwain/teamwain/…`,
// and (T63e, #622) the references of library workflows `…/teamwain-<x>.yml@` → `…/teamwain-lib-<x>.yml@` (core/rename/lib-names.mjs; also for projects already on teamwain-*).
// What git cannot change (labels, repository variables / secrets, environments) is printed as `gh` commands. Dry run by default.
import { existsSync, mkdirSync, readFileSync, readdirSync, renameSync, statSync, writeFileSync } from 'node:fs';
import { dirname, join, relative, sep } from 'node:path';
import { renamePath, renameText, isProsePath, OLD } from './map.mjs';
import { LIB_NAMES_SINCE, isShaRef, hasOldLibUses, oldRepoPins, renameLibUses, staleLibPins } from './lib-names.mjs';

const SKIP_DIRS = new Set(['.git', 'node_modules']);
const BINARY = /\.(png|jpe?g|gif|ico|webp|woff2?|ttf|otf|zip|gz|pdf)$/i;
/** Files whose contents Teamwain owns in a project (after the move). Anything else is only reported, never rewritten. */
export const OWNED = Object.freeze([
  /^teamwain\.[^/]+\.json$/, /^\.teamwain\//, /^\.github\/workflows\/[^/]+\.ya?ml$/, /^\.github\/ISSUE_TEMPLATE\//, /^\.github\/pull_request_template\.md$/,
  /^deploy\//, /^\.claude\//, /^\.devcontainer\//, /^(CLAUDE|AGENTS|GEMINI)\.md$/, /^\.github\/copilot-instructions\.md$/, /^docs\/instalace\.md$/, /^package\.json$/,
]);
const owned = (p) => OWNED.some((re) => re.test(p));

function* walk(root, dir = root) {
  for (const name of readdirSync(dir).sort()) {
    if (SKIP_DIRS.has(name)) continue;
    const p = join(dir, name);
    if (statSync(p).isDirectory()) yield* walk(root, p);
    else yield relative(root, p).split(sep).join('/');
  }
}

const uniq = (xs) => [...new Set(xs)].sort();
const grab = (texts, re, i = 1) => uniq(texts.flatMap((t) => [...t.matchAll(re)].map((m) => m[i])));

/** What git cannot do: names found in the OLD texts. */
export function manualSteps(texts, { stale = [] } = {}) {
  const variables = grab(texts, /\bvars\.(TOVARNA_[A-Z0-9_]+)/g);
  const secrets = grab(texts, /\bsecrets\.(TOVARNA_[A-Z0-9_]+)/g);
  const environments = grab(texts, /[eE]nvironment['"]?\s*[:=]\s*['"]?(tovarna-[\w-]+)/g);
  const labels = grab(texts, /(?<![\w-])(tovarna:[a-z][\w-]*)/g);
  return { variables, secrets, environments, labels, updateFirst: stale };
}

/** gh commands for the manual steps (values of secrets cannot be read: they are set again from where you keep them). */
export function manualCommands({ variables, secrets, environments, labels, updateFirst = [] }) {
  const to = (s) => renameText(s);
  return [
    ...labels.map((l) => `gh label edit "${l}" --name "${to(l)}"`),
    ...variables.map((v) => `gh variable set ${to(v)} --body "$(gh variable get ${v})" && gh variable delete ${v}`),
    ...secrets.map((s) => `gh secret set ${to(s)}   # value from your password manager (secrets cannot be read), then: gh secret delete ${s}`),
    ...environments.map((e) => `# environment ${e} → ${to(e)}: create it in Settings → Environments with the same reviewers and secrets, then delete ${e}`),
    ...updateFirst.map((r) => `# workflows pinned to ${isShaRef(r) ? `the SHA ${r}` : r} keep the old file names (${isShaRef(r) ? 'offline we cannot tell whether that commit has' : 'that release has no'} teamwain-lib-* files): first change @${r} to @${LIB_NAMES_SINCE} (or newer) in .github/workflows, then run \`teamwain migrate --apply\` again`),
  ];
}

/**
 * The plan (pure read). @param {string} root the project directory
 * @returns {{ moves: {from: string, to: string}[], edits: {path: string, before: string, after: string}[], manual: ReturnType<typeof manualSteps>, leftovers: string[], blocked: {ref: string, files: string[]}[] }} `blocked` = pins to change first
 */
export function planMigration(root) {
  const files = [...walk(root)];
  const moves = files.map((from) => ({ from, to: renamePath(from) })).filter((m) => m.to !== m.from);
  const conflicts = moves.filter((m) => existsSync(join(root, m.to)));
  if (conflicts.length) throw new Error(`migrate: target exists already: ${conflicts.map((m) => m.to).join(', ')}`);
  const target = new Map(files.map((f) => [f, renamePath(f)]));
  const edits = [];
  const oldTexts = [];
  const stale = new Set();
  const blocked = new Map(); // ref → files that pin it
  const leftovers = [];
  for (const [from, to] of target) {
    if (BINARY.test(from)) continue;
    const before = readFileSync(join(root, from), 'utf8');
    if (before.includes('\u0000') || !(before.toLowerCase().includes(OLD) || hasOldLibUses(before))) continue; // binary or nothing to do
    if (!owned(to)) { leftovers.push(to); continue; }
    oldTexts.push(before);
    for (const r of oldRepoPins(before)) blocked.set(r, [...(blocked.get(r) ?? []), from]);
    const renamed = renameText(before, { prose: isProsePath(to) });
    for (const r of staleLibPins(renamed)) stale.add(r); // T63e: an exact tag older than LIB_NAMES_SINCE (and v0, a SHA) keeps the old name (that release has no teamwain-lib-* files)
    const after = renameLibUses(renamed); // T63e: uses: …/teamwain-<x>.yml@ → teamwain-lib-<x>.yml@
    if (after !== before) edits.push({ path: to, before, after });
  }
  return { moves, edits, manual: manualSteps(oldTexts, { stale: [...stale].filter((r) => !blocked.has(r)).sort() }), leftovers, blocked: [...blocked].sort(([a], [b]) => a.localeCompare(b)).map(([ref, files]) => ({ ref, files })) };
}

/** Writes the plan (moves first, then the new contents at the new paths). */
export function applyMigration(root, plan) {
  for (const { from, to } of plan.moves) { mkdirSync(dirname(join(root, to)), { recursive: true }); renameSync(join(root, from), join(root, to)); }
  for (const { path, after } of plan.edits) writeFileSync(join(root, path), after);
}

const count = (s) => (s.match(/tovarna/gi) ?? []).length;

/** What to do before the rename can run: the pinned release reads only the old names, so renaming the project under it would stop its automation. */
const blockedLines = (pins) => [`first change ${pins.map((p) => `@${p.ref}`).join(', ')} to @${LIB_NAMES_SINCE} (or newer) in the files below: that release knows only the old names, so the renamed project would stop working.`,
  ...uniq(pins.flatMap((p) => p.files)).map((f) => `  ${f}`),
  'Then run the same command again.'];

/** Report lines of a plan. */
export function planLines(plan, { apply }) {
  const head = apply ? 'teamwain migrate: applied' : 'teamwain migrate --dry-run (nothing written; add --apply to write)';
  const lines = [head, `files to rename: ${plan.moves.length}`, ...plan.moves.map((m) => `  ${m.from} → ${m.to}`),
    `files to rewrite: ${plan.edits.length}`, ...plan.edits.map((e) => `  ${e.path} (${count(e.before)} old names)`)];
  const cmds = manualCommands(plan.manual);
  lines.push(`by hand on GitHub (labels, variables, secrets, environments): ${cmds.length}`, ...cmds.map((c) => `  ${c}`));
  if (plan.leftovers.length) lines.push(`not rewritten (not a Teamwain file; check by hand): ${plan.leftovers.length}`, ...plan.leftovers.map((p) => `  ${p}`));
  lines.push('note: issues and comments keep the old hidden markers (<!-- tovarna-… -->); Teamwain reads only the new ones, so re-create an open setup / idea issue if it stalls.');
  return lines;
}

/** `teamwain migrate [--dir P] [--apply]` → { code, lines }. Exit 0 ok (also when there is nothing to migrate), 2 a target path exists already or a pin must be changed first. */
export function runMigrate({ dir = '.', apply = false } = {}) {
  let plan;
  try { plan = planMigration(dir); } catch (e) { return { code: 2, lines: [e.message] }; }
  if (apply && plan.blocked.length) return { code: 2, lines: ['teamwain migrate: nothing written', ...blockedLines(plan.blocked)] };
  if (apply) applyMigration(dir, plan);
  return { code: 0, lines: [...(plan.blocked.length ? ['--apply will not run yet:', ...blockedLines(plan.blocked)] : []), ...planLines(plan, { apply })] };
}
