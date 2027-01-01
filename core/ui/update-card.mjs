// core/ui/update-card.mjs — the card "A new version is available" of the dashboard (T31b, #652): the optional `update` part of `status.json`.
// PUBLIC document: only two exact tags, one state word and two https links (release notes, the open PR that updates the library). No release text, no PR title, no login ever enters it.
// The newest release comes through the injected (read-only) `api`; the installed version is the LOWEST exact pin in the workflows of the checkout, or the version of `.teamwain/manifest.json` when that is older (T262). Any failure = no card (never red).
import { readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { MAX_FILES, UPSTREAM_REPO, updateBranch, updateBranches } from '#core/update/constants.mjs';
import { installedVersion, manifestVersion } from '#core/update/installed.mjs';
import { compareTags, parseTag, pinsOf } from '#core/update/version.mjs';
import { httpsUrl } from './status.mjs';

export const UPDATE_STATES = Object.freeze(['current', 'available', 'major']);
const TAG = /^v\d+\.\d+\.\d+$/;
const WORKFLOW_FILE = /^[A-Za-z0-9._-]+\.ya?ml$/;
const NOTES_PREFIX = `https://github.com/${UPSTREAM_REPO}/releases/`;
const PR_PREFIX = /^https:\/\/github\.com\/[A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+\/pull\/\d{1,9}$/;
export const DEPENDABOT_USER = 'dependabot[bot]';
export const DEPENDABOT_REF = 'dependabot/github_actions/';
export const PR_PAGE_LIMIT = 30; // the page size of the open-PR list (shared with status.mjs)
const REPO_RE = /^[A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+$/;

const only = (obj, keys) => (obj && typeof obj === 'object' && !Array.isArray(obj) ? Object.keys(obj).filter((k) => !keys.includes(k)).map((k) => `unknown field ${k}`) : ['not an object']);

/** Every ref the workflows of `root` pin the library to. Never throws. */
function installedRefs(root) {
  const dir = join(root, '.github', 'workflows');
  let names = [];
  try { names = readdirSync(dir).filter((n) => WORKFLOW_FILE.test(n)).sort().slice(0, MAX_FILES); } catch { return []; }
  const pins = [];
  for (const n of names) {
    try { pins.push(...pinsOf(readFileSync(join(dir, n), 'utf8'))); } catch { /* an unreadable file has no pin */ }
  }
  return pins;
}
/** Exact tags (`vX.Y.Z`) of these pins (a SHA / moving `vX` is left out). Never throws. */
export const installedPins = (root) => installedRefs(root).filter((r) => parseTag(r));

const asPrs = (prs) => (Array.isArray(prs) ? prs : []);
const prLink = (p) => (PR_PREFIX.test(String(p?.html_url ?? '')) ? httpsUrl(p.html_url) : null);

/** The https link of the first open Dependabot PR (by the bot AND its branch), or `null`. */
export function dependabotPrUrl(prs) {
  const hit = asPrs(prs).find((p) => p?.user?.login === DEPENDABOT_USER && typeof p?.head?.ref === 'string' && p.head.ref.startsWith(DEPENDABOT_REF) && PR_PREFIX.test(String(p.html_url ?? '')));
  return hit ? httpsUrl(hit.html_url) : null;
}

export const DEPENDABOT_GROUP = 'teamwain'; // the group of templates/dependabot.yml; its PRs are titled "Bump the <group> group ..." on branch `dependabot/github_actions/<group>-<hash>`
const sameRepo = (p, repo) => !repo || (typeof p?.head?.repo?.full_name === 'string' && p.head.repo.full_name.toLowerCase() === String(repo).toLowerCase()); // known repo = the head must be it (a fork, a deleted fork `head.repo: null` or a missing field is not ours)

/** The Dependabot PR that moves the library itself (its title / branch names the library or its group; both are only read, never published). */
function libraryDependabotUrl(prs) {
  return dependabotPrUrl(asPrs(prs).filter((p) => {
    const title = typeof p?.title === 'string' ? p.title : '';
    const group = typeof p?.head?.ref === 'string' && p.head.ref.startsWith(`${DEPENDABOT_REF}${DEPENDABOT_GROUP}-`);
    return group || title.includes(`the ${DEPENDABOT_GROUP} group`) || title.includes(UPSTREAM_REPO);
  }));
}

/** Link of the PR that really updates Teamwain: (a) the PR of the structural update (a branch of `updateBranches(latest)`), (b) the Dependabot PR of the library, (c) `null`. Pure. */
export function updatePrUrl({ prs, latest, repo }) {
  const names = updateBranches(latest);
  const own = asPrs(prs).find((p) => names.includes(p?.head?.ref) && sameRepo(p, repo) && prLink(p));
  return own ? prLink(own) : libraryDependabotUrl(prs);
}

/** Looks for the PR of branch `updateBranch(latest)` with one targeted read when the list may have been cut. Any failure = `null`. */
async function targetedPrUrl({ api, repo, latest }) {
  try {
    if (!REPO_RE.test(String(repo))) return null;
    const head = encodeURIComponent(`${repo.split('/')[0]}:${updateBranch(latest)}`);
    const found = asPrs(await api('GET', `/repos/${repo}/pulls?state=open&head=${head}`)).find((p) => p?.head?.ref === updateBranch(latest) && sameRepo(p, repo) && prLink(p));
    return found ? prLink(found) : null;
  } catch { return null; }
}

/** `{ state, current, latest, notesUrl, prUrl }` or `null` (no pin, no release, a failed look). Never throws. @param {{ api: Function, root: string, prs?: object[], repo?: string, warn?: (text: string) => void }} o `warn` = the log of the run */
export async function buildUpdate({ api, root, prs = [], repo, warn = (text) => console.warn(`::warning::${text}`) }) {
  try {
    const refs = installedRefs(root);
    const manifest = manifestVersion(root);
    const current = installedVersion(refs, manifest.ref);
    if (!current || typeof api !== 'function') return null;
    if (manifest.problem) warn(`the update card: ${manifest.problem}; only the versions in the workflows are compared`);
    const rel = await api('GET', `/repos/${UPSTREAM_REPO}/releases/latest`);
    const latest = rel?.tag_name;
    if (!TAG.test(String(latest)) || compareTags(latest, current) === null) return null;
    const behind = compareTags(current, latest) === -1;
    const state = !behind ? 'current' : parseTag(latest)[0] !== parseTag(current)[0] ? 'major' : 'available';
    const notes = typeof rel.html_url === 'string' && rel.html_url.startsWith(NOTES_PREFIX) ? httpsUrl(rel.html_url) : null;
    let prUrl = state === 'available' ? updatePrUrl({ prs, latest, repo }) : null;
    if (state === 'available' && !prUrl && asPrs(prs).length >= PR_PAGE_LIMIT) prUrl = await targetedPrUrl({ api, repo, latest }); // the list may have been cut at the page size
    return { state, current, latest, notesUrl: notes, prUrl };
  } catch { return null; }
}

/** Problems of the optional `update` part (an older document without it stays valid). @returns {string[]} */
export function updateProblems(s) {
  if (!('update' in s) || s.update === null) return [];
  const u = s.update;
  const out = only(u, ['state', 'current', 'latest', 'notesUrl', 'prUrl']).map((p) => `update: ${p}`);
  if (!UPDATE_STATES.includes(u?.state)) out.push(`update.state: one of ${UPDATE_STATES.join('|')}`);
  for (const k of ['current', 'latest']) if (!TAG.test(String(u?.[k]))) out.push(`update.${k}: a tag vX.Y.Z`);
  if (u?.notesUrl !== null && (httpsUrl(u?.notesUrl) === null || !String(u.notesUrl).startsWith(NOTES_PREFIX))) out.push('update.notesUrl: a release page of the library or null');
  if (u?.prUrl !== null && (httpsUrl(u?.prUrl) === null || !PR_PREFIX.test(String(u.prUrl)))) out.push('update.prUrl: a pull request page or null');
  return out;
}
