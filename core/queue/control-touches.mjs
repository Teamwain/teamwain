// core/queue/control-touches.mjs — CH29: a step whose `touches` name a whole folder always collides with a protected file that may lie anywhere (`**/.semgrepignore`), so `claim` refuses it for ever, also after a person confirmed it.
// The protection stays as it is (protectedPathsOf, forbiddenTouches). Here is only: which entries claim will refuse, said before the step is created, and the same header with exact files for a step that has it already. PURE.
import { forbiddenTouches, isSafeGlob } from '#core/risk/risk.mjs';
import { parseMeta } from './prompt-issue.mjs';
import { touchExists } from './issue-repo-check.mjs';

/** More files than this in one header is no step any more, it is left to a person. */
const MAX_FILES = 400;
/** A path the header can carry: the list is separated by commas, and `[`, `{` would be read as a pattern. */
const isPlain = (p) => isSafeGlob(p) && !/[,*?[\]{}\s]/.test(p);
const isWide = (entry, repoFiles) => /[*?[\]{}]|\/$/.test(entry) || (!/[^/]\.[A-Za-z0-9]+$/.test(entry) && !repoFiles.includes(entry));

/** What `claim` will refuse whatever anybody confirms: `wide` = a folder or a pattern (exact files in it may pass), `own` = a control file itself, which only a person changes. */
export function controlTouches(touches, protectedPaths, repoFiles = []) {
  const hits = (touches ?? []).filter((x) => forbiddenTouches([x], protectedPaths).length > 0);
  return { wide: hits.filter((x) => isWide(x, repoFiles)), own: hits.filter((x) => !isWide(x, repoFiles)) };
}

/** `touches:` line of exact files: what is there, and `+` before what is not. */
export const touchesLine = (paths, repoFiles) => `touches: ${paths.map((p) => (repoFiles.includes(p) ? p : `+${p}`)).join(', ')}`;

/**
 * The same step with exact files instead of folders: every file that lies in them now, and the new ones its text names in `code`. No protected file gets in.
 * `more(body)` = further paths for this kind of step (the conversion for the colleagues, core/office/touches.mjs).
 * @returns {{ line: string, body: string } | null} null = nothing to correct, or a machine cannot tell
 */
export function correctedTouches(body, { wq, protectedPaths, repoFiles, more = () => [] }) {
  const { meta, errors } = parseMeta(body, wq);
  if (!meta || errors.length || !meta.touches?.length) return null;
  const { wide, own } = controlTouches(meta.touches, protectedPaths, repoFiles);
  if (!wide.length || own.length) return null;
  const may = (p) => isPlain(p) && !isWide(p, repoFiles) && forbiddenTouches([p], protectedPaths).length === 0;
  const named = [...String(body).matchAll(/`([^`\s]{1,200})`/g)].map((m) => m[1].replace(/^\+/, ''));
  const inside = [...repoFiles, ...named].filter((p) => may(p) && wide.some((w) => touchExists(w, [p])));
  const paths = [...new Set([...meta.touches.filter((x) => !wide.includes(x)), ...inside, ...more(body).filter(may)])];
  if (!inside.length || paths.length > MAX_FILES) return null;
  const line = touchesLine(paths, repoFiles), end = body.indexOf('-->');
  return { line, body: body.slice(0, end).replace(/^([ \t]*)touches[ \t]*:[^\r\n]*/m, (_, space) => space + line) + body.slice(end) };
}
