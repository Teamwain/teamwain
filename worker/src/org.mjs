// worker/src/org.mjs — T101c (#1141): a project that belongs to a company account (an organization) on GitHub instead of the signed-in person.
// Off unless ORG_PROJECTS = "on": then every project must belong to the signed-in person, exactly as before (input.mjs repoOfPath).
// T288 (#1653): "trial" = on only for the companies of ORG_PROJECTS_ONLY and only for a person who belongs to one of them; for everybody else exactly as off.
// Nothing of the browser is a proof. The name of the company only says WHERE to look; at every request GitHub is asked again whether the person administers that one repository (projects.mjs `administered`).
// The list of the people of a company is never read: only one login that already wrote into the project is asked about.
import { appInstallations, getAccount, GitHubError, permissionOf } from './github.mjs';
import { repoOfPath } from './input.mjs';

export const orgOn = (env) => env?.ORG_PROJECTS === 'on';
export const orgTrial = (env) => env?.ORG_PROJECTS === 'trial';
/** The companies of the trial in small letters; no list = nobody. It is never answered, logged or stored. */
const trialList = (env) => new Set(String(env?.ORG_PROJECTS_ONLY ?? '').toLowerCase().split(/[\s,]+/).filter(Boolean));
/** May this account of GitHub (as GitHub describes it to the person) have projects here now? */
export const companyFits = (env, account) => account?.type === 'Organization' && (orgOn(env) || (orgTrial(env) && trialList(env).has(String(account.login).toLowerCase())));
/** So long a person waits for GitHub to say whether they are in the trial: everybody signed in is asked about, no answer = no. */
export const TRIAL_MS = 3000;
const same = (a, b) => typeof a === 'string' && typeof b === 'string' && a.toLowerCase() === b.toLowerCase();
/** How many unknown authors one request asks GitHub about, so strangers on a public project cannot make it ask for ever. */
export const ASK_MAX = 5;
/** For so long `progress` and `lookup` believe what GitHub said about a login in a project (T101h): the wizard asks every few seconds, and GitHub answers 5 000 questions of one person in an hour. What starts or writes something always asks again. */
export const KNOWN_MS = 60_000;
const KNOWN_MAX = 1000;
/** The longest a start can be held back by runs nobody can tell the owner of (T101h): no installation runs longer (`timeout-minutes` of core/template/bootstrap.mjs; a test keeps both the same), so what was under way when we first said "wait" is over by then and is met as a success or not at all. */
export const HOLD_MS = 20 * 60_000;
const HOLD_NOTE_S = 24 * 3600;
/** Mirror of core/setup/ci.mjs CI_ASSOCIATIONS (a test keeps both the same): for them the bootstrap starts. It proves no right to write: a MEMBER of the company may only read this project. */
export const CI_ASSOCIATIONS = Object.freeze(['OWNER', 'MEMBER', 'COLLABORATOR']);

/**
 * Is this the repository that was asked for? GitHub silently follows the old name of a renamed company or project to the new one, and the old name can be taken by somebody else later.
 * `null` = yes, else the fixed word of the refusal. A project of the signed-in person may have a new name, but not a new owner: one handed over to a company is a project of that company, so the switch decides (T101g).
 * `uid` = the number of the signed-in person's account: the name alone may belong to somebody else by now. Without a number (an old sign-in) the name decides.
 */
export function orgProblem(target, repo, uid) {
  if (!target.org && Number.isInteger(uid) && Number.isInteger(repo?.owner?.id) && repo.owner.id !== uid) return 'repo-moved';
  if (!target.org) return same(repo?.owner?.login, target.owner) ? null : 'repo-moved';
  if (!same(repo?.owner?.login, target.owner) || !same(repo?.name, target.name)) return 'repo-moved';
  return repo.owner.type === 'Organization' ? null : 'not-a-company'; // the private account of another person
}

/**
 * T288: the companies of the trial this person belongs to (a Set of small letters). The proof is GitHub's: it shows our app on the account of a company only to a person who has something to do with that company, so the app has to be
 * in one of them before the trial. No answer of GitHub = none; only who has had a yes in this sign-in is told that GitHub does not answer. A yes is remembered for KNOWN_MS (progress asks every few seconds), a no never.
 */
export async function trialCompanies({ env, fetch, people, now, session, log }) {
  if (!orgTrial(env)) return new Set();
  const key = `trial//${session.sid}`, old = people?.get(key); // the key of a project has no `//` after its first word
  if (old && now() - old.at < KNOWN_MS) return old.said;
  let said;
  try { said = new Set((await appInstallations((url, init) => fetch(url, { ...init, signal: AbortSignal.timeout(TRIAL_MS) }), session.token)).filter((i) => !i?.suspended_at && companyFits(env, i?.account)).map((i) => i.account.login.toLowerCase())); } catch (err) { log('trial-unknown', { code: err instanceof GitHubError ? err.code : 'internal' }); if (old) throw err instanceof GitHubError ? err : new GitHubError('installations'); return new Set(); }
  if (people && said.size) { if (people.size >= KNOWN_MAX) people.clear(); people.set(key, { said, at: now() }); }
  return said;
}

