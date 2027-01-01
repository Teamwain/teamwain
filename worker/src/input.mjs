// worker/src/input.mjs — everything the wizard backend accepts from the browser is checked here (T28d, #468). Pure functions, no IO.
// The browser is untrusted: unknown keys, wrong types, too long values and line breaks where one line is expected are refused (400) - the bad VALUE is never echoed back.
// The installation itself still validates the answers (core/setup/issue-form.mjs parses the issue body this file writes); a test in scripts/wizard/__tests__/ reads the body
// back with that very parser, so the labels below cannot drift from the form.

/** English labels of the questions of the form "Install teamwain" (locales/en/setup.json `setup.form.label.*`), by the answer key of core/setup/issue-form.mjs FORM_KEYS. */
export const FORM_LABELS = Object.freeze({
  projectLanguage: 'Project language',
  approvers: 'More approvers',
  sessions: 'Who does the work',
  run: 'How the factory is started',
  deploy: 'Deployment',
  notify: 'Notifications',
  format: 'Webhook format',
  build: 'Mobile build',
  trialIssue: 'Trial issue',
  chat: 'Chat layer',
  language: 'Language of the Chat',
  collaborators: 'Outside collaborators',
  design: 'Do you have a design?',
  designDetail: '👉 Link or description of the design (empty only for none)',
  advisor: 'Advisor result',
  aiMode: 'AI mode',
  aiWindow: 'AI window',
  timezone: 'Time zone',
  officeActions: 'Company desk',
});
/** The multi-line field (the pasted `teamwain-profile` block of the advisor). */
export const ADVISOR_KEY = 'advisor';
/** T50e (#533): how the AI is connected (`ai.mode` of the config). The values of core/dispatch/ai-mode.mjs (the worker is deployed alone, so it keeps its own copy; a test keeps both the same). */
export const AI_MODE_KEY = 'aiMode';
export const AI_MODES = Object.freeze(['routines-api', 'chat-task']);
export const AI_MODE_CHAT_TASK = 'chat-task';
/** T50g: when the hourly chat task runs (`day` = daytime of an older wizard, `always`, or T50h the hours `<from>-<to>`: `8-18`, `20-6` = over midnight) and the time zone of the person. The values of core/dispatch/ai-mode.mjs (own copy, pinned by a test). */
export const AI_WINDOW_KEY = 'aiWindow';
export const AI_WINDOWS = Object.freeze(['day', 'always']);
export const AI_WINDOW_HOURS_RE = /^(\d|1\d|2[0-3])-([1-9]|1\d|2[0-4])$/;
const validWindow = (v) => { const m = AI_WINDOW_HOURS_RE.exec(v); return AI_WINDOWS.includes(v) || (!!m && m[1] !== m[2]); };
export const TIMEZONE_KEY = 'timezone';
export const TIMEZONE_RE = /^[A-Za-z][A-Za-z0-9_+/-]{0,63}$/;
/** T144 (#1312): `true` = the project gets the company desk on its page on GitHub (`office.actions`; the installation does it only in a private project). An installation issue without the answer looks as before: the section is left out. */
export const OFFICE_KEY = 'officeActions';
/** What GitHub writes for an empty field (the parser reads it as "left empty"). */
export const EMPTY_RESPONSE = '_No response_';
/** Title prefix the bootstrap workflow of the template starts on (core/template/profile.mjs START_TITLE_PREFIX). */
export const START_TITLE_PREFIX = '[teamwain:start]';
/** One title for every language: the caller (projects.mjs) takes a constant. */
export const ISSUE_TITLE = `${START_TITLE_PREFIX} Instalace · Setup · Einrichtung`;
/** T80d: what a person reads in the installation issue, by project language (`setup.issueIntro` of the locales; own copy, pinned by a test). */
export const ISSUE_INTRO = Object.freeze({
  cs: Object.freeze({ heading: 'Tohle vyplnil průvodce', text: 'Nic tu neupravujte. Až bude hotovo, napíšu vám sem.', summary: 'Údaje pro stroj', end: 'Konec údajů' }),
  en: Object.freeze({ heading: 'The wizard filled this in', text: 'Do not edit anything here. I will write to you here when it is done.', summary: 'Data for the machine', end: 'End of the data' }),
  de: Object.freeze({ heading: 'Das hat der Assistent ausgefüllt', text: 'Bitte ändern Sie hier nichts. Wenn alles fertig ist, schreibe ich Ihnen hier.', summary: 'Daten für die Maschine', end: 'Ende der Daten' }),
});
/** T80f (#751): the invisible mark in the installation issue: the chat writes it once the hourly task exists (T100d, `ai.claude.message` of the wizard), else the first run of that task does (templates/<lang>/routines/hodinova.md; tests keep them the same). */
export const AI_CONNECTED_MARK = '<!-- teamwain-ai-connected v1 -->';
/** CH17: every installation says where its files are: in the draft PR of this number (0 = no PR), or in the default branch (no number). The marks of core/setup/ci.mjs `filesWaitMark`, `FILES_IN_MARK`. */
export const FILES_MARK_RE = /<!-- teamwain-files-(?:wait v1 #(\d{1,9})|in v1) -->/;
/** The repository secret of the beginner profile that holds the lines NAME=value of the Dispatcher (core/dispatch/actions-config.mjs ACTIONS_SECRETS.env). */
export const DISPATCH_SECRET = 'TEAMWAIN_DISPATCH_ENV';
export const LIMITS = Object.freeze({ answer: 300, advisor: 8000, body: 16384 });

/** The longest name of a repository on GitHub. */
export const NAME_MAX = 100;
const REPO_NAME_RE = new RegExp(`^[A-Za-z0-9._-]{1,${NAME_MAX}}$`);
const LOGIN_RE = /^(?=.{1,39}$)[A-Za-z0-9][A-Za-z0-9-]*(?:_[A-Za-z0-9]+)?$/; // as core/github/login.mjs (a test compares them)
/** A name for the new repository (GitHub's own rule, without `.`/`..` and `.git` at the end) or null. */
export function repoName(v) {
  if (typeof v !== 'string' || !REPO_NAME_RE.test(v) || v === '.' || v === '..' || /\.git$/i.test(v)) return null;
  return v;
}

/**
 * `:repo` of a path: `name` (the owner is the signed-in user) or `owner/name` url-encoded; the owner must be that user. -> `{ owner, name }` | null.
 * T101c (#1141): with `company` (org.mjs orgOn, only the routes that check the rights at GitHub) another owner passes as `{ owner, name, org: true }`: a claim to be proven, not a right.
 */
export function repoOfPath(segment, login, { company = false } = {}) {
  let text;
  try { text = decodeURIComponent(segment); } catch { return null; }
  const parts = text.split('/');
  if (parts.length > 2) return null;
  const [owner, name] = parts.length === 2 ? parts : [login, parts[0]];
  if (!LOGIN_RE.test(owner) || !repoName(name)) return null;
  if (owner.toLowerCase() === String(login).toLowerCase()) return { owner: login, name };
  return company && !owner.includes('_') ? { owner, name, org: true } : null; // a company has no underscore in its name, only the accounts it runs for its people
}

const knownLabelLine = (line) => Object.values(FORM_LABELS).some((l) => line.trim().toLowerCase() === `### ${l.toLowerCase()}`);

/** Answers of the wizard -> `{ answers }` | `{ error }` (error = the key at fault, never its value). Only the keys of the form, all strings. */
export function checkAnswers(raw) {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return { error: 'answers' };
  const answers = {};
  for (const [k, v] of Object.entries(raw)) {
    if (!Object.hasOwn(FORM_LABELS, k)) return { error: `answers.${k}` };
    if (v === undefined || v === null || v === '') continue;
    if (typeof v !== 'string') return { error: `answers.${k}` };
    if (k === AI_MODE_KEY) {
      if (!AI_MODES.includes(v)) return { error: `answers.${k}` };
    } else if (k === OFFICE_KEY) {
      if (!['true', 'false'].includes(v)) return { error: `answers.${k}` };
    } else if (k === AI_WINDOW_KEY) {
      if (!validWindow(v)) return { error: `answers.${k}` };
    } else if (k === TIMEZONE_KEY) {
      // a name of another shape is not an error of the person: the window is counted in UTC then (the installation checks the name again)
      answers[k] = TIMEZONE_RE.test(v.trim()) && v.length <= LIMITS.answer ? v.trim() : 'UTC';
      continue;
    } else if (k === ADVISOR_KEY) {
      // the advisor block is several lines long; a line that looks like another section of the form would end the field early
      if (v.length > LIMITS.advisor || v.split(/\r?\n/).some(knownLabelLine)) return { error: `answers.${k}` };
    } else if (v.length > LIMITS.answer || /[\r\n]/.test(v) || v.trim().startsWith('###')) return { error: `answers.${k}` };
    answers[k] = v.trim();
  }
  return { answers };
}

/**
 * The body of the installation issue: a sentence for the person, then the fields for the machine, folded, in the shape GitHub renders a filled form
 * (`### <label>`, an empty line, the value or `_No response_`; order = FORM_LABELS). The parser refuses text before the first section, so the sentence and the
 * closing `</details>` are sections of their own, which it skips.
 */
export function issueBody(answers) {
  const intro = Object.hasOwn(ISSUE_INTRO, answers.projectLanguage) ? ISSUE_INTRO[answers.projectLanguage] : ISSUE_INTRO.en;
  const out = [`### ${intro.heading}`, '', intro.text, '', '<details>', `<summary>${intro.summary}</summary>`, ''];
  for (const [key, label] of Object.entries(FORM_LABELS)) if (key !== OFFICE_KEY || answers[key]) out.push(`### ${label}`, '', answers[key] ? String(answers[key]).replace(/\r\n?/g, '\n') : EMPTY_RESPONSE, '');
  out.push(`### ${intro.end}`, '', '</details>', '');
  return out.join('\n');
}

/** True when the installation issue (title `[teamwain:start]…`) asks for the hourly chat task (`### AI mode` = `chat-task`): the Claude path stores no secret, so `progress` does not report that step. */
export function chatTaskOfBody(body) {
  const m = new RegExp(`^###[ \\t]+${FORM_LABELS[AI_MODE_KEY]}[ \\t]*\\r?\\n\\s*\\r?\\n([^\\r\\n]*)`, 'im').exec(String(body ?? ''));
  return m !== null && m[1].trim() === AI_MODE_CHAT_TASK;
}

/** Address of the dashboard on GitHub Pages (core/ui/status.mjs dashboardUrl; a test keeps both the same). */
export function pulpitUrl(owner, name) {
  const host = `${String(owner).toLowerCase()}.github.io`;
  return name.toLowerCase() === host ? `https://${host}/teamwain/` : `https://${host}/${name}/teamwain/`;
}
