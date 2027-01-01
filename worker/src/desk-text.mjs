// worker/src/desk-text.mjs — T86b4 (#977): what the project overview reads from GitHub in words of its own, and the three texts it writes. PURE. The Worker is deployed alone, so it keeps its own copy of the
// marks of the project (core/protocol/tokens.mjs, core/approval/overview-approval.mjs, core/human/constants.mjs); scripts/wizard/__tests__/worker-desk-text.test.mjs keeps both the same.
export const LANGS = Object.freeze(['cs', 'en', 'de']);
export const LIMITS = Object.freeze({ note: 4000, idea: 4000, forYou: 1200, title: 200 });
export const IDEA_LABEL = 'teamwain:idea';
export const APPROVE_FILE = 'approve.yml';
const FIX = Object.freeze({ cs: '## RECENZE — oprav', en: '## REVIEW — changes requested' });
/** The label of a ready task in a Czech project and in any other: by it we know which heading the project itself waits for. */
export const LANGUAGE_LABELS = Object.freeze({ cs: 'prompt:pripraveno', en: 'prompt:ready' });
const OK = Object.freeze(['## RECENZE — OK', '## REVIEW — OK', '## RECENZE — schváleno', '## REVIEW — approved']);
export const REVIEW_MARKS = Object.freeze({ fix: Object.values(FIX), ok: OK });
/** Label of a task -> its state. */
export const STATES = Object.freeze({
  'prompt:navrh': 'draft', 'prompt:pripraveno': 'ready', 'prompt:bezi': 'running', 'prompt:review': 'review', 'prompt:blokovano': 'blocked',
  'prompt:draft': 'draft', 'prompt:ready': 'ready', 'prompt:running': 'running', 'prompt:blocked': 'blocked',
});
const WORDS = Object.freeze({
  cs: { approved: '✅ Schváleno v přehledu Teamwainu', fix: 'Člověk v přehledu píše:', idea: 'Moje přání', said: 'Co píše člověk' },
  en: { approved: '✅ Approved in the Teamwain overview', fix: 'The person writes in the overview:', idea: 'My wish', said: 'What the person says' },
  de: { approved: '✅ In der Teamwain-Übersicht freigegeben', fix: 'Der Mensch schreibt in der Übersicht:', idea: 'Mein Wunsch', said: 'Was der Mensch schreibt' },
});

/** A verdict "fix" of the review; a return the person wrote in the overview (`returnBody`) is not one. */
export const isFixReview = (body) => REVIEW_MARKS.fix.some((m) => lines(body).startsWith(m)) && !Object.values(WORDS).some((w) => lines(body).includes(`1. ❌ ${w.fix}\n`));

/** A review or a return is not a report, whatever the person wrote into it. */
export const isReview = (body) => /^## (?:RECENZE|REVIEW)\b/.test(lines(body));

