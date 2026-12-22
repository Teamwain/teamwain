// core/update/sync-pr.mjs - T31a (#645): the update as ONE pull request with the whole `migrate` + `sync` of the new version (path B, with TEAMWAIN_UPDATE_TOKEN).
// The new version's code never runs here: `scripts/workflows/update-render.mjs` ran it WITHOUT a token and left a JSON list of changes (data). This module validates that
// list (it is data, never trusted), turns it into commits on `updateBranch(tag)` through the Contents API and opens the PR. Never merges. Any error is thrown: the caller falls back to the issue.
import { createHash } from 'node:crypto';
import { MAX_FILES, updateBranch } from './constants.mjs';
import { parseTag, rewritePins } from './version.mjs';
import { updatePrTitle } from './plan.mjs';
import { userSection } from './changelog.mjs';
import { t } from '#core/i18n/index.mjs';

/** Limits of the JSON from the render step (one source for the render and the check). */
export const SYNC_LIMITS = Object.freeze({ files: MAX_FILES, fileBytes: 200_000, diffChars: 6000, pathChars: 200 });
const PATH_RE = /^(?!\/)(?!.*(?:^|\/)\.\.?(?:\/|$))(?!(?:\.git|node_modules)(?:\/|$))[A-Za-z0-9._@+-]+(?:\/[A-Za-z0-9._@+-]+)*$/;
const enc = (p) => p.split('/').map(encodeURIComponent).join('/');
const STATUS = new Set(['added', 'modified', 'deleted']);
const isText = (x) => typeof x === 'string' && Buffer.byteLength(x) <= SYNC_LIMITS.fileBytes;
const okPath = (p) => typeof p === 'string' && p.length <= SYNC_LIMITS.pathChars && PATH_RE.test(p);

/** A refusal the person must be told about (the issue names the file and the reason): `key` = a text of `locales/<lang>/update.json`, `params` fill it. */
export class SyncRefused extends Error {
  constructor(key, params = {}) { super(`${key} ${JSON.stringify(params)}`); this.key = key; this.params = params; }
}
const shown = (p) => String(p).replace(/[\u0000-\u001f\u007f`]/g, '').replaceAll('@', '@\u200b').slice(0, 80); // untrusted: no control characters, no backtick, no @mention

/**
 * Checks the JSON of the render step. @returns {{ tag: string, changes: { path: string, status: string, text?: string }[], conflicts: { path: string, text: string|null, diff: string }[] }}
 * @throws on anything that does not look like it (the caller falls back to the issue)
 */
export function parseSyncResult(raw, tag) {
  const r = typeof raw === 'string' ? JSON.parse(raw) : raw;
  if (r?.version !== 1 || r.tag !== tag || !parseTag(r.tag)) throw new Error('the sync result is not for this release');
  const { changes, conflicts } = r;
  if (!Array.isArray(changes) || !Array.isArray(conflicts)) throw new Error('the sync result is malformed');
  for (const c of [...changes, ...conflicts]) if (c && typeof c.path === 'string' && !okPath(c.path)) throw new SyncRefused('whyPath', { path: shown(c.path) });
  for (const c of [...changes, ...conflicts]) if (c && typeof c.path === 'string' && typeof c.text === 'string' && !isText(c.text)) throw new SyncRefused('whyBig', { path: shown(c.path), max: SYNC_LIMITS.fileBytes });
  for (const c of changes) if (!okPath(c?.path) || !STATUS.has(c.status) || (c.status !== 'deleted' && !isText(c.text))) throw new Error('the sync result has an invalid change');
  for (const c of conflicts) if (!okPath(c?.path) || !(c.text === null || isText(c.text)) || typeof c.diff !== 'string') throw new Error('the sync result has an invalid conflict');
  return { tag: r.tag, changes: changes.map(({ path, status, text }) => ({ path, status, text })), conflicts: conflicts.map(({ path, text, diff }) => ({ path, text, diff: diff.slice(0, SYNC_LIMITS.diffChars) })) };
}

/**
 * What to commit. A conflict (a file the user changed) is never overwritten: inside the same major version it gets only the new pins (T31 sec. 4),
 * across a major version it is left out and the PR is a draft.
 * `pinFiles` = the files with an outdated pin (`{ path, text }`, as today's `openUpdatePr`): those neither synced nor in conflict (the user's own workflows, `own` files of the manifest)
 * get the new pins too, otherwise the pins would stay mixed and the next weekly run would report the project as outdated again.
 * @returns {{ ops: { op: 'put'|'delete', path: string, text?: string, status: string }[], pinned: string[], kept: string[], draft: boolean }}
 */
export function planSyncOps({ result, current, pinFiles = [], latestSha = null, olderShas = null }) {
  const major = parseTag(current)?.[0] !== parseTag(result.tag)?.[0];
  const ops = result.changes.map((c) => (c.status === 'deleted' ? { op: 'delete', path: c.path, status: c.status } : { op: 'put', path: c.path, text: c.text, status: c.status }));
  const pinned = []; const kept = [];
  for (const c of result.conflicts) {
    const text = !major && c.text !== null ? rewritePins(c.text, result.tag, { latestSha, olderShas }) : null;
    if (text !== null && text !== c.text) { ops.push({ op: 'put', path: c.path, text, status: 'modified' }); pinned.push(c.path); } else kept.push(c.path);
  }
  const done = new Set([...result.changes, ...result.conflicts].map((c) => c.path));
  for (const f of pinFiles) {
    const text = done.has(f.path) || !okPath(f.path) ? f.text : rewritePins(f.text, result.tag, { latestSha, olderShas });
    if (text !== f.text) ops.push({ op: 'put', path: f.path, text, status: 'modified' });
  }
  return { ops, pinned, kept, draft: major };
}

const fence = (s) => { const n = Math.max(3, ...[...s.matchAll(/`+/g)].map((m) => m[0].length + 1)); return '`'.repeat(n); };
const code = (p) => `\`${p.replaceAll('`', "'")}\``;