/**
 * The project a request names (input.mjs repoOfPath), or null. A company passes only while its projects are on. In the trial only one of the list, and only for a person who belongs to a company of the list: it may be another one (CH66), or a new company
 * without our app could never get it here, as it does with `on`. Every right in it is still proven at GitHub afterwards. GitHub is asked before the list is looked at,
 * so neither the answer nor the time it takes tells a stranger which companies are in the trial.
 */
export async function targetOf(ctx, segment) {
  const { env, session } = ctx, target = repoOfPath(segment, session.login, { company: orgOn(env) || orgTrial(env) });
  return !target?.org || orgOn(env) || ((await trialCompanies(ctx)).size > 0 && trialList(env).has(target.owner.toLowerCase())) ? target : null;
}

/** The company account by its name -> `{ id }`, or null (no such account, or a person). */
export async function companyOf({ fetch, session, target }) {
  const a = await getAccount(fetch, session.token, target.owner);
  return a?.type === 'Organization' && Number.isInteger(a.id) && same(a.login, target.owner) ? { id: a.id } : null;
}

/** What `ask()` said about this project less than KNOWN_MS ago, else asks (T101h). In the memory of `progress` and `lookup`, so only for a page that shows something and only behind `administered`. */
export async function rememberedFor({ people, now, target }, what, ask) {
  const key = `${target.owner}/${target.name}//${what}`.toLowerCase(), old = people?.get(key); // a login has no slash, so the two kinds of keys never meet
  if (old && now() - old.at < KNOWN_MS) return old.said;
  const said = await ask();
  if (people) { if (people.size >= KNOWN_MAX) people.clear(); people.set(key, { said, at: now() }); }
  return said;
}

/**
 * Whose issues and comments count as those of the project. A project of a person: its owner. A project of a company (the company itself never writes): the signed-in person, whose rights `administered`
 * has just checked, and whoever may write into the project. `author_association` does not say that: a MEMBER may only read, and GitHub may not say MEMBER about a person who hides the membership. So GitHub is
 * asked about each login, first about those it calls members itself. `learn(items)` asks, `has(item)` answers without a call; not proven = does not count. `unsure()` = there were more logins than ASK_MAX, so somebody
 * who counts may be missing; `again()` = the next ASK_MAX, what is known stays. `remembered` = the memory of `progress` and `lookup` (a Map of the running Worker): only for a page that shows something, and only behind `administered`.
 */
export function peopleOf({ fetch, session, target, now }, { remembered = null } = {}) {
  const me = target.org ? session.login : target.owner;
  const known = new Map([[me.toLowerCase(), true]]);
  let asked = 0, left = false;
  const loginOf = (x) => String(x?.user?.login ?? '').toLowerCase();
  return {
    has: (x) => known.get(loginOf(x)) === true,
    unsure: () => left,
    again() { asked = 0; left = false; },
    async learn(items) {
      if (!target.org) return;
      const member = (x) => CI_ASSOCIATIONS.includes(x.author_association);
      for (const x of [...items.filter(member), ...items.filter((i) => !member(i))]) {
        const login = loginOf(x);
        if (!login || known.has(login)) continue;
        const key = `${target.owner}/${target.name}/${login}`.toLowerCase(), old = remembered?.get(key);
        if (old && now() - old.at < KNOWN_MS) { known.set(login, old.writes); continue; }
        if (asked >= ASK_MAX) { left = true; continue; }
        asked += 1;
        const writes = ['admin', 'write'].includes(await permissionOf(fetch, session.token, target.owner, target.name, x.user.login));
        known.set(login, writes);
        if (remembered) { if (remembered.size >= KNOWN_MAX) remembered.clear(); remembered.set(key, { writes, at: now() }); }
      }
    },
  };
}

/** Has the start of this project been held back for HOLD_MS already? The first question writes the time down and later ones never move it, so strangers cannot make it longer. A note that cannot be written (KV takes one write to a key a second) = the start still waits and the next try writes it. */
export async function pastHold({ kv, now, log }, repoId) {
  const key = `held:${repoId}`, first = Number(await kv.get(key));
  if (first > 0) return now() - first >= HOLD_MS;
  try { await kv.put(key, String(now()), { expirationTtl: HOLD_NOTE_S }); } catch { log('hold-not-written'); } // not past it; the log shows when it never gets written
  return false;
}

/**
 * May one of the open runs (github.mjs openRuns) be an installation of a colleague? The bootstrap refuses whoever may not write, so a run started by such a person holds nothing back. One of a person who may write always does (it ends by itself);
 * where it cannot be told whose they are, the start waits, but only until `past()` (pastHold).
 */
export async function heldBy({ runs, more }, who, past) {
  if (!runs.length) return false;
  const started = runs.map((r) => ({ user: r?.actor }));
  who.again();
  await who.learn(started);
  if (started.some((x) => who.has(x))) return true;
  return (more || who.unsure() || started.some((x) => !x.user?.login)) && !(await past());
}
