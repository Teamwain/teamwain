// worker/src/mine.mjs — T261 (#1589): the projects of a person who comes back, so nobody has to remember a name.
//   GET /api/mine -> {projects: ['stock', 'acme/orders'], installationId, more}   (waiting first, then by the last change; the person's own without the owner; `installationId` = our app on their own account or null; `more` = there are projects that were not read, also when a company refused)
// Asked ONLY with the token of the person: GitHub then gives the projects our app was let into AND the person can see. The app itself (its JWT, an installation token) sees more, so it is never asked here.
// Only what the wizard can open is listed: the person administers it (projects.mjs `administered`). The list is in the answer only: nothing of it is stored or logged.
import { appInstallations, installationProjects, waitingIn } from './github.mjs';
import { json } from './http.mjs';
import { repoOfPath } from './input.mjs';
import { orgOn } from './org.mjs';

export const PAGE = 100, PAGES = 3, ACCOUNTS = 10;
/** The labels of a project that waits for its person: a question or a plan, steps without a "yes", a finished step (wizard/js/steps.js; a test compares them). Only for the order: nothing is claimed by it. */
export const WAITS = Object.freeze(['teamwain:ceka-na-info', 'prompt:navrh', 'prompt:draft', 'prompt:review']);

const same = (a, b) => String(a ?? '').toLowerCase() === String(b ?? '').toLowerCase();
const changed = (r) => Math.max(Date.parse(r.pushed_at) || 0, Date.parse(r.updated_at) || 0);

export async function listMine(ctx) {
  const { env, fetch, session } = ctx, company = orgOn(env);
  const own = (account) => (Number.isInteger(session.uid) && Number.isInteger(account?.id) ? account.id === session.uid : same(account?.login, session.login));
  const fits = (account) => own(account) || (company && account?.type === 'Organization');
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
  const waits = found.size > 1 ? await waitingIn(fetch, session.token, [...new Set([...found.values()].map((r) => r.owner.login))], WAITS).catch(() => new Set()) : new Set(); // one question for all of them; without it the last change decides
  const rank = (r) => (waits.has(String(r.full_name).toLowerCase()) ? 1 : 0);
  const projects = [...found.values()].sort((a, b) => rank(b) - rank(a) || changed(b) - changed(a)).map((r) => (own(r.owner) ? r.name : `${r.owner.login}/${r.name}`));
  return json(200, { projects, installationId: usable.find((i) => own(i.account))?.id ?? null, more });
}

/** Can the wizard open it? GitHub mostly leaves out which template a project in a list was made from, so only a different one counts against it; `lookup` finds out the rest. */
function opens(r, { env, session }) {
  if (r?.permissions?.admin !== true || r.archived === true || r.disabled === true || r.is_template === true) return false;
  if (r.template_repository && !same(r.template_repository.full_name, env.TEMPLATE_REPO)) return false;
  return repoOfPath(encodeURIComponent(r.name), session.login) !== null;
}
