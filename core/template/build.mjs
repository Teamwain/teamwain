// core/template/build.mjs — `teamwain template build --out <dir> [--lang en|cs] [--ref vX.Y.Z]` (T10b, issue #252): the complete content of the template repository "teamwain-start".
// Phase 1 of "installation like an app": a beginner clicks "Use this template", fills the form, and `teamwain-bootstrap.yml` runs `setup --ci` (#251) in the new repository.
// The template holds: the caller workflows of the beginner profile (identical for every repository: proved by rendering, see neutral.mjs), the two forms, the bootstrap workflow, the READMEs.
// It holds NO config, manifest or other file `init` writes: a staged init (`--ci`) never overwrites an existing file, and those files name the repository, so the bootstrap writes them.
import { existsSync, mkdirSync, readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { LANGUAGES, languageProblem, DEFAULT_LANGUAGE, t } from '#core/i18n/index.mjs';
import { realRoot, writeSafe } from '#core/init/fs-safe.mjs';
import { defaultRef } from '#core/init/init.mjs';
import { BOOTSTRAP_FILE, bootstrapWorkflow, teamwainSlug } from './bootstrap.mjs';
import { TEMPLATE_DIR, ideaForm, startForm } from './form.mjs';
import { neutralWorkflows } from './neutral.mjs';

export const START_FORM_FILE = '.github/ISSUE_TEMPLATE/teamwain-start.yml';
export const IDEA_FORM_FILE = '.github/ISSUE_TEMPLATE/new-idea.yml';
export const README_FILE = 'README.md';
const readmeFile = (lang) => `README.${lang}.md`;

/** README of a language with its two placeholders filled (an unknown placeholder is an error, never shipped). */
function readme(lang, { ref, slug, formName }) {
  const text = readFileSync(join(TEMPLATE_DIR, `README.${lang}.md`), 'utf8').replaceAll('__REF__', ref).replaceAll('__SLUG__', slug).replaceAll('__FORM_NAME__', formName);
  if (/__[A-Z_]+__/.test(text)) throw new Error(`README.${lang}.md: an unresolved placeholder`);
  return text;
}

/**
 * The files of the template: path -> `{ text, mode }`. Pure (reads the templates and renders in temporary directories).
 * @param {{ lang?: string, ref?: string }} o `lang` = the language of the form and of README.md (the other README is README.<lang>.md); `ref` = the teamwain tag the workflows are pinned to (default: this version)
 * @returns {{ files: Map<string, { text: string, mode: number }>, varying: { path: string, why: string }[], ref: string, slug?: string }} `varying` non-empty = the template cannot be built (no files)
 */
export function templateFiles({ lang = DEFAULT_LANGUAGE, ref = defaultRef() } = {}) {
  const problem = languageProblem(lang);
  if (problem) throw new Error(problem);
  const { workflows, varying } = neutralWorkflows({ language: lang, ref });
  if (varying.length) return { files: new Map(), varying, ref };
  const slug = teamwainSlug(workflows);
  const files = new Map(workflows);
  const put = (path, text) => files.set(path, { text, mode: 0o644 });
  put(BOOTSTRAP_FILE, bootstrapWorkflow({ slug, ref }));
  put(START_FORM_FILE, startForm(lang));
  put(IDEA_FORM_FILE, ideaForm(lang));
  // T28a (#465): every README names the form EXACTLY as GitHub shows it (`name:` of the form of the template language), never a second spelling
  const formName = t('setup.form.name', {}, lang);
  put(README_FILE, readme(lang, { ref, slug, formName }));
  for (const other of LANGUAGES.filter((l) => l !== lang)) put(readmeFile(other), readme(other, { ref, slug, formName }));
  return { files, varying, ref, slug };
}

/** An output directory may be new, empty, or hold only `.git` (a fresh clone of the template repository): anything else would be overwritten or mixed with old files. */
function checkOut(out) {
  if (!existsSync(out)) return null;
  const left = readdirSync(out).filter((f) => f !== '.git');
  return left.length ? `the output directory is not empty (${left.slice(0, 3).join(', ')}${left.length > 3 ? ', ...' : ''}): build into an empty one (a clone of the template repository with everything but .git removed)` : null;
}

/**
 * @param {{ out: string, lang?: string, ref?: string }} o
 * @returns {{ code: number, lines: string[], files?: string[] }} 0 ok, 1 the workflows are not the same for every repository (nothing written), 2 bad input / output directory
 */
export function buildTemplate({ out, lang = DEFAULT_LANGUAGE, ref }) {
  if (!out) return { code: 2, lines: ['template build: --out <dir> is required'] };
  const dirProblem = checkOut(out);
  if (dirProblem) return { code: 2, lines: [`template build: ${dirProblem}`] };
  let built;
  try { built = templateFiles({ lang, ref }); } catch (e) { return { code: 2, lines: [`template build: ${String(e.message).split('\n')[0]}`] }; }
  if (built.varying.length) {
    return { code: 1, lines: [...built.varying.map((v) => `template build: ${v.path} differs with ${v.why}: the template needs workflows without the name of the repository (workflows.repoRef)`), 'nothing was written'] };
  }
  try {
    mkdirSync(out, { recursive: true });
    const root = realRoot(out);
    for (const [path, f] of built.files) writeSafe(root, path, f.text, { mode: f.mode });
  } catch (e) { return { code: 2, lines: [`template build: ${String(e.message).split('\n')[0]}`] }; }
  const files = [...built.files.keys()].sort();
  const note = `note: the tag ${built.ref} must already exist in ${built.slug} and contain actions/setup-ci (#251) and the fork guard of the reusable workflows (#261); without it every workflow of the new repository fails (docs/vydani.md)`;
  return { code: 0, lines: [`template build: ${files.length} files in ${out} (language ${lang}, teamwain ${built.ref})`, note, ...files.map((f) => `  ${f}`)], files };
}
