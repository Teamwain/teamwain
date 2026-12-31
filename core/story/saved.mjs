// core/story/saved.mjs — T194 (#1400): "how long does it take you today?", and once more after a month. PURE: the two questions, and a person's answer as a number.
// The first question stands under the comment that says the building has started, never under the plan: whatever is written under a plan before that would be read as "it is different" and hold the build.
// An answer is read by a fixed rule or not at all. Its text is never handed on, only minutes and a period.
import { localHour } from '#core/dispatch/ack.mjs';
import { hourInWindow, windowOfConfig } from '#core/dispatch/ai-mode.mjs';
import { t } from '#core/i18n/index.mjs';
import { authorOf, isTeam, textOf } from './who.mjs';

/** A line of its own in the comment with the question. */
export const TIME_MARKS = Object.freeze({ before: '<!-- teamwain-time v1 before -->', after: '<!-- teamwain-time v1 after -->' });
/** The app is asked about again this long after its first publication. */
export const MONTH_MS = 30 * 24 * 60 * 60_000;
/** The hour of the day (in the time zone of the project) in which the hourly task looks whether the month is over: once a day is enough. */
export const LOOK_HOUR = 9;
/** Is it that hour now? The task does not run outside `ai.window`, so where the window leaves LOOK_HOUR out, its first hour counts. */
export function isLookHour(config, now) {
  const window = windowOfConfig(config);
  return localHour(new Date(now), config?.project?.timezone) === (hourInWindow(LOOK_HOUR, window) ? LOOK_HOUR : window.from);
}

const HOUR = 60, WORK_DAY = 8 * HOUR;
/** Days in a period: an answer longer than its own period is a mistake, not a number. */
const DAYS = Object.freeze({ day: 1, week: 7, month: 31 });

const COUNTS = Object.freeze({
  0.5: 'pul|half an?|half|(?:einen? |eine )?halben?|(?:eine )?halbe', 1: 'jeden|jedna|jednu|one|an?|eine?n?', 2: 'dva|dve|two|zwei', 3: 'tri|three|drei', 4: 'ctyri|four|vier', 5: 'pet|five|funf',
  6: 'sest|six|sechs', 7: 'sedm|seven|sieben', 8: 'osm|eight|acht', 9: 'devet|nine|neun', 10: 'deset|ten|zehn',
});
const UNITS = Object.freeze({ [1]: 'min|mins?|minut[auy]?|minutes?|minuten', [HOUR]: 'h|hod|hodin[auy]?|hours?|hrs?|stunden?|std', [WORK_DAY]: 'den|dne|dny|dni|dnu|days?|tage?n?' });
const PERIODS = Object.freeze({
  day: 'denne|za den|kazdy den|an?  ?day|per day|daily|every day|am tag|pro tag|taglich|jeden tag|/(?:den|day|tag)',
  week: 'tydne|za tyden|kazdy tyden|a week|per week|weekly|every week|in der woche|die woche|pro woche|wochentlich|jede woche|/(?:tyden|week|wk|woche)',
  month: 'mesicne|za mesic|kazdy mesic|a month|per month|monthly|every month|im monat|pro monat|monatlich|jeden monat|/(?:mesic|month|monat)',
});
const any = (table) => Object.values(table).join('|'), whichOf = (table, word) => Object.keys(table).find((k) => new RegExp(`^(?:${table[k]})$`).test(word));
const HALF = '(?:a pul|and a half|und (?:eine )?halbe?)';
const ANSWER = new RegExp(`^(?:(?:dnes|ted|nyni|today|now|heute|jetzt):? )?(?:(${any(PERIODS)}) )?(?:(?:asi|zhruba|priblizne|cca|about|around|roughly|etwa|ungefahr|ca)\\.? )?(?:(\\d{1,3}(?:[.,]\\d{1,2})?) ?|(${any(COUNTS)}) )?(${HALF} )?(${any(UNITS)})( ${HALF})?(?: (?:(?:a|and|und) )?(\\d{1,2}) ?(?:${UNITS[1]}))?(?: (${any(PERIODS)}))?$`);
/** A person says that this replaces what they said before. */
const CHANGE = /^(?:oprava|correction|korrektur):? /;
const DONT_KNOW = /^(?:nevim|i don'?t know|don'?t know|weiss (?:ich )?nicht|ich weiss (?:es )?nicht)$/;

