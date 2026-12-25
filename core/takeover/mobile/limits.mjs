// core/takeover/mobile/limits.mjs: how much of a recipe gets into the result (T95f2, #955). PURE. A recipe is a stranger's text: a small file can describe thousands of builds.
// Everything is worked out from the whole recipe first and shortened last. What was left out is always counted (`more`), and what may reach people without a person is kept before the rest.

export const LIMITS = Object.freeze({ workflows: 40, deliveries: 12, names: 10, warnings: 80, secrets: 40, items: 20 });

/** The `max` entries with the lowest `rank`, in the order they came. */
export function best(list, max, rank = () => 0) {
  if (list.length <= max) return list;
  const kept = new Set(list.map((x, i) => [rank(x), i]).sort((a, b) => a[0] - b[0] || a[1] - b[1]).slice(0, max).map(([, i]) => i));
  return list.filter((_, i) => kept.has(i));
}

/** The same place once. */
export const once = (deliveries) => [...new Map(deliveries.map((d) => [JSON.stringify(d), d])).values()];

const PUBLIC = Object.freeze(['production', 'app-store', 'open']);
/** Where everybody gets the app comes first, then the known places, then the unknown ones. */
export const deliveryRank = (d) => (PUBLIC.includes(d.to) ? 0 : d.to === 'unknown' ? 2 : 1);
const workflowRank = (w) => Math.min(3, ...w.deliveries.map(deliveryRank));
const FIRST = Object.freeze(['deadline', 'noPerson', 'reviewAlone', 'testersAlone', 'everyChange']);
const warningRank = (w) => (FIRST.includes(w.code) ? FIRST.indexOf(w.code) : FIRST.length) * 2 + (w.certain ? 0 : 1);

const without = (count) => (count > 0 ? { more: count } : {});

function shortWorkflow(w) {
  const { tags, branches } = w.trigger;
  const lists = { deliveries: w.deliveries, tags, branches, groups: w.groups, variables: w.variables };
  const cut = Object.fromEntries(Object.entries(lists).map(([k, v]) => [k, best(v, k === 'deliveries' ? LIMITS.deliveries : LIMITS.names, k === 'deliveries' ? deliveryRank : undefined)]));
  const more = Object.fromEntries(Object.keys(lists).map((k) => [k, lists[k].length - cut[k].length]).filter(([, n]) => n > 0));
  return {
    ...w, trigger: { ...w.trigger, tags: cut.tags, branches: cut.branches }, deliveries: cut.deliveries, groups: cut.groups, variables: cut.variables,
    ...(Object.keys(more).length ? { more } : {}),
  };
}

/** @param {object} r the whole result of `takeoverMobile` @returns the same shape; `more` next to a shortened list = how many entries are not there (of a recipe: workflows, of a question: items, of the result: warnings and secrets) */
export function shortened(r) {
  const kept = new Set(best(r.recipes.flatMap((x) => x.workflows), LIMITS.workflows, workflowRank)); // one limit for all recipes together
  const warnings = best(r.warnings, LIMITS.warnings, warningRank);
  const secrets = best(r.secrets, LIMITS.secrets);
  const more = Object.fromEntries([['warnings', r.warnings.length - warnings.length], ['secrets', r.secrets.length - secrets.length]].filter(([, n]) => n > 0));
  return {
    ...r,
    recipes: r.recipes.map((x) => {
      const workflows = x.workflows.filter((w) => kept.has(w));
      return { ...x, workflows: workflows.map(shortWorkflow), ...without(x.workflows.length - workflows.length) };
    }),
    warnings, secrets,
    questions: r.questions.map((q) => ({ ...q, items: q.items.slice(0, LIMITS.items), ...without(q.items.length - LIMITS.items) })),
    ...(Object.keys(more).length ? { more } : {}),
  };
}
