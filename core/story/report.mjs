// core/story/report.mjs — T131 (#1287): the story of an app as a short text for a person. Every line is a sentence of the catalog and a number, nothing that came from GitHub.
import { t } from '#core/i18n/index.mjs';

const HOUR = 60, DAY = 24 * HOUR;
/** Minutes as a person says them, two units at most. */
export function duration(minutes, lang) {
  const say = (unit, n) => t(`story.unit.${unit}`, { n }, lang);
  const [big, small, size] = minutes >= DAY ? ['day', 'hour', DAY] : ['hour', 'minute', HOUR];
  if (minutes < HOUR) return say('minute', minutes);
  const rest = Math.floor((minutes % size) / (size / (size === DAY ? 24 : 60)));
  return [say(big, Math.floor(minutes / size)), ...(rest ? [say(small, rest)] : [])].join(' ');
}

/** @param {object} story result of `buildStory` @param {string} lang */
export function storyLines(story, lang) {
  const say = (key, vars) => t(`story.${key}`, vars, lang);
  const value = (x, show = String) => (x.value === null ? say('unknown', { why: say(`why.${x.reason}`) }) : show(x.value));
  const block = (name, show) => ['', say(`${name}.title`), ...Object.entries(story[name]).map(([key, x]) => `- ${say(`${name}.${key}`)}: ${value(x, show)}`)];
  const time = (n) => duration(n, lang);
  return [
    story.issues.idea ? say('title.idea', { n: story.issues.idea }) : story.issues.asked ? say('title.issue', { n: story.issues.asked }) : say('title'),
    ...block('minutes', time), ...block('counts'), ...block('person'),
    '', say('cost.title'), `- ${say('githubMinutes')}: ${value(story.githubMinutes, (n) => say('unit.minute', { n }))}`, `- ${say('aiUsage')}: ${value(story.aiUsage)}`,
    '', say('note'),
  ];
}
