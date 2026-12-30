// core/story/report.mjs — T131 (#1287): the story of an app as a short text for a person. Every line is a sentence of the catalog and a number, nothing that came from GitHub.
import { t } from '#core/i18n/index.mjs';

const HOUR = 60, DAY = 24 * HOUR;
/** An app that runs for fewer days says little about the care it needs, and the text says so. */
export const EARLY_DAYS = 30;
/** Minutes as a person says them, two units at most. */
export function duration(minutes, lang) {
  const say = (unit, n) => t(`story.unit.${unit}`, { n }, lang);
  const [big, small, size] = minutes >= DAY ? ['day', 'hour', DAY] : ['hour', 'minute', HOUR];
  if (minutes < HOUR) return say('minute', minutes);
  const rest = Math.floor((minutes % size) / (size / (size === DAY ? 24 : 60)));
  return [say(big, Math.floor(minutes / size)), ...(rest ? [say(small, rest)] : [])].join(' ');
}

/** T194 (#1400): a time a person said, hours and minutes only (a day of work has eight hours, a day of the calendar 24), with its period; less than nothing keeps its sign. */
function workTime(minutes, per, lang) {
  const size = Math.abs(minutes), hours = Math.floor(size / HOUR), rest = size % HOUR, say = (key, vars) => t(`story.${key}`, vars, lang);
  const time = `${minutes < 0 ? '-' : ''}${[...(hours ? [say('unit.hour', { n: hours })] : []), ...(rest || !hours ? [say('unit.minute', { n: rest })] : [])].join(' ')}`;
  return per ? say(`per.${per}`, { time }) : time;
}

/** @param {object} story result of `buildStory` @param {string} lang */
export function storyLines(story, lang) {
  const say = (key, vars) => t(`story.${key}`, vars, lang);
  const value = (x, show = String) => (x.value === null ? say('unknown', { why: say(`why.${x.reason}`) }) : show(x.value, x));
  const block = (name, show, shows = {}) => ['', say(`${name}.title`), ...Object.entries(story[name]).map(([key, x]) => `- ${say(`${name}.${key}`)}: ${value(x, shows[key] ?? show)}`)];
  const time = (n) => duration(n, lang), days = (n) => say('unit.day', { n }), running = story.care.days.value, said = (n, { per }) => workTime(n, per, lang);
  return [
    story.issues.idea ? say('title.idea', { n: story.issues.idea }) : story.issues.asked ? say('title.issue', { n: story.issues.asked }) : say('title'),
    ...block('minutes', time), ...block('counts'), ...block('person'),
    ...block('care', String, { days, waitingMinutes: time, lastChangeDays: days, timeBefore: said, timeNow: said, timeSaved: said }), ...([story.care.timeBefore, story.care.timeNow].some((x) => x.value !== null) ? [say('care.estimate')] : []), ...(running !== null && running < EARLY_DAYS ? [say('care.early')] : []),
    '', say('cost.title'), `- ${say('githubMinutes')}: ${value(story.githubMinutes, (n) => say('unit.minute', { n }))}`, `- ${say('aiUsage')}: ${value(story.aiUsage)}`,
    '', say('note'),
  ];
}
