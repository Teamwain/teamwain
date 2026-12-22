// core/update/automerge.mjs - T74e (#684): may the Dependabot PR that moves the teamwain pins merge by itself? Pure: data in, a decision out.
// T24h (#737): the branch of a Dependabot PR can be written to by anyone with write access, so the PR author proves nothing: the pusher, every commit and every pinned SHA are checked too.
// T88a (#820): a pin is worth something only when its tag cannot move, so the target must be a published release that GitHub reports as `immutable` (docs/vydani.md).
// Everything from the PR (login, patch text, refs) is DATA. The answer is `merge: true` only when EVERY condition holds; anything unclear is a "no" with a reason for the log.
import { UPSTREAM_REPO } from './constants.mjs';
import { compareTags, parseTag } from './version.mjs';

export const AUTOMERGE_KEY = 'autoMerge';
export const AUTOMERGE_ON = 'on';
export const DEPENDABOT_LOGIN = 'dependabot[bot]';
// GitHub signs the commits of Dependabot, so it shows up as their committer (`web-flow`).
const COMMITTER_LOGINS = [DEPENDABOT_LOGIN, 'web-flow'];
const WORKFLOW_FILE_RE = /^\.github\/workflows\/[^/]+\.ya?ml$/;
const FULL_SHA_RE = /^[0-9a-f]{40}$/;
// `uses: teamwain/teamwain/<path>@<ref>` with an optional trailing `# vX.Y.Z` comment (the form of a pinned SHA); the whole line, nothing else.
const USES_LINE_RE = new RegExp(`^(\\s*(?:-\\s+)?uses:\\s*${UPSTREAM_REPO.replace('/', '\\/')}\\/[A-Za-z0-9._/-]+@)([A-Za-z0-9._-]+)(?:\\s+#\\s*(v\\d+\\.\\d+\\.\\d+))?\\s*$`);

const no = (why, note) => (note ? { merge: false, why, note } : { merge: false, why });

/** The exact tag a ref stands for (`vX.Y.Z`, or a full SHA with a `# vX.Y.Z` comment); null when it is neither (a moving `v0`, a branch, a bare SHA). */
function versionOf(ref, comment) {
  if (parseTag(ref)) return ref;
  if (FULL_SHA_RE.test(ref) && parseTag(comment)) return comment;
  return null;
}

/** The changed lines (`+` / `-`) of a unified patch, without the file headers, hunk headers and "no newline" marks. */
function changedLines(patch) {
  const added = [];
  const removed = [];
  for (const line of String(patch).split('\n')) {
    if (line.startsWith('@@') || line.startsWith('\\') || line === '') continue;
    if (line.startsWith('+')) added.push(line.slice(1));
    else if (line.startsWith('-')) removed.push(line.slice(1));
  }
  return { added, removed };
}

/** The login of a commit comes from its e-mail address, which anyone can type, so the signature must be verified too (as `dependabot/fetch-metadata` does). */
const byDependabot = (c) => c?.author?.login === DEPENDABOT_LOGIN && COMMITTER_LOGINS.includes(c?.committer?.login) && c?.commit?.verification?.verified === true;

/** Why the branch cannot be trusted as written by Dependabot alone; null when it can. */
function foreignChange({ pr, sender, commits }) {
  if (sender !== DEPENDABOT_LOGIN) return 'the last event of the pull request is not from Dependabot';
  if (!Array.isArray(commits) || commits.length === 0) return 'the commits of the pull request cannot be read';
  if (Number.isInteger(pr.commits) && pr.commits > commits.length) return 'not all commits of the pull request can be read';
  if (!commits.every(byDependabot)) return 'a commit is not a signed commit of Dependabot';
  return null;
}

/** Does the patch of any file move a `uses:` of teamwain? (Is this a pull request the job could ever have merged.) */
export const touchesTeamwain = (files) => (files ?? []).some((f) => {
  const { added, removed } = changedLines(f?.patch ?? '');
  return [...added, ...removed].some((l) => USES_LINE_RE.test(l));
});

/** The `{ sha, tag }` of every newly written SHA pin; the caller resolves each tag in the upstream repository. */
export function shaPins(files) {
  const pins = [];
  for (const f of files ?? []) {
    for (const line of changedLines(f?.patch ?? '').added) {
      const m = USES_LINE_RE.exec(line);
      if (m && FULL_SHA_RE.test(m[2]) && parseTag(m[3])) pins.push({ sha: m[2], tag: m[3] });
    }
  }
  return pins;
}

