// core/connections/plan.mjs — T102 (#1197): the plan of an app on one page: what it will do, who sees it, which data it holds, how a deleted thing comes back, what is checked before it opens, the steps, and what it will not do.
// The five areas a layman forgets are obligatory: the AI proposes them, the person confirms everything with one "yes". What a person sees on GitHub is what the machine reads.
// T164 (#1365): the fifth one, `flows`, says where the app reads from and what it sends where. A plan written before it has four and stays valid, with the same print.
import { LANGUAGES, t } from '#core/i18n/index.mjs';
import { clean } from './clean.mjs';
import { isLookLabel, lookContext, lookLines, parseLook, readLook } from './look.mjs';

export const PLAN_LIMITS = Object.freeze({ does: 8, not: 4, steps: 5, item: 120, area: 200, advice: 240 });
/** In this order, a new plan has always all of them. `flows` stays the last one. */
export const AREAS = Object.freeze(['who', 'data', 'undo', 'check', 'flows']);
/** How many areas a plan may have: without `flows` (written before T164), or with it. Nothing else is a plan. */
export const AREA_COUNTS = Object.freeze([AREAS.length - 1, AREAS.length]);
const [OLDER] = AREA_COUNTS;
/** Is this the label of a line, in any language? Another line of the same shape that somebody added to an older comment stays what it was: no part of the plan. */
const isLabel = (name, key) => LANGUAGES.some((lang) => t(`connections.plan.${key}`, {}, lang) === name);

const listOf = (value, max, at, least = 0) => {
  if (!Array.isArray(value ?? [])) throw new Error(`plan.${at}: a list expected`);
  const items = (value ?? []).map((x) => clean(x, PLAN_LIMITS.item));
  if (items.length > max) throw new Error(`plan.${at}: at most ${max}, keep the most important ones`);
  if (items.length < least || items.some((x) => !x)) throw new Error(`plan.${at}: ${least ? 'at least one item' : 'no empty item'}`);
  return items;
};

/** The plan the AI worked out, checked and made harmless. Throws a sentence for the AI. */
export function readPlan(plan) {
  if (!plan || typeof plan !== 'object') throw new Error('plan: { "does": [], "who": "", "data": "", "undo": "", "check": "", "flows": "", "steps": [], "not": [] } expected');
  const areas = AREAS.map((a) => clean(plan[a], PLAN_LIMITS.area)), missing = AREAS.filter((_, i) => !areas[i]);
  if (missing.length) throw new Error(`plan: ${missing.join(', ')} is missing. Propose it yourself in one everyday sentence; when it does not concern the app, say so and why`);
  if (plan.advice !== undefined && typeof plan.advice !== 'string') throw new Error('plan.advice: one sentence expected, or leave it out');
  const advice = clean(plan.advice, PLAN_LIMITS.advice);
  const look = plan.look === undefined ? null : readLook(plan.look); // optional: how the main screen will look (look.mjs)
  return { does: listOf(plan.does, PLAN_LIMITS.does, 'does', 1), areas, steps: listOf(plan.steps, PLAN_LIMITS.steps, 'steps', 1), not: listOf(plan.not, PLAN_LIMITS.not, 'not'), ...(advice ? { advice } : {}), ...(look ? { look } : {}) };
}

/** Hidden: how many lines a plan of this version may have, so the wizard offers a person no more steps than the project can give back (0.15.0; without it 5). */
export const roomLine = () => `<!-- teamwain-plan-room v1 ${PLAN_LIMITS.does} -->`;
const bullets = (list) => list.map((x) => `- ${x}`);
/** The plan as a person reads it: the areas are seen at once, the steps and the limits open on a tap; `advice` (T163: "this is better bought") is a quoted line of its own, never a question. */
export function planLines(plan, lang) {
  const T = (key) => t(`connections.plan.${key}`, {}, lang), folded = (title, list) => ['', `<details><summary>${title}</summary>`, '', ...bullets(list), '', '</details>'];
  return [...bullets(plan.does), '', ...plan.areas.map((text, i) => `**${T(AREAS[i])}:** ${text}  `), ...(plan.look ? ['', ...lookLines(plan.look, lang)] : []), ...folded(T('steps'), plan.steps), ...(plan.not.length ? folded(T('not'), plan.not) : []), ...(plan.advice ? ['', `> **${T('advice')}:** ${plan.advice}`] : [])];
}

const AREA = /^\*\*([^*]{1,60}):\*\* (.+?) *$/, ADVICE = /^> \*\*([^*]{1,60}):\*\* (.+?) *$/, ITEM = /^- (.+)$/;
/** The plan back from the lines of the comment. Everything is made harmless again, because anybody with the right to write may have written it. */
export function parsePlan(lines) {
  const plan = { does: [], areas: [], steps: [], not: [] }, flows = [];
  let into = 'does', folds = 0;
  for (const line of lines) {
    const [, name, area] = AREA.exec(line) ?? [], [, label, advice] = ADVICE.exec(line) ?? [], item = ITEM.exec(line)?.[1];
    if (line.startsWith('<details>')) { folds += 1; into = ['steps', 'not'][folds - 1] ?? null; } else if (line.startsWith('</details>')) into = null;
    else if (advice && !plan.advice && isLabel(label, 'advice')) plan.advice = clean(advice, PLAN_LIMITS.advice);
    else if (area && isLookLabel(name)) into = null; else if (area && folds === 0 && isLabel(name, 'flows')) { into = null; flows.push(clean(area, PLAN_LIMITS.area)); } else if (area && folds === 0 && plan.areas.length < OLDER) { into = null; plan.areas.push(clean(area, PLAN_LIMITS.area)); } else if (item && into && plan[into].length < PLAN_LIMITS[into]) plan[into].push(clean(item, PLAN_LIMITS.item));
  }
  if (plan.areas.length === OLDER) plan.areas.push(...flows); // it never stands in for one of the four, and said twice it is no plan
  const look = parseLook(lines);
  return look ? { ...plan, look } : plan;
}

/** Everything a person has to see before the "yes": a plan that says nothing about one of its areas is no plan, whoever wrote it and however it got here. */
export const isWhole = (plan) => Boolean(plan) && plan.does.length > 0 && plan.steps.length > 0 && AREA_COUNTS.includes(plan.areas.length) && plan.areas.every(Boolean);

/** What goes into every task made from the plan: a decision of the person, not a wish of the AI. The advice is neither, so it stays out. */
export function planContext(plan, lang) {
  const T = (key) => t(`connections.plan.${key}`, {}, lang);
  return [`**${T('task')}**`, '', ...bullets(plan.does), ...AREAS.slice(0, Math.max(OLDER, plan.areas.length)).map((a, i) => `- ${T(a)}: ${plan.areas[i] ?? '-'}`), ...plan.not.map((x) => `- ${T('task.not')} ${x}`), ...(plan.look ? lookContext(plan.look, lang) : [])];
}
