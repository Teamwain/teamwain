// core/ui/waiting.mjs — the "Waiting for your answers" card of `status.json` (T19a, #391): the open issues with the label `teamwain:ceka-na-info`.
// PUBLIC document: only the number and the link of an issue, never its title or text. Older documents have no `waiting`: no card.
// The one exception is `connections` (T100g, #1121): how the files of an idea belong together. It is written only on the computer of the person (`source: local`) or when everybody can read the project on GitHub anyway.
import { t } from '#core/i18n/index.mjs';
import { LIMITS } from '#core/connections/format.mjs';
import { AREA_COUNTS, isWhole, PLAN_LIMITS } from '#core/connections/plan.mjs';
import { connectionState, questionOf } from '#core/connections/state.mjs';
import { WAITING_LABEL } from '#core/human/constants.mjs';
import { TOKEN_LIKE, httpsUrl } from './status.mjs';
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

/** Issue -> what the overview draws of the question about its files, or null (none, answered already, or it must not be written here). */
async function connectionsOf({ api, repo, actors, lang }, issue) {
  try {
    const comments = [];
    for (let page = 1, more = true; more; page += 1) {
      const items = await api('GET', `/repos/${repo}/issues/${issue.number}/comments?per_page=100&page=${page}`);
      if (!Array.isArray(items) || page > 30) return null; // what we did not read may hide the answer
      comments.push(...items); more = items.length >= 100;
    }
    if (!questionOf(comments, actors)) return null;
    const { state, files, links, questions, print, plan } = connectionState(issue, comments, actors);
    if (plan && !isWhole(plan)) return null; // the queue would not take a "yes" to a plan with something left out: no button for it
    const shown = { files, print, yes: t(plan ? 'connections.plan.yes' : 'connections.yes', {}, lang), links, questions: questions.map(({ text, example }) => ({ text, example })), ...(plan ? { plan } : {}) }; // T102 (#1197): the plan of the app on the same card
    return state === 'waiting' && connectionsProblems(shown).length === 0 && !TOKEN_LIKE.test(JSON.stringify(shown)) ? shown : null;
  } catch { return null; }
}
/** May a text of an issue be written into the document? A page of a private project may be open to the whole internet. */
async function mayTell({ api, repo, source }) {
  if (source === 'local') return true;
  try { return (await api('GET', `/repos/${repo}`))?.private === false; } catch { return false; }
}

/** `{ items: [{ number, url[, connections] }] }` of the open issues that wait for answers (and the issues the wiring watch points at), or `null` when there are none (no card). Never throws: no right to read issues = no card, and `note` (`unreadNotes`, status.mjs) hears about it. */
export async function buildWaiting({ note = () => {}, api, repo, root = null, now = new Date(), source = 'workflow', actors = [], lang }) {
  let items = [];
  try {
    const list = await api('GET', `/repos/${repo}/issues?state=open&labels=${encodeURIComponent(WAITING_LABEL)}&per_page=${MAX_WAITING}`);
    if (!Array.isArray(list)) note('tasks', 'failed'); else if (list.length >= MAX_WAITING) note('tasks', 'cut');
    const issues = (Array.isArray(list) ? list : []).filter((i) => !i.pull_request && Number.isInteger(i.number) && httpsUrl(i.html_url));
    const tell = issues.length > 0 && actors.length > 0 && await mayTell({ api, repo, source });
    items = await Promise.all(issues.map(async (i) => {
      const connections = tell ? await connectionsOf({ api, repo, actors, lang }, i) : null;
      return { number: i.number, url: httpsUrl(i.html_url), ...(connections ? { connections } : {}) };
    }));
  } catch { note('tasks', 'failed'); /* the wiring part below may still have something */ }
  if (root) for (const w of await wiringItems({ api, repo, root, now })) if (!items.some((i) => i.number === w.number)) items.push(w);
  items = items.slice(0, MAX_WAITING);
  return items.length > 0 ? { items } : null;
}

/** Problems of the part `connections` of one item. @returns {string[]} */
function connectionsProblems(c) {
  const out = only(c, ['files', 'print', 'yes', 'links', 'questions', 'plan']);
  if (out[0] === 'not an object') return out;
  const text = (v, max, at, empty = false) => { if (typeof v !== 'string' || v.length > max || (!v && !empty)) out.push(`${at}: text of at most ${max}`); };
  const list = (v, max, at, each) => { if (!Array.isArray(v) || v.length > max) out.push(`${at}: a list of at most ${max}`); else v.forEach((x, n) => each(x, `${at}[${n}]`)); };
  if (!Number.isInteger(c.files) || c.files < 0 || c.files > 9999) out.push('files: integer');
  if ('print' in c && !/^[0-9a-f]{8}$/.test(c.print)) out.push('print: 8 hex');
  text(c.yes, LIMITS.name, 'yes');
  list(c.links, LIMITS.links, 'links', (l, at) => { out.push(...only(l, ['from', 'to', 'why']).map((p) => `${at}: ${p}`)); text(l?.from, LIMITS.name, `${at}.from`); text(l?.to, LIMITS.name, `${at}.to`); text(l?.why, LIMITS.why, `${at}.why`); });
  list(c.questions, LIMITS.questions, 'questions', (q, at) => { out.push(...only(q, ['text', 'example']).map((p) => `${at}: ${p}`)); text(q?.text, LIMITS.question, `${at}.text`); text(q?.example, LIMITS.example, `${at}.example`, true); });
  if ('plan' in c) {
    out.push(...only(c.plan, ['does', 'areas', 'steps', 'not', 'advice']).map((p) => `plan: ${p}`));
    for (const k of ['does', 'steps', 'not']) list(c.plan?.[k], PLAN_LIMITS[k], `plan.${k}`, (x, at) => text(x, PLAN_LIMITS.item, at));
    list(c.plan?.areas, Math.max(...AREA_COUNTS), 'plan.areas', (x, at) => text(x, PLAN_LIMITS.area, at));
    if (c.plan && 'advice' in c.plan) text(c.plan.advice, PLAN_LIMITS.advice, 'plan.advice');
    if (!AREA_COUNTS.includes(c.plan?.areas?.length) || !c.plan?.does?.length) out.push('plan: what it does and all its areas');
  }
  return out;
}

/** Problems of `s.waiting` (optional; `null` = no card). @returns {string[]} */
export function waitingProblems(s) {
  if (!('waiting' in s) || s.waiting === null) return [];
  const out = only(s.waiting, ['items']);
  if (out[0] === 'not an object') return out;
  if (!Array.isArray(s.waiting.items) || s.waiting.items.length === 0 || s.waiting.items.length > MAX_WAITING) return [...out, `waiting.items: a list of 1 to ${MAX_WAITING}`];
  s.waiting.items.forEach((i, n) => {
    out.push(...only(i, ['number', 'url', 'connections']).map((p) => `waiting.items[${n}]: ${p}`));
    if (i && 'connections' in i) out.push(...connectionsProblems(i.connections).map((p) => `waiting.items[${n}].connections.${p}`));
    if (!Number.isInteger(i?.number) || i.number < 1) out.push(`waiting.items[${n}].number: positive integer`);
    if (httpsUrl(i?.url) === null) out.push(`waiting.items[${n}].url: https URL`);
  });
  return out;
}
