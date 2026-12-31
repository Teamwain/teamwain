// core/takeover/inspect-comment.mjs — T94e1 (#1096): the inspection and the plan as ONE comment in an issue of the project: sentences for the person and one block for the server. PURE.
// The names in the project are a stranger's text: in the sentences they are code without the signs that end it or call a person; in the block every unusual character is a JSON escape, so the server still gets the real path.
// A PUBLIC project: anybody reads the comment, so nothing depends on what the search for secrets found, not even a number. It says only that the person has to run the search at home.
import { t } from '#core/i18n/index.mjs';
import { planLines } from './plan-report.mjs';
import { reportLines } from './report.mjs';
import { plain, wordsIn } from './wording.mjs';

/** Version of the block: the server reads it. */
export const INSPECT_FORMAT = 1;
/** The first line of the comment; a second run finds the comment by it. */
export const INSPECT_MARKER = '<!-- teamwain:takeover-inspect -->';
/** GitHub takes 65536 characters in one comment. */
const MAX_TEXT = 25000;
const MAX_BLOCK = 25000;
const MAX_NAME = 160;
const MAX_ITEM = 600;
/** Items of every list in the block: the first number with which the block fits. The rest is counted in `more`. */
const LIST_SIZES = Object.freeze([200, 50, 15, 5, 0]);

const SIGNS = Object.freeze({ '`': "'", '@': '＠', '<': '‹', '>': '›' });
/** A name from the project inside a sentence. */
export const asCode = (name) => { const s = plain(name).replace(/[`@<>]/g, (c) => SIGNS[c]); return `\`${s.length > MAX_NAME ? `${s.slice(0, MAX_NAME)}…` : s}\``; };
/** JSON in which only letters, numbers and the signs of JSON itself are written as they are. */
const safeJson = (data) => JSON.stringify(data).replace(/[^A-Za-z0-9 _{}[\]":,./\\-]/g, (c) => `\\u${c.charCodeAt(0).toString(16).padStart(4, '0')}`);

/** Blockers that say what the search for secrets found, or where it did not look. */
const ABOUT_SECRETS = Object.freeze(['secrets', 'firebaseKey', 'unscanned']);
const withoutSecrets = (x) => ({ ...x, blockers: x.blockers.filter((b) => !ABOUT_SECRETS.includes(b.code)) });
const placesOf = (mobile) => mobile.secrets.map((s) => `${s.file}:${s.line}`);

/** Only paths, numbers and words from our tables: no value of a setting, no name of a workflow, no text of a file. */
function blockOf({ report: r, plan: p, isPublic, run, sha }, size) {
  const list = (items, pick = (x) => x) => {
    const shown = items.slice(0, size).map(pick).filter((x) => JSON.stringify(x).length <= MAX_ITEM);
    return { items: shown, more: items.length - shown.length };
  };
  const coded = (items) => items.map((x) => ({ code: x.code, ...(x.level ? { level: x.level } : {}), ...list(x.items) }));
  return {
    format: INSPECT_FORMAT, run, sha,
    secrets: isPublic ? 'checkAtHome' : 'checked',
    inspection: {
      complete: r.complete, files: r.fileCount, kind: r.kind,
      unseen: list(r.unseen ?? []), skipped: list(r.skippedFolders),
      parts: list(r.parts, ({ path, stack, profile, packageManager, tests }) => ({ path, stack, profile, packageManager, tests })),
      deployments: r.deployments.map((d) => ({ target: d.target, ...list(d.files) })),
      data: r.data.map((d) => ({ store: d.store, ...list(d.files) })),
      workflows: list(r.workflows, ({ path, triggers, purposes }) => ({ path, triggers, purposes })),
      aiFiles: list(r.aiFiles, (f) => f.path),
      questions: coded(r.questions), blockers: coded(r.blockers),
      ...(r.mobile ? { mobile: { recipes: list(r.mobile.recipes, ({ service, file }) => ({ service, file })), warnings: [...new Set(r.mobile.warnings.map((w) => w.code))], ...(isPublic ? {} : { secrets: list(placesOf(r.mobile)) }) } } : {}),
    },
    plan: {
      state: p.state, complete: p.configComplete, missing: p.configMissing, later: p.later.length,
      add: list(p.add, ({ path, why }) => ({ path, why })), conflicts: list(p.conflicts, ({ path, way }) => ({ path, way })),
      questions: coded(p.questions), blockers: coded(p.blockers),
    },
  };
}

/** Sentences for the person. The part about the mobile app is short: its full report quotes names from the recipe. */
function sentences({ report, plan, isPublic }, lang) {
  const { some } = wordsIn(lang, asCode);
  const say = (key, vars) => t(`takeover.inspect.${key}`, vars, lang);
  const { mobile, ...rest } = report;
  const { mobile: _, ...planned } = { ...plan, facts: plan.facts.filter((f) => f.source !== 'answer') }; // what GitHub told us the person did not
  const shown = plan.state === 'ready' ? { ...rest, questions: [], blockers: [] } : rest; // the plan repeats them
  const all = [
    ...(isPublic ? [`**${say('public')}**`, ''] : []),
    ...reportLines(shown, lang, asCode).map((l, i) => (i ? l : `### ${l}`)),
    ...(mobile ? ['', say('mobile', { files: some(mobile.recipes.map((x) => x.file)) })] : []),
    ...(mobile && !isPublic && mobile.secrets.length ? [say('mobileSecrets', { places: some(placesOf(mobile)) })] : []),
    '', ...planLines(planned, lang, asCode).map((l, i) => (i ? l : `### ${l}`)),
  ];
  const lines = [];
  let left = MAX_TEXT;
  for (const line of all) { left -= line.length + 1; if (left < 0) return [...lines, '', say('cut')]; lines.push(line); }
  return lines;
}

/**
 * @param {{ report: object, plan: object, isPublic: boolean, run: string, sha: string }} o `report` of `inspectFolder`, `plan` of `planFolder`, `run` = the address of the run, `sha` = the commit that was read
 * @returns {string} the whole comment
 */
export function inspectComment({ report, plan, isPublic, run, sha }, lang) {
  const o = isPublic === false ? { report, plan, isPublic, run, sha } : { report: withoutSecrets(report), plan: withoutSecrets(plan), isPublic: true, run, sha };
  const block = LIST_SIZES.map((size) => safeJson(blockOf(o, size))).find((text, i) => text.length <= MAX_BLOCK || i === LIST_SIZES.length - 1);
  return [INSPECT_MARKER, ...sentences(o, lang), '', `<details><summary>${t('takeover.inspect.machine', {}, lang)}</summary>`, '', '```json', block, '```', '', '</details>', ''].join('\n');
}
