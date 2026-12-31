// core/update/plan.mjs - the texts and the plan of the ONE "New teamwain version" issue (T12c). Pure: no GitHub calls here, `scripts/workflows/update.mjs` applies the plan.
// Default path (works without any token): GITHUB_TOKEN may not change `.github/workflows/`, so the person gets an issue with the plain-words changelog and the exact clicks.
import { githubAddresses } from '#core/github/host.mjs';
import { t } from '#core/i18n/index.mjs';
import { MAX_FILES, UPDATE_MARKER, UPDATE_WORKFLOW, updateBranch } from './constants.mjs';
import { todoSection, userSection } from './changelog.mjs';
import { LIB_NAMES_SINCE, compareLibTags } from '#core/rename/lib-names.mjs';

const WORKFLOW_FILE = /^[A-Za-z0-9._-]+\.ya?ml$/;
const httpsUrl = (u) => (typeof u === 'string' && /^https:\/\/github\.com\/[A-Za-z0-9._/-]+$/.test(u) ? u : null);
const marker = (tag) => `${UPDATE_MARKER} for=${tag} -->`;
/** T262 (#1593): the issue is about the REST of an update (the pins are new, the templates and rules are not). */
const REST_MARKER = '<!-- teamwain-update-rest v1 -->';
/** The version an issue body was written for (`null` = not ours). */
export const markerVersion = (body) => /<!-- teamwain-update v1 for=(v\d+\.\d+\.\d+) -->/.exec(String(body ?? ''))?.[1] ?? null;
export const hasMarker = (body) => String(body ?? '').includes(UPDATE_MARKER);
/** The person closed the newest issue, and it was about the rest of THIS version: they do not want it (`issues` as in `planUpdate`). */
export const restRefused = (issues, latest) => issues[0]?.state === 'closed' && markerVersion(issues[0].body) === latest && issues[0].body.includes(REST_MARKER);

const editUrl = (repo, branch, file) => `https://github.com/${repo}/edit/${branch.split('/').map(encodeURIComponent).join('/')}/.github/workflows/${file}`;

/** The changelog block (section "Pro uživatele" or the honest "there is none" + the link). */
function changes(release, lang) {
  const section = userSection(release.body, lang);
  const url = httpsUrl(release.url);
  return [`### ${t('update.changesHeading', {}, lang)}`, '', section || t('update.noSection', { url: url ?? '' }, lang), ''];
}

/** T265 (#1599): what the release asks the person to do. The issue about the rest has its own steps with links, so there the steps of the note are left out. */
function todo(release, lang, rest) {
  const section = todoSection(release.body, lang, { nested: !rest });
  return section ? [`### ${t('update.todoHeading', {}, lang)}`, '', section, ''] : [];
}

/** True when some file pins an exact tag before LIB_NAMES_SINCE (or a SHA with the old names, T24a) and the target is at or after it (the names change with the version). */
const crossesLibNames = (outdated, latest) => compareLibTags(latest, LIB_NAMES_SINCE) !== -1 && outdated.some((f) => f.oldNames || compareLibTags(f.old, LIB_NAMES_SINCE) === -1);

/** The clicks, one line per file. Only plain workflow file names (they come from a directory listing) become links. */
function steps({ repo, branch, latest, outdated, current, lang, beginner }) {
  const crossing = crossesLibNames(outdated, latest);
  // T88d (#823): the main branch of a beginner is locked, so an edit in the web editor would be refused: the weekly pull request of Dependabot (templates/dependabot.yml) is the way
  if (beginner) {
    const vars = { latest, changes: `https://github.com/${repo}/pulls`, check: `https://github.com/${repo}/network/updates` };
    return [`### ${t('update.stepsHeading', {}, lang)}`, '', ...['beginnerSteps', 'beginnerMissing', 'beginnerAfter'].flatMap((k) => [t(`update.${k}`, vars, lang), '']),
      ...(crossing ? [t('update.beginnerRename', vars, lang), ''] : [])];
  }
  const files = outdated.filter((f) => WORKFLOW_FILE.test(f.file)).slice(0, MAX_FILES);
  // T24a: a SHA pin is replaced by the SHA of the release (`to`). `teamwain sync` holds every SHA on disk and `migrate` skips it, so neither is advised for one
  const shaPins = outdated.some((f) => f.to && f.to !== latest);
  const migrate = outdated.some((f) => f.oldNames) ? '' : ` ${t('update.libNamesMigrate', { latest }, lang)}`;
  return [`### ${t('update.stepsHeading', {}, lang)}`, '', t('update.stepsIntro', {}, lang), '',
    ...files.map((f) => `- [\`${f.file}\`](${editUrl(repo, branch, f.file)}) — ${t('update.fileLine', { count: f.count, old: f.old, latest: f.to ?? latest }, lang)}`), '',
    t('update.stepsHow', { branch, latest }, lang), '',
    ...(crossing ? [`${t('update.libNames', {}, lang)}${migrate}`, ''] : []), // T63e: the new release has teamwain-lib-* names
    ...(shaPins ? [] : [t('update.terminal', { latest }, lang), '']),
    t('update.after', { current }, lang), '',
    t('update.tokenHint', {}, lang), ''];
}

