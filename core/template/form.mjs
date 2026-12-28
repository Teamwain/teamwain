// core/template/form.mjs — the two issue forms of the template repository (T10b, #252).
//  - `teamwain-start.yml` is `issueFormYaml(lang, { title, labels })` of the setup (#251) narrowed to the questions of the beginner profile (TEMPLATE_FORM_KEYS): a question the form does not have takes
//    its default in `parseIssueForm`, so the answers equal the BEGINNER profile and the workflows of the template stay exactly what `init` renders.
//  - `new-idea.yml` is a free-text form ("what should the app do?") from `templates/template-repo/`.
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { LANGUAGES, t } from '#core/i18n/index.mjs';
import { issueFormYaml } from '#core/setup/issue-form.mjs';
import { TEAMWAIN_ROOT } from '#core/init/plan.mjs';
import { IDEA_LABEL, START_LABEL, START_TITLE_PREFIX, TEMPLATE_FORM_KEYS } from './profile.mjs';

export const TEMPLATE_DIR = join(TEAMWAIN_ROOT, 'templates', 'template-repo');
const BLOCK_START = /^ {2}- type: /;

/** The generated form without the questions that are not in `keys` (the head and the intro stay; the order of the generator stays). A form without a question of `keys` is an error. */
export function narrowForm(yamlText, keys) {
  const lines = yamlText.replace(/\n$/, '').split('\n');
  const bodyAt = lines.indexOf('body:');
  if (bodyAt < 0) throw new Error('issue form: no `body:`');
  const blocks = [];
  for (const l of lines.slice(bodyAt + 1)) { if (BLOCK_START.test(l)) blocks.push([]); blocks.at(-1)?.push(l); }
  const idOf = (b) => /^ {4}id: (\S+)$/m.exec(b.join('\n'))?.[1];
  const missing = keys.filter((k) => !blocks.some((b) => idOf(b) === k));
  if (missing.length) throw new Error(`issue form: no question ${missing.join(', ')}`);
  const kept = blocks.filter((b) => idOf(b) === undefined || keys.includes(idOf(b)));
  return `${[...lines.slice(0, bodyAt + 1), ...kept.flat()].join('\n')}\n`;
}

/** The project-language dropdown preselects the language of the template (the generator defaults to `en`). */
function preselect(yamlText, lang) {
  const out = yamlText.split('\n');
  const at = out.findIndex((l) => l === '    id: projectLanguage');
  const d = out.findIndex((l, i) => i > at && /^ {6}default: \d+$/.test(l));
  if (at < 0 || d < 0) throw new Error('issue form: the language question has no default');
  out[d] = `      default: ${LANGUAGES.indexOf(lang)}`;
  return out.join('\n');
}

/** `.github/ISSUE_TEMPLATE/teamwain-start.yml` for a language. */
export function startForm(lang) {
  const title = `${START_TITLE_PREFIX} ${t('setup.form.title', {}, lang)}`;
  return withAdoptHint(preselect(narrowForm(issueFormYaml(lang, { title, labels: [START_LABEL], advisor: true }), TEMPLATE_FORM_KEYS), lang), lang);
}

/** T18d (#370): a second intro block under the first one: "already have an app? upload your files first". Fixed catalog text, JSON-quoted (a valid YAML double-quoted scalar, as the generator writes it). */
function withAdoptHint(yamlText, lang) {
  const lines = yamlText.split('\n');
  const bodyAt = lines.indexOf('body:');
  const next = lines.findIndex((l, i) => i > bodyAt + 1 && /^ {2}- type: /.test(l));
  if (bodyAt < 0 || next < 0) throw new Error('issue form: no intro block to put the adoption hint after');
  lines.splice(next, 0, '  - type: markdown', '    attributes:', `      value: ${JSON.stringify(t('setup.form.adoptHint', {}, lang))}`);
  return lines.join('\n');
}

/** `.github/ISSUE_TEMPLATE/new-idea.yml` for a language (a file of templates/template-repo; the label is the one of IDEA_LABEL). */
export function ideaForm(lang) {
  const file = join(TEMPLATE_DIR, `new-idea.${lang}.yml`);
  const text = readFileSync(file, 'utf8').replaceAll('__IDEA_LABEL__', IDEA_LABEL);
  if (/__[A-Z_]+__/.test(text)) throw new Error(`${file}: an unresolved placeholder`);
  return text;
}
