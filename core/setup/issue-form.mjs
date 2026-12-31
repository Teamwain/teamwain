// core/setup/issue-form.mjs — the GitHub issue FORM of `teamwain setup --ci --from-issue N` (T10a, issue #251).
// Two directions, one source (`QUESTIONS` of answers.mjs, so the form and the questions cannot drift apart):
//  - `issueFormYaml(lang)` generates the YAML of the form (items have `id` = the key of the question; dropdown for `choices`),
//  - `parseIssueForm(body)` reads the body GitHub renders from a filled form (`### <label>\n\n<value>`; an empty value is `_No response_`).
// The parser maps a section to a question ONLY by its label (en or cs, from the catalog) and never guesses: a duplicate or a value outside the choices is an error; an unknown section is a warning and is ignored (T50g).
import { DEFAULT_LANGUAGE, LANGUAGES, t } from '#core/i18n/index.mjs';
import { AI_MODES_ALL, AI_WINDOW_FORMS, startOf, validTimezone, windowOfChoice } from '#core/dispatch/ai-mode.mjs';
import { QUESTIONS, SESSIONS, normalizeYesNo, yesNoLabel } from './answers.mjs';

/** What GitHub renders for an input / textarea / dropdown the person left empty. */
export const EMPTY_RESPONSE = '_No response_';
/**
 * T14c (#317): the free-text field "advisor result" (the block `teamwain-profile/1` pasted from the advisor chat). Not a question of the wizard (`QUESTIONS`): it is only in the form of the template
 * (`issueFormYaml(..., { advisor: true })`), is read by `parseIssueForm` as `advisor` and judged by core/profiles (an empty field = no profile, today's behaviour).
 */
export const ADVISOR_KEY = 'advisor';

/**
 * T50e (#533): how the AI is connected (`ai.mode` of the config). NOT a question of the wizard and NOT in the form of the template (like the advisor field): only the install wizard writes it
 * (`### AI mode` + `chat-task`), the parser reads it as `aiMode` and `stagedInit` hands it to `init`. A form without it (every older issue) = no `ai` section = the behaviour before T50e.
 */
export const AI_MODE_KEY = 'aiMode';

/**
 * T50g: when the hourly chat task runs (`ai.window`: `day` | `always` | T50h `<from>-<to>`) and the time zone of the person (`project.timezone`). Like `aiMode`: only the install wizard writes them
 * (`### AI window`, `### Time zone`), the parser reads them as `aiWindow` / `timezone`. A form without them (every older issue) = no window (`always`) and `UTC`.
 */
export const AI_WINDOW_KEY = 'aiWindow';
export const TIMEZONE_KEY = 'timezone';

/** T144 (#1312): `true` = `office.actions` of the config: the company desk from the page of the project. Like `aiMode`: only the install wizard writes it (`### Company desk`), an issue without it = no `office` section. */
export const OFFICE_KEY = 'officeActions';

/** Questions a beginner sees in the form (the order of `QUESTIONS`). Not here: `repo` / `owner` (come from GITHUB_REPOSITORY), `agent`, `packageJson` and the four commands (another stack = a terminal). */
export const FORM_KEYS = Object.freeze(['projectLanguage', 'approvers', 'sessions', 'run', 'deploy', 'notify', 'format', 'build', 'trialIssue', 'chat', 'language', 'collaborators', 'design', 'designDetail']);
/** Choices narrowed for a beginner (the rest of `QUESTIONS.choices` stays valid in an answers file): `agent-cli` needs the question `agent`, `server` needs a server of its own. */
const FORM_CHOICES = Object.freeze({ sessions: SESSIONS.filter((s) => s !== 'agent-cli'), run: ['actions', 'manual'] });
/** Catalog name of a question (the same mapping as `questionText`). */
const NAMES = Object.freeze({ projectLanguage: 'language', language: 'chatLanguage' });
const nameOf = (key) => NAMES[key] ?? key;

const question = (key) => QUESTIONS.find((q) => q.key === key);
/** Choices of a form question (`null` = free text). */
export const formChoices = (q) => (q.choices ? (FORM_CHOICES[q.key] ?? q.choices) : null);
export const formLabel = (key, lang) => t(`setup.form.label.${nameOf(key)}`, {}, lang);
/** A dropdown option as shown. GitHub reserves the word "None" for an empty dropdown, so `none` is shown with a note; the parser accepts both forms (in any language). */
export const optionText = (q, value, lang) => (q.yesNo ? yesNoLabel(value, lang) : String(value).toLowerCase() === 'none' ? t('setup.form.optionNone', { value }, lang) : String(value));

/** Questions the form shows as a multi-line textarea (T28a, #465): the answer is still ONE line of data (line breaks are folded into spaces by the parser), only the box is bigger and easy to find. */
export const TEXTAREA_KEYS = Object.freeze(['designDetail']);
/**
 * Labels that issues created by an OLDER form carry (T28a renamed the field of the design). The parser still maps them, so an issue made before the rename is not rejected as "unknown section".
 * key -> label (lower case) -> language of that label.
 */
