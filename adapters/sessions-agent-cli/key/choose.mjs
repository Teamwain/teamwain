// adapters/sessions-agent-cli/key/choose.mjs - T59W: which model does the small things, the everyday work and the hardest tasks. The same way for every provider (rule of parity).
// Names say nothing (a provider changes the way it names its models from one month to the next), so they are not read: the size of a model is its price and the newest one of a size wins. Both come from the public list models.dev (open source; the key never goes there). It only chooses among the models which the provider itself offered to this key.
import { TIERS } from './providers.mjs';

export const CATALOGUE = 'https://models.dev/api.json';
/** USD for a million tokens of an answer: more than the first number, at most the second. Dearer ones are never chosen for the person. */
export const PRICES = Object.freeze({ small: [0, 3], medium: [3, 15], large: [15, 50] });
/** What a session of a program really needs (docs/adaptery.md): a model with a shorter memory cuts the task without a word. */
export const MEMORY = 32_768;
const DAY = 86_400_000, TOO_OLD = 120 * DAY; // the biggest one of an older generation is worse than a newer middle one, and dearer
const NEAREST = { small: ['small', 'medium', 'large'], medium: ['medium', 'large', 'small'], large: ['large', 'medium', 'small'] };

/** What can be chosen: finished, not on its way out, writes text, uses tools, remembers enough. No nickname (`-latest`) and no special edition of another one (the same price and a word more in the name). */
function usable(names, list) {
  const fine = names.filter((n) => { const m = Object.hasOwn(list ?? {}, n) ? list[n] : null; return m && !m.status && m.tool_call === true && Array.isArray(m.modalities?.output) && m.modalities.output.includes('text') && m.limit?.context >= MEMORY && m.cost?.output > 0 && typeof m.release_date === 'string' && Date.parse(m.release_date) > 0 && !n.endsWith('-latest'); });
  return fine.filter((n) => !fine.some((o) => n.startsWith(`${o}-`) && /^[a-z]/i.test(n.slice(o.length + 1)) && list[o].cost.output === list[n].cost.output));
}
/** PURE. `refused` = models which did not answer. @returns {{ small, medium, large } | null} a size which is not offered is replaced by the nearest one */
export function pick(names, list, refused = []) {
  const left = usable(names, list).filter((n) => !refused.includes(n)), of = Object.fromEntries(TIERS.map((t) => [t, left.filter((n) => list[n].cost.output > PRICES[t][0] && list[n].cost.output <= PRICES[t][1])
    .sort((a, b) => list[b].release_date.localeCompare(list[a].release_date) || a.localeCompare(b))[0]]));
  if (of.large && of.medium && Date.parse(list[of.medium].release_date) - Date.parse(list[of.large].release_date) > TOO_OLD) of.large = of.medium;
  const got = TIERS.map((t) => [t, NEAREST[t].map((x) => of[x]).find(Boolean)]);
  return got[0][1] ? Object.fromEntries(got) : null;
}
/** Every chosen model has to answer once: a list also names models which this account may not use (Google offers the biggest ones only to those who pay). A refused one is left out and the next best takes its place. */
export async function pickWorking(names, list, answers) {
  const refused = [], asked = new Map();
  for (;;) {
    const picked = pick(names, list, refused);
    if (!picked || refused.length > 5) return { picked: null, refused };
    let bad = null;
    for (const n of new Set(Object.values(picked))) { if (!asked.has(n)) asked.set(n, await answers(n)); if (!asked.get(n)) { bad = n; break; } }
    if (!bad) return { picked, refused };
    refused.push(bad);
  }
}
