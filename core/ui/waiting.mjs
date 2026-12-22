// core/ui/waiting.mjs — the "Waiting for your answers" card of `status.json` (T19a, #391): the open issues with the label `teamwain:ceka-na-info`.
// PUBLIC document: only the number and the link of an issue, never its title or text. Older documents have no `waiting`: no card.
import { WAITING_LABEL } from '#core/human/constants.mjs';
import { httpsUrl } from './status.mjs';
import { watchWiring } from '#core/checks/wiring-watch.mjs';

/** More than this many issues are cut (the card is a pointer, not a list of everything). */
export const MAX_WAITING = 10;
const only = (obj, keys) => (obj && typeof obj === 'object' && !Array.isArray(obj) ? Object.keys(obj).filter((k) => !keys.includes(k)).map((k) => `unknown field ${k}`) : ['not an object']);

/** T36 (#491): the facts of the wiring watch as links to issues (alarms first, then marks older than 14 days, then umbrellas to close). A failed read adds nothing. */
async function wiringItems({ api, repo, root, now }) {
  try {
    const w = await watchWiring({ root, api, repo, now });
    return [...w.alarms, ...w.stale, ...w.umbrellas].filter((n, i, a) => a.indexOf(n) === i).map((n) => ({ number: n, url: httpsUrl(`https://github.com/${repo}/issues/${n}`) })).filter((i) => i.url);
  } catch { return []; }
}

/** `{ items: [{ number, url }] }` of the open issues that wait for answers (and the issues the wiring watch points at), or `null` when there are none (no card). Never throws: no right to read issues = no card. */
export async function buildWaiting({ api, repo, root = null, now = new Date() }) {
  let items = [];
  try {
    const list = await api('GET', `/repos/${repo}/issues?state=open&labels=${encodeURIComponent(WAITING_LABEL)}&per_page=${MAX_WAITING}`);
    items = (Array.isArray(list) ? list : []).filter((i) => !i.pull_request && Number.isInteger(i.number) && httpsUrl(i.html_url)).map((i) => ({ number: i.number, url: httpsUrl(i.html_url) }));
  } catch { /* the wiring part below may still have something */ }
  if (root) for (const w of await wiringItems({ api, repo, root, now })) if (!items.some((i) => i.number === w.number)) items.push(w);
  items = items.slice(0, MAX_WAITING);
  return items.length > 0 ? { items } : null;
}

/** Problems of `s.waiting` (optional; `null` = no card). @returns {string[]} */
export function waitingProblems(s) {
  if (!('waiting' in s) || s.waiting === null) return [];
  const out = only(s.waiting, ['items']);
  if (out[0] === 'not an object') return out;
  if (!Array.isArray(s.waiting.items) || s.waiting.items.length === 0 || s.waiting.items.length > MAX_WAITING) return [...out, `waiting.items: a list of 1 to ${MAX_WAITING}`];
  s.waiting.items.forEach((i, n) => {
    out.push(...only(i, ['number', 'url']).map((p) => `waiting.items[${n}]: ${p}`));
    if (!Number.isInteger(i?.number) || i.number < 1) out.push(`waiting.items[${n}].number: positive integer`);
    if (httpsUrl(i?.url) === null) out.push(`waiting.items[${n}].url: https URL`);
  });
  return out;
}
