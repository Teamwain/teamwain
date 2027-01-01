// "Open the app" for a private project without GitHub Pages (T143, #1306): the built app as ONE file, saved with the run, and the comment that links to it.
// Only the answer of GitHub decides: anything unclear means "as always" (the Pages deploy). The file is made of the build folder only; no text of a pull request, branch or comment goes into it.
import { existsSync, lstatSync, mkdirSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve, sep } from 'node:path';
import { pickLanguage, translator } from '#core/i18n/index.mjs';
import { activeProfile } from '#core/profiles/gate.mjs';
import { REASONS, oneFile } from './one-file.mjs';
import { resolveOptions } from './options.mjs';
import { listSite } from './preview.mjs';
import { COMMENT_MARKER, upsertComment } from './preview-announce.mjs';
import { PHONE_MARK, SAVES_MARK, savePage } from './save-page.mjs';

/** The file the workflows upload; its name is the name of the saved file. */
export const APP_FILE = '.teamwain-app/app.html';
/** Days the link works (`retention-days` of the workflows); a shorter setting of the project wins. */
export const KEEP_DAYS = 90;
export const MERGED_MARKER = '<!-- teamwain-open-app -->';
/** A full commit id; a mark is never written with anything else in it. */
export const SHA_RE = /^[0-9a-f]{40}$/;
/** In front of the link in the comment under an open change: which version the saved app is (T229). The wizard shows the link only for the version the person approves (wizard/js/change.js, a test compares them). */
export const appMark = (sha) => `<!-- teamwain-app-file v1 sha=${sha} -->`;

/** `file` = private and GitHub says there is no Pages site; else `pages` (it is there, the project is public or a fork, or GitHub gave no clear answer). */
export async function whereToOpen(gh, repo) {
  try {
    const r = await gh.call('GET', `/repos/${repo}`);
    if (r?.private !== true || r.fork === true) return 'pages';
  } catch { return 'pages'; }
  try { await gh.call('GET', `/repos/${repo}/pages`); return 'pages'; } catch (e) { return e?.status === 404 ? 'file' : 'pages'; }
}

/** Makes APP_FILE from the build. `keep` = the finished app, not a preview: the file is the page that saves the app on the computer (CH43). `{ target }` = saved, `{ reason, detail }` = no link and why, `{}` = this project has no web app to open. */
export function stageApp({ root, config, keep = false }) {
  const out = resolve(root, APP_FILE);
  rmSync(dirname(out), { recursive: true, force: true }); // never a file of an older build or of the repository
  const profile = activeProfile(config);
  if (profile === 'web-auth') return { reason: 'signin', detail: `profile ${profile}` };
  if (profile !== 'web-pwa') return {};
  const site = resolve(root, resolveOptions({ config }).dir);
  if (!existsSync(join(site, 'index.html')) || !lstatSync(site).isDirectory()) return {};
  if (!realpathSync(site).startsWith(realpathSync(root) + sep)) return { reason: 'other', detail: 'the build folder leads out of the project' };
  let files;
  try { files = new Map(listSite(site).map((f) => [f.rel, readFileSync(f.abs)])); } catch (e) { return { reason: 'other', detail: String(e?.message ?? e) }; }
  const r = oneFile(files);
  if (!r.ok) return { reason: r.reason, detail: r.detail };
  mkdirSync(dirname(out), { recursive: true });
  writeFileSync(out, keep ? savePage({ html: r.html, repo: config.project.repo.split('/').pop(), lang: pickLanguage({ config }) }) : r.html, 'utf8');
  return { target: APP_FILE };
}

/** Stages and tells the workflow: outputs `target` and `reason` (both empty = nothing to say). */
export function stageAppStep({ root, config, out, log, keep }) {
  const r = stageApp({ root, config, keep });
  out({ target: r.target ?? '', reason: r.reason ?? '' });
  log(r.target ? `open-app: the app is one file: ${r.target}` : `::notice::open-app: no link to the app${r.reason ? ` (${r.reason}: ${r.detail.replace(/\s+/g, ' ').slice(0, 200)})` : ': the build made no web app'}; the run stays green.`);
}

/** The address of a file saved by THIS run, else `null` (the value comes from a job that ran the code of the project). */
export function appUrl(url, env) {
  const base = `${env.GITHUB_SERVER_URL ?? 'https://github.com'}/${env.GITHUB_REPOSITORY}/actions/runs/${env.GITHUB_RUN_ID}/artifacts/`;
  const s = String(url ?? '');
  return s.startsWith(base) && /^[0-9]{1,20}$/.test(s.slice(base.length)) ? s : null;
}

/** The last day a file saved now can be opened, in the words of the language. */
export function keptUntil({ lang, env, now = new Date() }) {
  const days = Math.min(KEEP_DAYS, Number(env.GITHUB_RETENTION_DAYS) || KEEP_DAYS);
  return new Intl.DateTimeFormat(lang, { dateStyle: 'long', timeZone: 'UTC' }).format(new Date(now.getTime() + days * 86400000));
}

/** `sha` = the version of the change the file was made from; not known = no mark, the link stays. */
export function appComment({ config, env, preview, sha, now = new Date(), phone = false }) {
  const lang = pickLanguage({ config });
  const tr = translator(lang);
  const url = appUrl(env.APP_URL, env);
  if (!url || env.APP_REASON) return tr('cli.app.none', { why: tr(`cli.app.why.${REASONS.includes(env.APP_REASON) ? env.APP_REASON : 'save'}`) });
  const until = keptUntil({ lang, env, now });
  const at = new Intl.DateTimeFormat(lang, { dateStyle: 'long', timeStyle: 'short', timeZone: 'UTC' }).format(now); // a push that does not build leaves this comment as it is, so it says what it shows
  return `${preview && SHA_RE.test(String(sha)) ? `${appMark(sha)}\n` : ''}${preview ? tr('cli.app.preview', { url, at }) : `${SAVES_MARK}\n${phone ? `${PHONE_MARK}\n` : ''}${tr('cli.app.merged', { url })}`}\n\n${tr(preview ? 'cli.app.notes' : 'cli.app.keep', { until })}${preview ? `\n- ${tr('cli.preview.data')}` : ''}`;
}

/** Writes the one comment under a pull request (`preview` = still open: the same comment the Pages preview uses). `more` = what stands under it (T185: the link "before and after"). */
export const commentApp = ({ gh, number, config, env, preview, sha, now, phone, more = '' }) => upsertComment(gh, number, `${appComment({ config, env, preview, sha, now, phone })}${more}`, preview ? COMMENT_MARKER : MERGED_MARKER);