const LEGACY_LABELS = Object.freeze({
  designDetail: Object.freeze({ 'design: link, brand or reference': 'en', 'design: odkaz, značka nebo vzor': 'cs', 'design: link, marke oder vorbild': 'de' }),
});

/** T80d: headings of the human wrapper the install wizard puts around its fields (worker/src/input.mjs `issueBody`): no question, skipped without a warning. */
const WRAPPER_LABELS = new Set(LANGUAGES.flatMap((lang) => ['heading', 'end'].map((k) => t(`setup.issueIntro.${k}`, {}, lang).toLowerCase())));

/** label (lower case) -> { key, lang } for every form question in every language. A label that would mean two questions is a programming error. */
function labelMap() {
  const map = new Map();
  for (const [key, labels] of Object.entries(LEGACY_LABELS)) for (const [label, lang] of Object.entries(labels)) map.set(label, { key, lang });
  for (const key of [...FORM_KEYS, ADVISOR_KEY, AI_MODE_KEY, AI_WINDOW_KEY, TIMEZONE_KEY, OFFICE_KEY]) for (const lang of LANGUAGES) {
    const id = formLabel(key, lang).trim().toLowerCase();
    if (map.has(id) && map.get(id).key !== key) throw new Error(`form label "${id}" is used by ${map.get(id).key} and ${key}`);
    if (!map.has(id)) map.set(id, { key, lang });
  }
  return map;
}

/** The value of a choice question: the canonical choice, or `undefined` when the text is none of the options (case-insensitive, any language, with or without the note of `none`). */
function matchChoice(q, raw) {
  const text = raw.trim().toLowerCase();
  if (q.yesNo) { const v = normalizeYesNo(text); return q.choices.includes(v) ? v : undefined; }
  return formChoices(q).find((c) => c.toLowerCase() === text || LANGUAGES.some((l) => optionText(q, c, l).toLowerCase() === text));
}

/**
 * @param {string} body the body of the issue created from the form
 * @returns {{ answers: object, errors: string[], warnings: string[], lang: string, advisor?: string }} raw answers for `normalizeAnswers` (no repo / owner: the caller adds them);
 *   `lang` = the project language answered, else the language of the labels, else the default
 */
export function parseIssueForm(body) {
  const errors = [];
  const warnings = [];
  const labels = labelMap();
  const sections = [];
  const outside = [];
  let cur = null;
  for (const line of String(body ?? '').replace(/\r\n?/g, '\n').split('\n')) {
    const m = /^###[ \t]+(.+?)[ \t]*$/.exec(line);
    // The advisor field holds text pasted from another chat: a markdown heading in it (`### ...`) is part of the text, not a new section (the field is the LAST one of the form).
    const inAdvisor = cur !== null && labels.get(cur.label.trim().toLowerCase())?.key === ADVISOR_KEY;
    if (m && !(inAdvisor && !labels.has(m[1].trim().toLowerCase()))) { cur = { label: m[1], lines: [] }; sections.push(cur); } else if (cur) cur.lines.push(line); else outside.push(line);
  }
  if (!sections.length) return { answers: {}, errors: ['the issue has no form section (### <label>): it was not created from the setup form'], warnings, lang: DEFAULT_LANGUAGE };
  if (outside.join('').trim()) errors.push('text outside of the form sections');
  const seen = new Map(); // key -> raw value
  const langVotes = {};
  for (const s of sections) {
    const hit = labels.get(s.label.trim().toLowerCase());
    // T50g: a section this parser does not know (a newer wizard than this template) is logged and ignored, never guessed; the installation does not stop for it (a duplicate or text outside still does)
    if (!hit) { if (!WRAPPER_LABELS.has(s.label.trim().toLowerCase())) warnings.push(`unknown section "${s.label}" was ignored`); continue; }
    langVotes[hit.lang] = (langVotes[hit.lang] ?? 0) + 1;
    if (seen.has(hit.key)) { errors.push(`section "${s.label}" is there twice`); continue; }
    const value = s.lines.join('\n').trim();
    seen.set(hit.key, value === EMPTY_RESPONSE ? '' : value);
  }
  let aiMode; // T50e: undefined = the field is not there / empty
  const aiRaw = seen.get(AI_MODE_KEY);
  if (aiRaw) { const m = AI_MODES_ALL.find((x) => x === aiRaw.trim().toLowerCase()); if (m) aiMode = m; else errors.push(`"${formLabel(AI_MODE_KEY, 'en')}": "${aiRaw}" is not one of ${AI_MODES_ALL.join(' | ')}`); }
  let aiWindow; // T50g: undefined = the field is not there / empty
  const winRaw = seen.get(AI_WINDOW_KEY);
  if (winRaw) { const w = winRaw.trim().toLowerCase(); if (windowOfChoice(w)) aiWindow = w; else errors.push(`"${formLabel(AI_WINDOW_KEY, 'en')}": "${winRaw}" is not one of ${AI_WINDOW_FORMS.join(' | ')}`); }
  let timezone; // T50g: a name the runtime does not know is ignored with a warning (the time zone stays UTC), it never stops the installation
  const tzRaw = seen.get(TIMEZONE_KEY)?.trim();
  if (tzRaw) { if (validTimezone(tzRaw)) timezone = tzRaw; else warnings.push(`"${formLabel(TIMEZONE_KEY, 'en')}": "${tzRaw.slice(0, 64)}" is not a known time zone and was ignored (UTC)`); }
  let officeActions; // T144: undefined = the field is not there / empty; only the two plain words
  const officeRaw = seen.get(OFFICE_KEY);
  if (officeRaw) { if (['true', 'false'].includes(officeRaw)) officeActions = officeRaw === 'true'; else errors.push(`"${formLabel(OFFICE_KEY, 'en')}": "${officeRaw}" is not one of true | false`); }
  const advisor = seen.get(ADVISOR_KEY); // undefined = the form has no such field (an older form), '' = left empty
  const answers = {};
  for (const q of QUESTIONS.filter((x) => FORM_KEYS.includes(x.key))) {
    let raw = seen.get(q.key);
    if (raw === undefined || raw === '') continue; // not in the form / left empty = the default of the question
    if (q.when && !q.when(answers)) { warnings.push(`"${formLabel(q.key, 'en')}" does not apply to the other answers and was ignored`); continue; }
    if (TEXTAREA_KEYS.includes(q.key)) raw = raw.replace(/\s*\n\s*/g, ' ').trim(); // a textarea: line breaks are folded, the value stays one line of data
    if (raw.includes('\n')) { errors.push(`"${formLabel(q.key, 'en')}" must be one line`); continue; }
    if (q.choices) {
      const v = matchChoice(q, raw);
      if (v === undefined) { errors.push(`"${formLabel(q.key, 'en')}": "${raw}" is not one of ${(q.yesNo ? q.choices : formChoices(q)).join(' | ')}`); continue; }
      answers[q.key] = v;
    } else answers[q.key] = raw;
  }
  // T83b: the mode belongs to one AI; the name of another one next to it is a contradiction, never a guess
  const start = startOf(aiMode);
  if (start && answers.sessions !== undefined && answers.sessions !== start.sessions) errors.push(`"${formLabel(AI_MODE_KEY, 'en')}": "${aiMode}" is for ${start.sessions}, not for ${answers.sessions}`);
  const votes = Object.entries(langVotes).sort((a, b) => b[1] - a[1]);
  const lang = LANGUAGES.includes(answers.projectLanguage) ? answers.projectLanguage : (votes[0]?.[0] ?? DEFAULT_LANGUAGE);
  return { answers, errors, warnings, lang, ...(advisor === undefined ? {} : { advisor }), ...(aiMode === undefined ? {} : { aiMode }), ...(aiWindow === undefined ? {} : { aiWindow }), ...(timezone === undefined ? {} : { timezone }), ...(officeActions === undefined ? {} : { officeActions }) };
}

