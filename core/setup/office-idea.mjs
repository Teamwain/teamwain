// core/setup/office-idea.mjs - T144 (#1312): how a project gets the company desk without anybody editing a file. The installation may write `office.actions: true`, but never a workflow, and a finished project has neither.
// One idea does both: the AI of the project changes the settings, runs `teamwain sync` (which writes `office.yml`) and the person approves the change as any other. No new right of our app on GitHub.
import { MANIFEST_FILE } from '#core/init/manifest.mjs';
import { OFFICE_WORKFLOWS } from '#core/init/workflows.mjs';
import { IDEA_LABEL } from '#core/human/constants.mjs';
import { t } from '#core/i18n/index.mjs';
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

/** An idea as it is sent, and the page of GitHub with it filled in. `mark` = a hidden first line by which the setup wizard finds it again. */
const ideaOf = ({ repo, title, body, mark = '', server = 'https://github.com' }) => ({ title, body, labels: [IDEA_LABEL], url: `${server}/${repo}/issues/new?${new URLSearchParams({ labels: IDEA_LABEL, title, body: mark + body })}` });
export const officeIdea = ({ repo, lang }) => ideaOf({ repo, title: t('setup.ci.office.title', {}, lang), body: t('setup.ci.office.body', {}, lang) });

/** T146 (#1325): the app works, now the AI of the project gets it ready for the colleagues. */
export const APP_IDEA_MARK = '<!-- teamwain-office-app-idea v1 -->';
export const appIdea = ({ repo, lang, server }) => ideaOf({ repo, server, title: t('office.idea.title', {}, lang), body: t('office.idea.body', {}, lang), mark: `${APP_IDEA_MARK}\n\n` });

/** The line for the person after an installation that was asked for it. */
export const officeLine = ({ repo, lang, isPrivate }) => (isPrivate === true ? t('setup.ci.human.office', { url: officeIdea({ repo, lang }).url }, lang) : t('setup.ci.human.officeNotPrivate', {}, lang));

/** The installation cannot write the workflow and the template does not have it: written down as installed, `sync` would take it for one a person deleted and never add it. */
export function forgetOffice({ root, stage }) {
  const file = join(stage, MANIFEST_FILE), m = JSON.parse(readFileSync(file, 'utf8')), gone = OFFICE_WORKFLOWS.map((f) => `.github/workflows/${f}`).filter((p) => m.files[p] && !existsSync(join(root, p)));
  if (!gone.length) return;
  for (const p of gone) delete m.files[p];
  writeFileSync(file, `${JSON.stringify(m, null, 2)}\n`);
}
