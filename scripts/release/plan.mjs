// scripts/release/plan.mjs — pure part of the release plan (T9a, issue #233): checks the references of a release and builds the git commands. Pushes nothing.
// The reference the users pin: generated workflows use `v<package.json version>` (`defaultRef` in core/init/init.mjs), the actions and reusable workflows inside the DEVELOPMENT tree say
// `@v<major>`, a placeholder that publish-public.mjs rewrites to the full tag. T88a (#820): since 0.4.0 no release makes, moves or needs the public tag `v<major>` (it stays at 0.3.2 for old projects).
import { t } from '#core/i18n/index.mjs';

export const SEMVER = /^(\d+)\.(\d+)\.(\d+)$/;
export const TAG_REMOTE = 'origin';
/** `uses: <owner>/teamwain/<path>@<ref>` — the references of teamwain to itself (workflows and composite actions). */
const SELF_USES = /uses:\s*[^\s/]+\/teamwain\/[^\s@]+@(\S+)/;

/** The release notes must carry the section the weekly `update` workflow of projects sends to users (T12c). */
export const USER_SECTION = /^##[ \t]+(Pro uživatele|For users)[ \t]*$/m;
export const hasUserSection = (notes) => USER_SECTION.test(String(notes ?? ''));

/** T221 (#1464): the public CHANGELOG.md names the version (`## X.Y.Z`, a date may follow) and keeps nothing under "Unreleased". @returns {string[]} keys of `release.*` */
export function changelogProblems(text, version) {
  const heads = [...String(text ?? '').matchAll(/^##[ \t]+\[?([^\s\]]+)/gm)].map((m) => m[1]);
  return [...(heads.includes(version) ? [] : ['check.changelogMissing']), ...(heads.some((h) => /^unreleased$/i.test(h)) ? ['check.changelogUnreleased'] : [])];
}

/** @returns {{ tag: string, major: string } | null} `0.1.0` -> `{ tag: 'v0.1.0', major: 'v0' }` */
export function tagsOf(version) {
  const m = SEMVER.exec(String(version));
  return m ? { tag: `v${version}`, major: `v${m[1]}` } : null;
}

/** Self references of teamwain in `files` ({ path: text }) -> [{ file, ref }] (commented lines ignored). */
export function selfRefs(files) {
  const out = [];
  for (const [file, text] of Object.entries(files)) for (const line of String(text).split('\n')) { const m = !line.trimStart().startsWith('#') && SELF_USES.exec(line); if (m) out.push({ file, ref: m[1] }); }
  return out;
}

/**
 * @param {{ version: string, sha?: string, files: Record<string,string>, packageVersion: string, main?: { state: 'green'|'red'|'unknown', detail?: string }, existingTags?: string[], notes?: string, changelog?: string, lang?: string }} i
 * @returns {{ ok: boolean, lines: string[], commands: string[] }}
 */
export function releasePlan({ version, sha, files, packageVersion, main = { state: 'unknown', detail: 'not checked' }, existingTags = [], notes, changelog, lang = 'en' }) {
  const T = (k, v) => t(`release.${k}`, v, lang);
  const tags = tagsOf(version);
  if (!tags) return { ok: false, lines: [`✗ ${T('check.semver', { version })}`], commands: [] };
  const { tag, major } = tags;
  const problems = [];
  const good = [];
  if (!sha) problems.push(T('check.shaMissing'));
  const short = (sha ?? '').slice(0, 12);
  const refs = selfRefs(files);
  if (!refs.length) problems.push(T('check.noRefs'));
  for (const r of refs.filter((x) => x.ref !== major)) problems.push(T('check.refMismatch', { file: r.file, ref: r.ref, major }));
  if (refs.length && refs.every((x) => x.ref === major)) good.push(T('ok.refs', { n: refs.length, major }));
  const want = tagsOf(packageVersion);
  if (want?.tag !== tag) problems.push(T('check.defaultRef', { version: packageVersion, tag: want?.tag ?? packageVersion, want: tag }));
  else good.push(T('ok.defaultRef', { tag }));
  if (existingTags.includes(tag)) problems.push(T('check.tagExists', { tag, detail: 'refs/tags/' + tag }));
  if (notes === undefined) problems.push(T('check.notesMissing'));
  else if (!hasUserSection(notes)) problems.push(T('check.notesNoUserSection'));
  else good.push(T('ok.notes'));
  const log = changelogProblems(changelog, version);
  if (log.length) problems.push(...log.map((k) => T(k, { version })));
  else good.push(T('ok.changelog', { version }));
  if (main.state === 'red') problems.push(T('check.mainRed', { sha: short, detail: main.detail ?? '' }));
  else if (main.state === 'unknown') problems.push(T('check.mainUnknown', { sha: short, detail: main.detail ?? '' }));
  else good.push(T('ok.main', { sha: short }));
  const lines = [T('title', { tag, sha: short || '?' }), ...good.map((l) => `✓ ${l}`), ...problems.map((l) => `✗ ${l}`)];
  if (problems.length) return { ok: false, lines: [...lines, '', T('blocked')], commands: [] };
  // The full tag is annotated and created once; no existing tag is ever moved.
  const commands = [
    `git fetch ${TAG_REMOTE} main`,
    `git tag -a ${tag} ${sha} -m "teamwain ${version}"`,
    `git push ${TAG_REMOTE} ${tag}`,
  ];
  return { ok: true, lines: [...lines, '', T('commands'), ...commands.map((c) => `  ${c}`), '', T('after', { tag })], commands };
}

// ---- T22b (#442): the live test (e2e-live.yml) is a condition of the public release. Pure part: it decides from data the caller has read (GET only). ----
export const LIVE_WORKFLOW = 'e2e-live.yml';
/** A change in these paths means the live test of an older commit proves nothing about this one. */
export const LIVE_RELEVANT = [/^templates\//, /^actions\//, /^\.github\/workflows\/teamwain-/];
export const MIN_SKIP_REASON = 10;
/** The workflow names its run `E2E · Live · profiles=<value>` (run-name), so the GET of the runs tells which profiles ran. */
export const liveProfilesOf = (title) => /profiles=(\S+)\s*$/.exec(String(title ?? ''))?.[1] ?? null;
export const liveRelevantFile = (file) => LIVE_RELEVANT.some((re) => re.test(file));
export const liveRunCommand = (repo) => `gh workflow run ${LIVE_WORKFLOW} --repo ${repo} --ref main -f profiles=all`;

/** `--skip-live-test <reason>`: a real reason or nothing. @returns {{ ok: boolean, reason?: string, problem?: string }} */
export function skipReason(value) {
  const reason = String(value ?? '').trim();
  return reason.length >= MIN_SKIP_REASON ? { ok: true, reason } : { ok: false, problem: `--skip-live-test needs a reason of at least ${MIN_SKIP_REASON} characters (it goes to the release notes)` };
}

/** The reason is written as its own last section, so it can never end up inside the "Pro uživatele" section the users read. */
export const notesWithSkip = (notes, reason) => `${String(notes).replace(/\s+$/, '')}\n\n## Živý test\n- Přeskočen (--skip-live-test): ${reason}\n`;

/**
 * @param {{ sha: string, repo: string, runs: object[], changedSince: (runSha: string) => { ok: boolean, files?: string[], problem?: string } }} i
 * `runs` = workflow runs of e2e-live.yml on main, newest first. Only a run of ALL profiles counts; the newest such run decides (a newer red one is not hidden by an older green one).
 * @returns {string[]} problems (empty = the release may go on)
 */
export function liveGateProblems({ sha, repo, runs, changedSince }) {
  const how = `Run it: ${liveRunCommand(repo)}`;
  const all = (runs ?? []).filter((r) => liveProfilesOf(r.display_title ?? r.name) === 'all');
  const run = all[0];
  if (!run) return [`no live test of all profiles on main found (${(runs ?? []).length} runs read; a partial run does not count). ${how}`];
  if (run.status !== 'completed') return [`the newest live test of all profiles is not finished (${run.status}). Wait for it, or: ${how}`];
  if (run.conclusion !== 'success') return [`the newest live test of all profiles ended ${run.conclusion} (${run.html_url ?? 'no link'}). Fix the profiles, then: ${how}`];
  if (run.head_sha === sha) return [];
  const diff = changedSince(run.head_sha);
  if (!diff.ok) return [`cannot tell what changed since the green live test at ${String(run.head_sha).slice(0, 12)}: ${diff.problem}. ${how}`];
  const hit = diff.files.filter(liveRelevantFile);
  if (hit.length) return [`the green live test is of an older commit (${String(run.head_sha).slice(0, 12)}) and ${hit.length} files that it covers changed since (${hit.slice(0, 3).join(', ')}${hit.length > 3 ? ', …' : ''}). ${how}`];
  return [];
}