/** The exact release every added pin moves to (`vX.Y.Z`, also from the comment of a SHA pin); the caller reads each release from the upstream repository. */
export function targetTags(files) {
  const lines = (files ?? []).flatMap((f) => changedLines(f?.patch ?? '').added);
  return [...new Set(lines.map((l) => USES_LINE_RE.exec(l)).map((m) => m && versionOf(m[2], m[3])).filter(Boolean))];
}

/** Why the release of `tag` may not be installed without a person; null when it is published and locked. Anything unclear (no release, another tag, a missing field) is a "no". */
export function releaseProblem(release, tag) {
  if (release?.tag_name !== tag) return `the ${UPSTREAM_REPO} release ${tag} does not exist or cannot be read`;
  if (release.draft !== false) return `the ${UPSTREAM_REPO} release ${tag} is a draft`;
  if (release.prerelease !== false) return `the ${UPSTREAM_REPO} release ${tag} is a pre-release`;
  if (release.immutable !== true) return `the ${UPSTREAM_REPO} release ${tag} is not locked (immutable), so its code could still change`;
  return null;
}

/**
 * @param {{ pr: object, files: { filename: string, status?: string, patch?: string }[], config: object,
 *   sender?: string, commits?: object[], tags?: Record<string, string>, releases?: Record<string, object> }} input  `pr`, `files`, `commits` as the REST API returns them; `sender` is the login of the event; `tags` maps a tag to its commit SHA, `releases` a tag to its release
 * @returns {{ merge: boolean, why: string, note?: 'foreign' | 'sha' | 'release' }}
 */
export function decideAutoMerge({ pr, files, config, sender, commits, tags = {}, releases = {} }) {
  if (config?.updates?.[AUTOMERGE_KEY] !== AUTOMERGE_ON) return no('updates.autoMerge is not "on" (the default is off)');
  if (pr?.user?.login !== DEPENDABOT_LOGIN) return no('the pull request is not from Dependabot');
  if (pr.draft === true) return no('the pull request is a draft');
  const head = pr.head?.repo?.full_name;
  if (!head || head !== pr.base?.repo?.full_name || pr.head?.repo?.fork === true) return no('the pull request comes from a fork or the head repository is unknown');
  const foreign = foreignChange({ pr, sender, commits });
  if (foreign) return no(foreign, 'foreign');
  if (!Array.isArray(files) || files.length === 0) return no('the pull request has no changed files');
  for (const f of files) {
    if (!WORKFLOW_FILE_RE.test(String(f?.filename ?? ''))) return no(`${f?.filename}: not a workflow file under .github/workflows/`);
    if (f.status !== 'modified') return no(`${f.filename}: the file is ${f.status ?? 'of unknown status'}, only a modified workflow may merge by itself`);
    if (typeof f.patch !== 'string' || f.patch === '') return no(`${f.filename}: no patch to check (too large or binary)`);
    const { added, removed } = changedLines(f.patch);
    if (added.length === 0 || added.length !== removed.length) return no(`${f.filename}: the changed lines are not a pure move of pins`);
    for (let i = 0; i < added.length; i += 1) {
      const a = USES_LINE_RE.exec(added[i]);
      const r = USES_LINE_RE.exec(removed[i]);
      if (!a || !r) return no(`${f.filename}: a changed line is not a \`uses: ${UPSTREAM_REPO}/...@ref\` line`);
      if (a[1] !== r[1]) return no(`${f.filename}: a changed line moves something other than the ref`);
      const next = versionOf(a[2], a[3]);
      const prev = versionOf(r[2], r[3]);
      if (!next || !prev) return no(`${f.filename}: a ref is not an exact vX.Y.Z (or a SHA with a # vX.Y.Z comment)`);
      if (parseTag(next)[0] !== parseTag(prev)[0]) return no(`${f.filename}: the major version changes (${prev} -> ${next}), a person decides that`);
      if (a[2] === r[2]) return no(`${f.filename}: the ref does not change (only a comment moves)`);
      if (compareTags(prev, next) !== -1) return no(`${f.filename}: ${prev} -> ${next} is not an upgrade`);
    }
  }
  for (const { sha, tag } of shaPins(files)) {
    if (tags[tag] !== sha) return no(`the pinned SHA ${sha.slice(0, 12)} is not the commit of the ${UPSTREAM_REPO} tag ${tag} (or the tag cannot be read)`, 'sha');
  }
  for (const tag of targetTags(files)) {
    const problem = releaseProblem(releases[tag], tag);
    if (problem) return no(problem, 'release');
  }
  return { merge: true, why: 'only teamwain pins move inside one major version, to a locked release' };
}