/** The PR text in the person's language: what changes (release section "For users"), the files, the conflicts, the diff. All pieces from the release and the JSON are data. */
export function syncPrBody({ release, plan, result, lang }) {
  const section = userSection(release.body);
  const files = plan.ops.map((o) => `- ${code(o.path)} - ${t(`update.sync${o.status === 'added' ? 'Added' : o.status === 'deleted' ? 'Deleted' : 'Modified'}`, {}, lang)}`);
  const lines = [`<!-- teamwain-update v1 for=${release.tag} -->`, t('update.syncPrIntro', { latest: release.tag }, lang), '',
    ...(plan.draft ? [`> ${t('update.syncDraftMajor', {}, lang)}`, ''] : []),
    `### ${t('update.changesHeading', {}, lang)}`, '', section || t('update.noSection', { url: /^https:\/\/github\.com\/[A-Za-z0-9._/-]+$/.test(release.url ?? '') ? release.url : '' }, lang), '',
    `### ${t('update.syncFilesHeading', {}, lang)}`, '', ...files, ''];
  if (result.conflicts.length) {
    lines.push(`### ${t('update.syncConflictsHeading', {}, lang)}`, '');
    for (const c of result.conflicts) {
      lines.push(`- ${t(plan.pinned.includes(c.path) ? 'update.syncConflictPins' : 'update.syncConflictKept', { path: code(c.path) }, lang)}`);
      if (c.diff.trim()) lines.push('', '  <details>', `  <summary>${t('update.syncDiffSummary', {}, lang)}</summary>`, '', `${fence(c.diff)}diff`, c.diff.trimEnd(), fence(c.diff), '', '  </details>');
    }
    lines.push('');
  }
  lines.push(t('update.prMerge', {}, lang), '');
  return lines.join('\n');
}

/** The object name git gives a file with this content (what the compare API reports as `sha`). */
const blobSha = (text) => createHash('sha1').update(`blob ${Buffer.byteLength(text)}\0${text}`).digest('hex');

/**
 * What the commit `head` changes against the commit `base`, judged by CONTENT (author and commit message can be imitated by anyone who can push).
 * Both are SHAs: a short name in the compare API may resolve to a TAG of the same name instead of the branch that is written to.
 * `strict` (before writing into a branch) also refuses more commits than changed files; an open PR is judged by content only ("Update branch" adds a merge commit).
 * @returns {Promise<{ done: Set<string>, behind: boolean }|null>} the paths already in their planned state; `null` = something else is in there
 * @throws when it cannot be read (an API error or an answer without the expected fields): that says nothing about the content
 */
