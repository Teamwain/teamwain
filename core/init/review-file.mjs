// core/init/review-file.mjs — T37 (#492): the project's review checklist (REVIEW.md) as a starter file of `init`.
// The template variable `files.reviewChecklist` (teamwain.templates.json) names the path; empty = the project has no checklist and nothing is written (an existing project is not changed).
// `teamwain init` sets it to REVIEW_FILE, so a new project gets the starter list and the routines that read it. The file is the project's own data afterwards (`starter: true`: never overwritten by `sync`).
import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { REVIEW_FILE } from '../queue/review-items.mjs';

export { REVIEW_FILE };
/** The template variable that names the checklist path. */
export const REVIEW_VAR = 'files.reviewChecklist';
const SAFE_PATH = /^(?!\/)(?!\.\/)(?!.*\/\/)(?!.*(^|\/)\.\.?(\/|$))[A-Za-z0-9._/-]+(?<!\/)$/;
/** Template of the starter checklist per language (`templates/template-repo/REVIEW.<lang>.md`); cs is the fallback like for every template. */
const TEMPLATE_FALLBACK = 'cs';

/**
 * @param {object} context the render context (`files.reviewChecklist` = path or '')
 * @returns {{ file?: { path: string, text: string, mode: number, template: string, starter: true }, error?: string }} `{}` = no checklist configured
 */
export function reviewChecklistFile(context, lang, templatesDir) {
  const path = context?.files?.reviewChecklist;
  if (typeof path !== 'string' || path === '') return {};
  if (!SAFE_PATH.test(path)) return { error: `${REVIEW_VAR}: "${path}" is not a safe relative path` };
  const name = [lang, TEMPLATE_FALLBACK].map((l) => `REVIEW.${l}.md`).find((f) => existsSync(join(templatesDir, 'template-repo', f)));
  if (!name) return { error: `templates/template-repo: no REVIEW.${lang}.md` };
  return { file: { path, text: readFileSync(join(templatesDir, 'template-repo', name), 'utf8'), mode: 0o644, template: `template-repo/${name}`, starter: true } };
}
