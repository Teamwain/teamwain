// worker/src/org.mjs — T101c (#1141): a project that belongs to a company account (an organization) on GitHub instead of the signed-in person.
// Off unless ORG_PROJECTS = "on": then every project must belong to the signed-in person, exactly as before (input.mjs repoOfPath).
// Nothing of the browser is a proof. The name of the company only says WHERE to look; at every request GitHub is asked again whether the person administers that one repository (projects.mjs `administered`).
// The list of the people of a company is never read: only one login that already wrote into the project is asked about.
import { getAccount, permissionOf } from './github.mjs';

export const orgOn = (env) => env?.ORG_PROJECTS === 'on';
const same = (a, b) => typeof a === 'string' && typeof b === 'string' && a.toLowerCase() === b.toLowerCase();
/** How many unknown authors one request asks GitHub about, so strangers on a public project cannot make it ask for ever. */
export const ASK_MAX = 5;
/** For so long `progress` and `lookup` believe what GitHub said about a login in a project (T101h): the wizard asks every few seconds, and GitHub answers 5 000 questions of one person in an hour. What starts or writes something always asks again. */
export const KNOWN_MS = 60_000;
const KNOWN_MAX = 1000;
/** Mirror of core/setup/ci.mjs CI_ASSOCIATIONS (a test keeps both the same): for them the bootstrap starts. It proves no right to write: a MEMBER of the company may only read this project. */
export const CI_ASSOCIATIONS = Object.freeze(['OWNER', 'MEMBER', 'COLLABORATOR']);

/**
 * Is this the repository that was asked for? GitHub silently follows the old name of a renamed company or project to the new one, and the old name can be taken by somebody else later.
 * `null` = yes, else the fixed word of the refusal. A project of the signed-in person may have a new name, but not a new owner: one handed over to a company is a project of that company, so the switch decides (T101g).
 */
export function orgProblem(target, repo) {
  if (!target.org) return same(repo?.owner?.login, target.owner) ? null : 'repo-moved';
  if (!same(repo?.owner?.login, target.owner) || !same(repo?.name, target.name)) return 'repo-moved';
  return repo.owner.type === 'Organization' ? null : 'not-a-company'; // the private account of another person
}

/** The company account by its name -> `{ id }`, or null (no such account, or a person). */
export async function companyOf({ fetch, session, target }) {
  const a = await getAccount(fetch, session.token, target.owner);
  return a?.type === 'Organization' && Number.isInteger(a.id) && same(a.login, target.owner) ? { id: a.id } : null;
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