async function plannedPart({ gh, repo, base, head, ops, strict = true }) {
  const diff = await gh.call('GET', `/repos/${repo}/compare/${base}...${head}`);
  if (!Array.isArray(diff?.files) || !Number.isInteger(diff.ahead_by) || !Number.isInteger(diff.behind_by)) throw new Error('the comparison of the update branch cannot be read');
  const effects = diff.files.flatMap((f) => {
    if (f.status === 'removed') return [{ path: f.filename, op: 'delete' }];
    const put = { path: f.filename, op: ['added', 'modified', 'renamed', 'copied'].includes(f.status) ? 'put' : 'unknown', sha: f.sha };
    return f.status === 'renamed' ? [{ path: f.previous_filename, op: 'delete' }, put] : [put];
  });
  const planned = new Map(ops.map((o) => [o.path, o]));
  const ok = effects.every((e) => { const o = planned.get(e.path); return o?.op === e.op && (e.op === 'delete' || blobSha(o.text) === e.sha); });
  // our attempt writes one file per commit: more commits than changes = something was added and taken back
  return ok && (!strict || diff.ahead_by <= effects.length) ? { done: new Set(effects.map((e) => e.path)), behind: diff.behind_by > 0 } : null;
}

/**
 * The ops whose result the commit `sha` of the base does not hold yet. The others never show in a comparison, so they are neither written nor expected there.
 * `existing` = the op only rewrites a file: it is never created again when the base no longer has it.
 */
async function missingInBase({ gh, repo, sha, ops }) {
  const missing = [];
  for (const o of ops) {
    let at;
    try { at = (await gh.call('GET', `/repos/${repo}/contents/${enc(o.path)}?ref=${sha}`))?.sha; } catch (e) { if (e?.status !== 404) throw e; }
    if (at === undefined && o.existing) throw new Error(`${o.path} is no longer in the base branch`);
    if (o.op === 'delete' ? at !== undefined : at !== blobSha(o.text)) missing.push(o);
  }
  return missing;
}
const holdsAll = (part, ops) => !!part && ops.every((o) => part.done.has(o.path));

const headSha = async (gh, repo, branch) => (await gh.call('GET', `/repos/${repo}/git/ref/heads/${enc(branch)}`)).object.sha;
const CHECK_MARKER = '<!-- teamwain-update-check v1 -->';
const TRUSTED = new Set(['OWNER', 'MEMBER', 'COLLABORATOR']); // a stranger's copy of the marker must not silence the note

/** One neutral note on the open PR (not repeated every week). A failure only means no note: the run goes on. */
async function noteDiffers({ gh, repo, number, lang }) {
  try {
    const comments = await gh.call('GET', `/repos/${repo}/issues/${number}/comments?per_page=100`);
    if (comments.some((c) => TRUSTED.has(c.author_association) && c.body?.includes(CHECK_MARKER))) return;
    await gh.call('POST', `/repos/${repo}/issues/${number}/comments`, { body: `${CHECK_MARKER}\n${t('update.syncPrDiffers', {}, lang)}` });
  } catch { /* the next weekly run tries again */ }
}

/** Is the open PR exactly this update? `true` also when it cannot be read: an outage is no reason to warn about a good PR. */
async function looksPlanned({ gh, repo, base, branch, pr, ops }) {
  if (pr.head?.repo?.full_name?.toLowerCase() !== repo.toLowerCase() || pr.base?.ref !== base) return false;
  try {
    const baseSha = await headSha(gh, repo, base);
    const part = await plannedPart({ gh, repo, base: baseSha, head: await headSha(gh, repo, branch), ops, strict: false });
    return !!part && holdsAll(part, await missingInBase({ gh, repo, sha: baseSha, ops }));
  } catch { return true; }
}

