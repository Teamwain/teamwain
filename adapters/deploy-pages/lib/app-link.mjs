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

/** The file the workflows upload; its name is the name of the saved file. */
export const APP_FILE = '.teamwain-app/app.html';
/** Days the link works (`retention-days` of the workflows); a shorter setting of the project wins. */
export const KEEP_DAYS = 90;
export const MERGED_MARKER = '<!-- teamwain-open-app -->';

/** `file` = private and GitHub says there is no Pages site; else `pages` (it is there, the project is public or a fork, or GitHub gave no clear answer). */
export async function whereToOpen(gh, repo) {
  try {
    const r = await gh.call('GET', `/repos/${repo}`);
    if (r?.private !== true || r.fork === true) return 'pages';
  } catch { return 'pages'; }
  try { await gh.call('GET', `/repos/${repo}/pages`); return 'pages'; } catch (e) { return e?.status === 404 ? 'file' : 'pages'; }
}

/** Makes APP_FILE from the build. `{ target }` = saved, `{ reason, detail }` = no link and why, `{}` = this project has no web app to open. */
export function stageApp({ root, config }) {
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
  writeFileSync(out, r.html, 'utf8');
  return { target: APP_FILE };
}

/** Stages and tells the workflow: outputs `target` and `reason` (both empty = nothing to say). */
export function stageAppStep({ root, config, out, log }) {
  const r = stageApp({ root, config });
  out({ target: r.target ?? '', reason: r.reason ?? '' });
  log(r.target ? `open-app: the app is one file: ${r.target}` : `::notice::open-app: no link to the app${r.reason ? ` (${r.reason}: ${r.detail.replace(/\s+/g, ' ').slice(0, 200)})` : ': the build made no web app'}; the run stays green.`);
}

/** The address of a file saved by THIS run, else `null` (the value comes from a job that ran the code of the project). */
export function appUrl(url, env) {
  const base = `${env.GITHUB_SERVER_URL ?? 'https://github.com'}/${env.GITHUB_REPOSITORY}/actions/runs/${env.GITHUB_RUN_ID}/artifacts/`;
  const s = String(url ?? '');
  return s.startsWith(base) && /^[0-9]{1,20}$/.test(s.slice(base.length)) ? s : null;
}

export function appComment({ config, env, preview, now = new Date() }) {
  const lang = pickLanguage({ config });
  const tr = translator(lang);
  const url = appUrl(env.APP_URL, env);
  if (!url || env.APP_REASON) return tr('cli.app.none', { why: tr(`cli.app.why.${REASONS.includes(env.APP_REASON) ? env.APP_REASON : 'save'}`) });
  const days = Math.min(KEEP_DAYS, Number(env.GITHUB_RETENTION_DAYS) || KEEP_DAYS);
  const until = new Intl.DateTimeFormat(lang, { dateStyle: 'long', timeZone: 'UTC' }).format(new Date(now.getTime() + days * 86400000));
  const at = new Intl.DateTimeFormat(lang, { dateStyle: 'long', timeStyle: 'short', timeZone: 'UTC' }).format(now); // a push that does not build leaves this comment as it is, so it says what it shows
  return `${preview ? tr('cli.app.preview', { url, at }) : tr('cli.app.merged', { url })}\n\n${tr('cli.app.notes', { until })}`;
}

/** Writes the one comment under a pull request (`preview` = still open: the same comment the Pages preview uses). */
export const commentApp = ({ gh, number, config, env, preview, now }) => upsertComment(gh, number, appComment({ config, env, preview, now }), preview ? COMMENT_MARKER : MERGED_MARKER);