const q2 = (s) => JSON.stringify(String(s)); // a JSON string is a valid double-quoted YAML scalar: no escaping rules of our own
const indent = (n, lines) => lines.map((l) => `${' '.repeat(n)}${l}`);

/** YAML of the GitHub issue form in a language; `title` / `labels` override the defaults (the template of #252 decides how the workflow recognizes the issue). */
export function issueFormYaml(lang = DEFAULT_LANGUAGE, { title, labels, advisor = false } = {}) {
  const T = (k, v) => t(`setup.form.${k}`, v, lang);
  const out = [`name: ${q2(T('name'))}`, `description: ${q2(T('description'))}`, `title: ${q2(title ?? T('title'))}`];
  if (labels?.length) out.push('labels:', ...labels.map((l) => `  - ${q2(l)}`));
  out.push('body:', '  - type: markdown', '    attributes:', `      value: ${q2(T('intro'))}`);
  for (const key of FORM_KEYS) {
    const q = question(key);
    const choices = q.choices ? (q.yesNo ? q.choices : formChoices(q)) : null;
    const dflt = choices ? choices.indexOf(q.def({})) : -1; // a conditional question has no default: left empty it is `_No response_`
    const hasDefault = dflt >= 0 && !q.when;
    out.push(`  - type: ${choices ? 'dropdown' : TEXTAREA_KEYS.includes(key) ? 'textarea' : 'input'}`, `    id: ${key}`, '    attributes:', `      label: ${q2(formLabel(key, lang))}`, `      description: ${q2(T(`desc.${nameOf(key)}`))}`);
    if (choices) out.push('      options:', ...indent(8, choices.map((c) => `- ${q2(optionText(q, c, lang))}`)), ...(hasDefault ? [`      default: ${dflt}`] : []));
    out.push('    validations:', `      required: ${hasDefault}`);
  }
  // T14c: the LAST field, optional, a textarea (the pasted block is several lines long)
  if (advisor) out.push('  - type: textarea', `    id: ${ADVISOR_KEY}`, '    attributes:', `      label: ${q2(formLabel(ADVISOR_KEY, lang))}`, `      description: ${q2(T(`desc.${ADVISOR_KEY}`))}`, '    validations:', '      required: false');
  return `${out.join('\n')}\n`;
}