/**
 * The one way an update reaches a branch and a PR (the full sync here, the pins only in `pr.mjs`). Never merges, never force pushes.
 * @param {{ gh: { call: Function }, repo: string, base: string, tag: string, ops: { op: 'put'|'delete', path: string, text?: string, existing?: boolean }[], lang: string, message: string, pull: (written: object[]) => object }} o
 *   `pull` = title, body (and `draft`) of the PR for the ops that really change something
 * @returns {Promise<{ action: 'exists'|'created', number: number, differs?: boolean }>} `differs` = the open PR is not this update (a note is left on it)
 * @throws {SyncRefused} `whyBranch` = the branch holds something else than this update (or is behind `base`): nothing more is written and no PR is opened.
 */
export async function openPlannedPr({ gh, repo, base, tag, ops, lang, message, pull }) {
  const branch = updateBranch(tag);
  const owner = repo.split('/')[0];
  const open = await gh.call('GET', `/repos/${repo}/pulls?state=open&head=${encodeURIComponent(`${owner}:${branch}`)}`);
  if (Array.isArray(open) && open.length) {
    const pr = open[0];
    if (await looksPlanned({ gh, repo, base, branch, pr, ops })) return { action: 'exists', number: pr.number };
    await noteDiffers({ gh, repo, number: pr.number, lang });
    return { action: 'exists', number: pr.number, differs: true };
  }
  const baseSha = await headSha(gh, repo, base);
  const needed = await missingInBase({ gh, repo, sha: baseSha, ops });
  if (!needed.length) throw new Error('the update has nothing to change');
  let done = new Set();
  try { await gh.call('POST', `/repos/${repo}/git/refs`, { ref: `refs/heads/${branch}`, sha: baseSha }); } catch (e) {
    if (e?.status !== 422) throw e;
    // the branch exists: go on only when it is our unfinished attempt on the current base
    const part = await plannedPart({ gh, repo, base: baseSha, head: await headSha(gh, repo, branch), ops });
    if (!part || part.behind) throw new SyncRefused('whyBranch', { branch });
    done = part.done;
  }
  for (const o of needed.filter((x) => !done.has(x.path))) {
    const url = `/repos/${repo}/contents/${enc(o.path)}`;
    let sha;
    try { sha = (await gh.call('GET', `${url}?ref=${encodeURIComponent(branch)}`))?.sha; } catch (e) { if (e?.status !== 404) throw e; /* a new file */ }
    if (o.op === 'delete') { if (sha) await gh.call('DELETE', url, { message, sha, branch }); continue; }
    await gh.call('PUT', url, { message, content: Buffer.from(o.text, 'utf8').toString('base64'), branch, ...(sha ? { sha } : {}) });
  }
  // the writes went to a branch by name: someone may have pushed, or re-created it, meanwhile - check what is there now
  const final = await plannedPart({ gh, repo, base: baseSha, head: await headSha(gh, repo, branch), ops });
  if (!holdsAll(final, needed)) throw new SyncRefused('whyBranch', { branch });
  const pr = await gh.call('POST', `/repos/${repo}/pulls`, { ...pull(needed), head: branch, base });
  return { action: 'created', number: pr.number };
}

/**
 * @param {{ gh: { call: Function }, repo: string, base: string, result: object, release: { tag: string, sha?: string|null, url?: string, body?: string }, current: string, lang: string, pinFiles?: { path: string, text: string }[] }} o `result` = the checked JSON (`parseSyncResult`)
 * @returns {Promise<{ action: 'exists'|'created', number: number, draft?: boolean, differs?: boolean }>} see `openPlannedPr`
 * @throws {SyncRefused} `whyTooMany`, `whyBranch`
 */
export async function openSyncPr({ gh, repo, base, result, release, current, lang, pinFiles }) {
  const plan = planSyncOps({ result, current, pinFiles, latestSha: release.sha, olderShas: release.olderShas });
  if (plan.ops.length > MAX_FILES) throw new SyncRefused('whyTooMany', { count: plan.ops.length, max: MAX_FILES });
  const r = await openPlannedPr({
    gh, repo, base, tag: release.tag, ops: plan.ops, lang, message: t('update.syncCommit', { latest: release.tag }, lang),
    pull: (ops) => ({ title: updatePrTitle(release.tag, lang), body: syncPrBody({ release, plan: { ...plan, ops }, result, lang }), draft: plan.draft }),
  });
  return r.action === 'created' ? { ...r, draft: plan.draft } : r;
}