const lines = (text) => String(text ?? '').replace(/\r\n?/g, '\n');
/** A block nothing inside can close: mentions, headings and hidden comments of the text stay plain text. */
function fence(text) {
  const bar = '`'.repeat(Math.max(2, ...(text.match(/`+/g) ?? []).map((run) => run.length)) + 1);
  return `${bar}text\n${text}\n${bar}`;
}

export const approveBody = ({ number, sha, lang }) => `<!-- teamwain-overview-approve v1 pr=${number} sha=${sha} -->\n${WORDS[lang].approved}`;
/** Which heading of a return the project reads (it compares with ONE text of its own language, whatever language the overview is in): `cs` | `en` | null = it cannot be told. */
export function headingOf(labels) {
  const has = Object.keys(LANGUAGE_LABELS).filter((k) => labels.has(LANGUAGE_LABELS[k]));
  return has.length === 1 && !labels.truncated ? has[0] : null;
}
const plain = (text) => lines(text).trim().replaceAll('<!--', '<!- -');
/** The shape the role Opravář takes as its work: the heading, a numbered ❌ and the version. The version is OUR mark, so the text may not carry one: `<!--` in it is broken up. */
export const returnBody = ({ sha, note, lang, heading }) => `${FIX[heading]}\n\n1. ❌ ${WORDS[lang].fix}\n\n${fence(plain(note))}\n\n<!-- recenzent:${sha} -->`;
/** The same shape as a wish sent from the wizard (wizard/js/predat.js). */
export const ideaIssue = ({ text, lang }) => ({ title: WORDS[lang].idea, body: `**${WORDS[lang].said}**\n\n${fence(plain(text))}\n`, labels: [IDEA_LABEL] });

const FOR_YOU = /^(?:#{2,4}\s+|\*\*)(?:Pro tebe|For you|Für dich)(?::?\*\*:?|:)?\s*/i;
/** The part "For you" of a report: one paragraph behind its heading, or behind the bold words on the same line. '' = there is none. */
export function forYouOf(text) {
  const all = lines(text).split('\n');
  const at = all.findIndex((l) => FOR_YOU.test(l));
  if (at < 0) return '';
  const rest = [all[at].replace(FOR_YOU, ''), ...all.slice(at + 1)];
  const from = rest.findIndex((l) => l.trim());
  if (from < 0) return '';
  const length = rest.slice(from).findIndex((l) => !l.trim() || /^(?:#{1,6}\s|---\s*$|<!--)/.test(l));
  return rest.slice(from, length < 0 ? undefined : from + length).join('\n').trim().slice(0, LIMITS.forYou);
}

const FAILED = new Set(['failure', 'timed_out', 'cancelled', 'action_required', 'startup_failure', 'stale']);
/** ok | fail | pending | unknown; `total` = how many checks GitHub has (more than we got = unknown, a failed one may be among the rest). */
export function testsOf(runs, total) {
  if (!Array.isArray(runs) || !runs.length || total !== runs.length) return 'unknown';
  if (runs.some((r) => FAILED.has(r?.conclusion))) return 'fail';
  if (runs.some((r) => r?.status !== 'completed')) return 'pending';
  if (!runs.every((r) => ['success', 'neutral', 'skipped'].includes(r.conclusion))) return 'fail';
  return runs.some((r) => r.conclusion === 'success') ? 'ok' : 'unknown';
}
/** The verdict for exactly this version by the owner: ok | fail | unknown. Only for the eyes: the project checks the review itself before it merges. */
export function reviewOf(comments, { sha, owner, full }) {
  if (full) return 'unknown'; // a newer one may be unread
  const last = comments.filter((c) => c?.user?.login?.toLowerCase() === owner.toLowerCase() && [`<!-- recenzent:${sha} -->`, `<!-- chat-ok:${sha} -->`].some((m) => lines(c.body).includes(m))).at(-1);
  const starts = (marks) => marks.some((m) => lines(last?.body).startsWith(m));
  return !last ? 'unknown' : starts(REVIEW_MARKS.fix) ? 'fail' : starts(REVIEW_MARKS.ok) ? 'ok' : 'unknown';
}
export const stateOf = (labels) => (labels ?? []).map((l) => STATES[l?.name]).find(Boolean) ?? null;
/** The task a change belongs to (`Refs #N`), or null. */
export const taskOf = (body) => { const m = /\b(?:refs|closes|fixes)\s+#([1-9]\d{0,8})\b/i.exec(lines(body)); return m && Number(m[1]); };
export const titleOf = (text) => lines(text).split('\n')[0].slice(0, LIMITS.title);
/** An idea in the words of the person: every wish sent from the overview or the wizard has the same title, so its first line is taken instead. */
export function ideaTitleOf({ title, body }) {
  const said = Object.values(WORDS).some((w) => w.idea === title) ? /^`{3,}text\n\s*(\S[^\n]*)/m.exec(lines(body)) : null;
  return titleOf(said ? said[1] : title);
}
