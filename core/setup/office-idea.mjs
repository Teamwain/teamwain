// core/setup/office-idea.mjs - T144 (#1312), CH22, CH23: the company desk of a project from the wizard, without anybody editing a file. The template has `office.yml` already, asleep until somebody asks for the desk.
// The installation may write settings, but never a workflow: a project from an older template gets a link to the page of GitHub with the file filled in. The AI cannot help here, it may not change workflows.
import { MANIFEST_FILE } from '#core/init/manifest.mjs';
import { OFFICE_WORKFLOWS } from '#core/init/workflows.mjs';
import { githubAddresses } from '#core/github/host.mjs';
import { IDEA_LABEL } from '#core/human/constants.mjs';
import { t } from '#core/i18n/index.mjs';
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

/** An idea as it is sent, and the page of GitHub with it filled in. `mark` = a hidden first line by which the setup wizard finds it again. */
const ideaOf = ({ repo, title, body, mark = '', server = 'https://github.com' }) => ({ title, body, labels: [IDEA_LABEL], url: `${server}/${repo}/issues/new?${new URLSearchParams({ labels: IDEA_LABEL, title, body: mark + body })}` });

/** T146 (#1325): the app works, now the AI of the project gets it ready for the colleagues. */
export const APP_IDEA_MARK = '<!-- teamwain-office-app-idea v1 -->';
export const appIdea = ({ repo, lang, server }) => ideaOf({ repo, server, title: t('office.idea.title', {}, lang), body: t('office.idea.body', {}, lang), mark: `${APP_IDEA_MARK}\n\n` });

const OFFICE_FILES = OFFICE_WORKFLOWS.map((f) => `.github/workflows/${f}`);
/** CH22: hidden mark of the installation comment: this project has the file, so a request of the wizard starts at once. A project without the mark is told how to add the file (wizard/js/office-file.js), it would wait for ever. */
export const OFFICE_MARK = '<!-- teamwain-office-ready v1 -->';
/** Is the file there and not switched off? */
export function officeHere(root) {
  try { return JSON.parse(readFileSync(join(root, 'teamwain.config.json'), 'utf8')).office?.actions !== false && OFFICE_FILES.every((p) => existsSync(join(root, p))); } catch { return false; }
}
/** The page of GitHub that makes the file, everything filled in: one press saves it. */
export const officeFileUrl = ({ repo, text, base = 'main', server = githubAddresses().web }) => `${server}/${repo}/new/${base}?${new URLSearchParams({ filename: OFFICE_FILES[0], value: text })}`;

/** The lines for the person after an installation that was asked for the desk; none = it is ready. */
export function officeLine({ repo, lang, isPrivate, desk, text }) {
  if (isPrivate !== true) return [t('setup.ci.human.officeNotPrivate', {}, lang)];
  return desk || !text ? [] : [t('setup.ci.human.office', { url: officeFileUrl({ repo, text }) }, lang)];
}

/** The template of the project is older and does not have the file: written down as installed, `sync` would take it for one a person deleted and never add it. A folder without any of the workflows is no older template: there it is recorded like the others. @returns {string|null} the text of the missing file */
export function forgetOffice({ root, stage }) {
  const file = join(stage, MANIFEST_FILE), m = JSON.parse(readFileSync(file, 'utf8')), gone = OFFICE_FILES.filter((p) => m.files[p] && !existsSync(join(root, p)));
  if (!gone.length || !Object.keys(m.files).some((p) => p.startsWith('.github/workflows/') && existsSync(join(root, p)))) return null;
  for (const p of gone) delete m.files[p];
  writeFileSync(file, `${JSON.stringify(m, null, 2)}\n`);
  return readFileSync(join(stage, gone[0]), 'utf8');
}
