// bin/commands/update.mjs — `teamwain update [--dir P] [--language en|cs|de]`: the whole update of a project to THIS version (`sync`), and one answer: may it be merged?
// Claude runs it when the person pressed "Update" in the wizard (docs/update-with-claude.md). It only writes files in the working copy: no commit, no push, no pull request, no network.
// It starts from a clean working copy, so everything that differs afterwards was written by this command and can be compared with the files of the pull request.
// It never renames anything (`migrate`): a word of the old product name may be the person's own. A project from before the rename has no teamwain.config.json, so it ends with 2.
// Exit: 0 = complete, may be merged once the checks are green (or nothing to do); 1 = written, but a person has to look (their own edits, a big version step, a version that could not be moved, a file git ignores or that is not ours); 2 = nothing usable.
import { spawnSync } from 'node:child_process';
import { runSync } from '#core/init/sync.mjs';
import { defaultRef } from '#core/init/init.mjs';
import { isLanguage, pickLanguage, t } from '#core/i18n/index.mjs';
import { MANIFEST_FILE } from '#core/init/manifest.mjs';
import { loadManifest } from '#core/init/project.mjs';
import { classifyProject, manifestVersion } from '#core/update/installed.mjs';
import { crossesMajor } from '#core/update/project-pins.mjs';
import { compareTags, hasShaPins } from '#core/update/version.mjs';
import { readWorkflows } from '#core/update/workflow-files.mjs';
import { configOf, parse, rootOf } from './common.mjs';

export const USAGE = 'teamwain update [--dir P] [--language en|cs|de]';
const OPTIONS = { language: { type: 'string' } };

/** The changed files of the working copy; null = it is not a git project, or git did not answer. */
function changedFiles(root) {
  const r = spawnSync('git', ['-C', root, 'status', '--porcelain', '-z', '--untracked-files=all', '--no-renames'], { encoding: 'utf8', maxBuffer: 64 * 1024 * 1024 });
  return r.error || r.status !== 0 ? null : r.stdout.split('\0').filter(Boolean).map((l) => l.slice(3)).sort();
}

/** Files of Teamwain that git would leave out without a word: they would never reach the pull request, and the next update would take them for deleted. */
function ignoredFiles(root, ours) {
  const r = spawnSync('git', ['-C', root, 'check-ignore', '--stdin', '-z'], { input: ours.join('\0'), encoding: 'utf8' });
  return r.error || r.status > 1 ? ours : r.stdout.split('\0').filter(Boolean);
}
const managed = (root) => { try { return Object.keys(loadManifest(root).files); } catch { return []; } };
/** Ours = what the manifest names (before or after) and the version numbers in the workflows; anything else has no place in an update. */
const isOurs = (f, ours) => f === MANIFEST_FILE || ours.has(f) || /^\.github\/workflows\/[^/]+\.ya?ml$/.test(f);

export async function main(argv, { env = process.env, write = (s) => console.log(s), ref = defaultRef() } = {}) {
  const { values = {}, positionals = [], error } = parse(argv, OPTIONS);
  const wrong = error ?? (positionals.length ? `unknown argument: ${positionals.join(' ')}` : values.language !== undefined && !isLanguage(values.language) ? '--language en|cs|de expected' : null);
  if (wrong) { write(`${wrong}\nusage: ${USAGE}`); return 2; }
  const root = rootOf(values, env);
  let config;
  try { config = configOf(root); } catch (e) { write(String(e?.message ?? e).split('\n')[0]); return 2; }
  const lang = values.language ?? pickLanguage({ config }), say = (key, params = {}) => write(t(`cli.selfUpdate.${key}`, params, lang));
  const before = changedFiles(root);
  if (before === null || before.length) { say(before ? 'dirty' : 'noGit'); return 2; }
  const was = classifyProject(readWorkflows(root), ref, manifestVersion(root)), from = was.current ?? manifestVersion(root).ref;
  if (hasShaPins(readWorkflows(root))) { say('sha'); return 2; } // somebody chose the exact commit: `sync` would leave the old one there
  if (from && compareTags(from, ref) === 1) { say('newer', { from, ref }); return 2; }
  const had = managed(root);
  const sync = runSync({ dir: root, ref });
  for (const l of sync.lines) write(l);
  if (sync.code !== 0 && sync.code !== 1) { say('failed'); return 2; }
  const files = changedFiles(root) ?? [], left = classifyProject(readWorkflows(root), ref, manifestVersion(root)).status === 'outdated';
  const now = managed(root), ours = new Set([...had, ...now]), ignored = ignoredFiles(root, now), strange = files.filter((f) => !isOurs(f, ours));
  if (!files.length && !left && !ignored.length && sync.code === 0) { say('current', { ref }); return 0; }
  say('files', { count: files.length });
  for (const f of files) write(`  ${f}`);
  const why = [...(sync.code === 1 ? ['conflict'] : []), ...(from && crossesMajor(from, ref) ? ['major'] : []), ...(left ? ['left'] : []), ...(ignored.length ? ['ignored'] : []), ...(strange.length ? ['strange'] : [])];
  for (const k of why) say(k, { ref, files: (k === 'ignored' ? ignored : strange).slice(0, 5).join(', ') });
  say(why.length ? 'person' : 'ready', { ref });
  return why.length ? 1 : 0;
}