/** The one line a person wrote, without quoted lines, accents and marks at its end; more lines = '' (that is no answer to this question). */
function lineOf(text) {
  const lines = String(text ?? '').split(/\r\n?|\n/).filter((l) => l.trim() && !/^ {0,3}>/.test(l));
  return lines.length === 1 ? lines[0].toLowerCase().replaceAll('ß', 'ss').replaceAll('’', "'").normalize('NFD').replace(/\p{M}/gu, '').replace(/["„“”*]/g, '').replace(/\b(h|hod|hrs?|mins?|std)\./g, '$1 ').replaceAll('/', ' /').replace(/\/\s+/g, '/').replace(/\s+/g, ' ').trim().replace(/ ?[.!]+$/, '') : '';
}

/** "3 hours a week", "20 minut denně", "půl dne" -> `{ minutes, per }`, `per` = day | week | month | null (it did not say). A day of work has eight hours. Anything else = null, never a guess. */
export function readTime(text) {
  const [, first, digits, word, halfOne, unit, halfTwo, rest, last] = ANSWER.exec(lineOf(text).replace(CHANGE, '')) ?? [];
  if (!unit || (first && last)) return null;
  const count = digits ? Number(digits.replace(',', '.')) : word ? Number(whichOf(COUNTS, word)) : /^(?:hodinu|hodina|minutu|minuta|den)$/.test(unit) ? 1 : NaN, period = first ?? last;
  const size = Number(whichOf(UNITS, unit)), half = halfOne || halfTwo, per = period ? whichOf(PERIODS, period) : null;
  if ((half || rest) && (!Number.isInteger(count) || size < HOUR || (halfOne && halfTwo) || (rest && (half || size !== HOUR || Number(rest) >= HOUR)))) return null; // "an hour and a half", "1 h 30 min", nothing stranger
  const amount = half ? count + 0.5 : count, minutes = Math.round(amount * size) + Number(rest ?? 0);
  return Number.isFinite(minutes) && !(per && (minutes > DAYS[per] * 24 * HOUR || (size === WORK_DAY && amount > DAYS[per]))) ? { minutes, per } : null;
}
/** Is this comment nothing but an answer to a question about the time? */
export const isTimeReply = (c) => readTime(textOf(c)) !== null || DONT_KNOW.test(lineOf(textOf(c)).replace(CHANGE, ''));

/** Does this comment of the project ask about the time? `which` = before | after, left out = any of them. */
export const asksTime = (c, ctx, which) => isTeam(c, ctx) && (which ? [TIME_MARKS[which]] : Object.values(TIME_MARKS)).some((m) => textOf(c).split('\n').some((l) => l.trim() === m));

/** What a person said between a question and the next one: the first answer holds until they plainly change it, by a number with a period or by "correction: ...". A bare "1 day" later on may be about anything. */
function answerOf(comments, ctx, which) {
  const at = comments.findIndex((c) => asksTime(c, ctx, which));
  if (at < 0) return null;
  const rest = comments.slice(at + 1), next = rest.findIndex((c) => asksTime(c, ctx));
  return (next < 0 ? rest : rest.slice(0, next)).filter((c) => authorOf(c, ctx) === 'person' && isTimeReply(c)).reduce((said, c) => {
    const time = readTime(textOf(c)), changes = CHANGE.test(lineOf(textOf(c)));
    return changes || !said || time?.per ? time : said;
  }, null);
}

/** Both answers of the oldest idea that was asked. @param {{ comments: object[] }[]} ideas the oldest first @returns {{ before: object|null, now: object|null }} */
export function timesOf(ideas, ctx) {
  const comments = ideas.find((x) => x.comments.some((c) => asksTime(c, ctx, 'before')))?.comments ?? [];
  return { before: answerOf(comments, ctx, 'before'), now: answerOf(comments, ctx, 'after') };
}

/** The question as it is written on GitHub. */
export const timeQuestion = (which, lang) => `${TIME_MARKS[which]}\n${t(`connections.time.${which}`, {}, lang)}`;
/** Is it time to ask again? `launch` = result of `loadLaunch`. Asked once, whatever came back. */
export const isMonthOver = (launch, ctx, now) => Boolean(launch?.live) && now - Date.parse(launch.live) >= MONTH_MS && !launch.comments.some((c) => asksTime(c, ctx, 'after'));
