// core/connections/plan.mjs — T102 (#1197): the plan of an app on one page: what it will do, who sees it, which data it holds, how a deleted thing comes back, what is checked before it opens, the steps, and what it will not do.
// The four areas a layman forgets are obligatory: the AI proposes them, the person confirms everything with one "yes". What a person sees on GitHub is what the machine reads.
import { t } from '#core/i18n/index.mjs';
import { clean } from './clean.mjs';

export const PLAN_LIMITS = Object.freeze({ does: 5, not: 4, steps: 5, item: 120, area: 200 });
/** In this order, always all of them. */
export const AREAS = Object.freeze(['who', 'data', 'undo', 'check']);

const listOf = (value, max, at, least = 0) => {
  if (!Array.isArray(value ?? [])) throw new Error(`plan.${at}: a list expected`);
  const items = (value ?? []).map((x) => clean(x, PLAN_LIMITS.item));
  if (items.length > max) throw new Error(`plan.${at}: at most ${max}, keep the most important ones`);
  if (items.length < least || items.some((x) => !x)) throw new Error(`plan.${at}: ${least ? 'at least one item' : 'no empty item'}`);
  return items;
};

/** The plan the AI worked out, checked and made harmless. Throws a sentence for the AI. */
export function readPlan(plan) {
  if (!plan || typeof plan !== 'object') throw new Error('plan: { "does": [], "who": "", "data": "", "undo": "", "check": "", "steps": [], "not": [] } expected');
  const areas = AREAS.map((a) => clean(plan[a], PLAN_LIMITS.area)), missing = AREAS.filter((_, i) => !areas[i]);
  if (missing.length) throw new Error(`plan: ${missing.join(', ')} is missing. Propose it yourself in one everyday sentence; when it does not concern the app, say so and why`);
  return { does: listOf(plan.does, PLAN_LIMITS.does, 'does', 1), areas, steps: listOf(plan.steps, PLAN_LIMITS.steps, 'steps', 1), not: listOf(plan.not, PLAN_LIMITS.not, 'not') };
}

const bullets = (list) => list.map((x) => `- ${x}`);
/** The plan as a person reads it: the four areas are seen at once, the steps and the limits open on a tap. */
export function planLines(plan, lang) {
  const T = (key) => t(`connections.plan.${key}`, {}, lang), folded = (title, list) => ['', `<details><summary>${title}</summary>`, '', ...bullets(list), '', '</details>'];
  return [...bullets(plan.does), '', ...AREAS.map((a, i) => `**${T(a)}:** ${plan.areas[i]}  `), ...folded(T('steps'), plan.steps), ...(plan.not.length ? folded(T('not'), plan.not) : [])];
}

const AREA = /^\*\*[^*]{1,60}:\*\* (.+?) *$/, ITEM = /^- (.+)$/;
/** The plan back from the lines of the comment. Everything is made harmless again, because anybody with the right to write may have written it. */
export function parsePlan(lines) {
  const plan = { does: [], areas: [], steps: [], not: [] };
  let into = 'does', folds = 0;
  for (const line of lines) {
    const area = AREA.exec(line)?.[1], item = ITEM.exec(line)?.[1];
    if (line.startsWith('<details>')) { folds += 1; into = ['steps', 'not'][folds - 1] ?? null; } else if (line.startsWith('</details>')) into = null;
    else if (area && folds === 0 && plan.areas.length < AREAS.length) { into = null; plan.areas.push(clean(area, PLAN_LIMITS.area)); } else if (item && into && plan[into].length < PLAN_LIMITS[into]) plan[into].push(clean(item, PLAN_LIMITS.item));
  }
  return plan;
}

/** Everything a person has to see before the "yes": a plan that says nothing about one of the four areas is no plan, whoever wrote it and however it got here. */
export const isWhole = (plan) => Boolean(plan) && plan.does.length > 0 && plan.steps.length > 0 && plan.areas.length === AREAS.length && plan.areas.every(Boolean);

/** What goes into every task made from the plan: a decision of the person, not a wish of the AI. */
export function planContext(plan, lang) {
  const T = (key) => t(`connections.plan.${key}`, {}, lang);
  return [`**${T('task')}**`, '', ...bullets(plan.does), ...AREAS.map((a, i) => `- ${T(a)}: ${plan.areas[i] ?? '-'}`), ...plan.not.map((x) => `- ${T('task.not')} ${x}`)];
}