/** T262: the way to the rest without a terminal. Without the key it is the key first; with it (`retry`: the pull request did not work out) only another run. */
function restSteps({ repo, latest, lang, retry }) {
  const { web } = githubAddresses();
  const vars = { latest, keys: `${web}/settings/personal-access-tokens/new`, secrets: `${web}/${repo}/settings/secrets/actions/new`, run: `${web}/${repo}/actions/workflows/${UPDATE_WORKFLOW}` };
  return [`### ${t('update.restHeading', {}, lang)}`, '', ...(retry ? ['restRetry'] : ['restKey', 'restSave', 'restRun', 'restMerge', 'restDelete']).map((k) => t(`update.${k}`, vars, lang)), '',
    t('update.restTerminal', vars, lang), '', t('update.restAfter', vars, lang), ''];
}

/**
 * The issue the person reads.
 * @param {{ repo: string, branch: string, release: { tag: string, url?: string, body?: string }, current: string, outdated: { file: string, old: string, count: number }[], lang: string, fallbackWhy?: string, beginner?: boolean, rest?: boolean, wizard?: string }} o `wizard` = the page with the "Update" button of this project ('' = it has none); `rest` (T262) = only the rest of the update is missing
 */
export function updateIssue({ repo, branch, release, current, outdated, lang, fallbackWhy, beginner = false, rest = false, wizard = '' }) {
  const latest = release.tag;
  const body = [marker(latest), ...(rest ? [REST_MARKER] : []), t(rest ? 'update.restIntro' : 'update.intro', { latest, current }, lang), '',
    ...(fallbackWhy ? [`> ${t('update.fallback', { why: fallbackWhy }, lang)}`, ''] : []),
    ...todo(release, lang, rest), ...changes(release, lang), ...(wizard ? [`**${t('update.wizard', { wizard }, lang)}**`, ''] : []), ...(rest ? restSteps({ repo, latest, lang, retry: Boolean(fallbackWhy) }) : steps({ repo, branch, latest, outdated, current, lang, beginner }))].join('\n').trimEnd() + '\n';
  return { title: t(rest ? 'update.restTitle' : 'update.title', { latest }, lang), body };
}

/** The body of the update pull request (the changelog + what merging does). */
export function updatePrBody({ release, lang }) {
  return [marker(release.tag), t('update.prIntro', { latest: release.tag }, lang), '', ...changes(release, lang), t('update.prMerge', {}, lang), ''].join('\n');
}
export const updatePrTitle = (latest, lang) => t('update.prTitle', { latest }, lang);
export const updateCommitMessage = (latest, lang) => t('update.commit', { latest }, lang);
export { updateBranch };

/**
 * What to do with the issue. `issues` = the issues of the factory about updates (label + marker, written by a bot), newest first, open or closed.
 * - the project is up to date (or has nothing comparable): an open issue is closed with a thank-you, otherwise nothing;
 * - outdated, an open issue exists: rewritten when it changed (a new release, or some files done), else left alone - never a second issue;
 * - outdated, only closed issues: if the newest one is about THIS version, the person has decided (closed by hand) - not asked again; a newer version opens a new issue.
 *   T262: a closed issue about the pins is no decision about the rest (`rest`): people close it when the pull request of Dependabot is merged. A closed issue about the rest is.
 *   `again` = a person started the run by hand: they get an answer even after closing the issue.
 * @returns {{ action: 'none' } | { action: 'create', title: string, body: string } | { action: 'update', number: number, title: string, body: string } | { action: 'close', number: number, comment: string }}
 */
export function planUpdate({ issues, status, rest = false, again = false, issue, latest, current, lang }) {
  const open = issues.find((i) => i.state === 'open');
  if (status !== 'outdated') return open ? { action: 'close', number: open.number, comment: t('update.closeComment', { current: latest }, lang) } : { action: 'none' };
  if (open) return open.body === issue.body && open.title === issue.title ? { action: 'none' } : { action: 'update', number: open.number, ...issue };
  if (!again && issues[0] && markerVersion(issues[0].body) === latest && (!rest || issues[0].body.includes(REST_MARKER))) return { action: 'none' };
  return { action: 'create', ...issue };
}
