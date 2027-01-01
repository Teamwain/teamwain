// worker/src/mine.mjs — T261 (#1589): the projects of a person who comes back, so nobody has to remember a name.
//   GET /api/mine -> {projects: ['stock', 'acme/orders'], apps: [{at, changed}], installationId, more}   (waiting first, then by the last change; the person's own without the owner; `installationId` = our app on their own account or null; `more` = there are projects that were not read, also when a company refused)
// `apps` = the same order as `projects`, for the gallery of the wizard: `at` = ask | plan | review | building, '' = nothing open that we know of, null = GitHub did not say; `changed` = ms of the last change. It never says "finished": nobody asked that.
// Asked ONLY with the token of the person: GitHub then gives the projects our app was let into AND the person can see. The app itself (its JWT, an installation token) sees more, so it is never asked here.
// Only what the wizard can open is listed: the person administers it (projects.mjs `administered`). The list is in the answer only: nothing of it is stored or logged.
import { IDEA_LABEL } from './desk-text.mjs';
import { appInstallations, installationProjects, openSteps } from './github.mjs';
import { json } from './http.mjs';
import { repoOfPath } from './input.mjs';
import { companyFits } from './org.mjs';

export const PAGE = 100, PAGES = 3, ACCOUNTS = 10;
/** What a step of a project says by its label, the first one that is found counts: a question, a plan without a "yes", a finished step, a step being built (wizard/js/steps.js; a test compares them). */
export const STAGES = Object.freeze({ ask: ['teamwain:ceka-na-info'], plan: ['prompt:navrh', 'prompt:draft'], review: ['prompt:review'], building: ['prompt:bezi', 'prompt:running'] });
/** A step taken longer ago than this without a change may have died: it is not called "being built" (RUN_MS of wizard/js/steps.js; a test compares them). */
export const BUILDING_MS = 4 * 3600 * 1000;
const WAITS = Object.freeze(['ask', 'plan', 'review']);

/** CH57: every project gets a sample task when it is set up (`prompt:navrh`), and it is no plan of the person: only what was made from an idea counts as a step, as on the page of the project (steps.js sourceOf). CH60: a question counts in such a step or in the idea itself, not in a report of the weekly checks, which carries the same label.
 * @param {{labels: string[], since: number, made?: boolean}[]} steps the open steps of one project */
export function stageOf(steps, now) {
  const has = (k) => (steps ?? []).some((s) => (s.made !== false || (k === 'ask' && s.labels.includes(IDEA_LABEL))) && s.labels.some((l) => STAGES[k].includes(l)) && (k !== 'building' || now - s.since < BUILDING_MS));
  return Object.keys(STAGES).find(has) ?? '';
}

const same = (a, b) => String(a ?? '').toLowerCase() === String(b ?? '').toLowerCase();
const changed = (r) => Math.max(Date.parse(r.pushed_at) || 0, Date.parse(r.updated_at) || 0);

export async function listMine(ctx) {
  const { env, fetch, session } = ctx;
  const own = (account) => (Number.isInteger(session.uid) && Number.isInteger(account?.id) ? account.id === session.uid : same(account?.login, session.login));
  const fits = (account) => own(account) || companyFits(env, account);
  const all = await appInstallations(fetch, session.token), usable = all.filter((i) => Number.isInteger(i?.id) && !i.suspended_at && fits(i.account)).sort((a, b) => own(b.account) - own(a.account));
  const found = new Map();
  let more = usable.length > ACCOUNTS || all.length >= PAGE;
  let answered = 0, failure = null;
  for (const { id, account } of usable.slice(0, ACCOUNTS)) {
    try {
      for (let page = 1, read = PAGE; read === PAGE; page++) {
        if (page > PAGES) { more = true; break; }
        const got = await installationProjects(fetch, session.token, id, page);
        read = got.length; answered += 1;
        for (const r of got) if (opens(r, ctx) && fits(r.owner)) found.set(String(r.full_name).toLowerCase(), r);
      }
    } catch (e) { // one company that does not let us in (its single sign-on, say) does not take the other projects away; the person's own account, or a sign-in that is over, does
      if (own(account) || e?.status === 401) throw e;
      more = true; failure = e;
    }
  }
  if (failure && !answered) throw failure; // nothing was read at all: never an empty list
  const now = ctx.now(), steps = found.size ? await openSteps(fetch, session.token, [...new Set([...found.values()].map((r) => r.owner.login))], Object.values(STAGES).flat()).catch(() => null) : new Map(); // one question for all of them; without it the last change decides
  const at = (r) => (steps ? stageOf(steps.get(String(r.full_name).toLowerCase()), now) : null), rank = (r) => (WAITS.includes(at(r)) ? 1 : 0);
  const list = [...found.values()].sort((a, b) => rank(b) - rank(a) || changed(b) - changed(a)), projects = list.map((r) => (own(r.owner) ? r.name : `${r.owner.login}/${r.name}`));
  return json(200, { projects, apps: list.map((r) => ({ at: at(r), changed: changed(r) })), installationId: usable.find((i) => own(i.account))?.id ?? null, more });
}

/** Can the wizard open it? GitHub mostly leaves out which template a project in a list was made from, so only a different one counts against it; `lookup` finds out the rest. */
function opens(r, { env, session }) {
  if (r?.permissions?.admin !== true || r.archived === true || r.disabled === true || r.is_template === true) return false;
  if (r.template_repository && !same(r.template_repository.full_name, env.TEMPLATE_REPO)) return false;
  return repoOfPath(encodeURIComponent(r.name), session.login) !== null;
}
