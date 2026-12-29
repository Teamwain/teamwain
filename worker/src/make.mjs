// worker/src/make.mjs — T125 (#1276): our server makes the project on GitHub, so the person confirms GitHub once instead of filling in a page there.
//   POST /api/make {repo} (`name` or `company/name`) -> 201 {repo} (made) | 200 {repo} (made a moment ago by the same click, nothing is in it yet) | 409: make-refused, make-names (the wizard then shows the old way), make-busy (the first request is still at work, ask again), make-changed (the right is gone, look again)
// It happens only after a click: the wizard asks, nothing here does it by itself. It is made with the token of the person (the project is theirs), always private, always from TEMPLATE_REPO, on their own account or, with ORG_PROJECTS (T101h, #1167), in the company they named: GitHub decides whether they may make one there, its no leads the old way.
// The App needs `repository_creation: write`: that right can only make a project, never delete, hand over or set one up. GitHub lets the App into what it has made, so nobody has to add it.
import { appJwt, decryptJson, encryptJson } from './crypto.mjs';
import { companyInstallation, generateRepo, getRepo, gh, userInstallation } from './github.mjs';
import { json } from './http.mjs';
import { NAME_MAX, repoOfPath } from './input.mjs';
import { orgOn } from './org.mjs';

/** A used name gets a number, like in the wizard (project.js freeName): `plan`, `plan-2`… A private project nobody let us into is met only here. */
export const MAKE_TRIES = 10;
/** So old may a project be and still be the one of this click: the page was loaded again, or the answer got lost. */
export const FRESH_MS = 15 * 60_000;
/** So many projects may one account have made here in a day: nobody needs more, and a stolen sign-in cannot fill an account. */
export const MAKE_DAY = 10;
const DAY_MS = 24 * 3600_000;
/** How long the first request of a click may still be at work, how often the second one looks and how long it waits in between. */
export const AT_WORK_MS = 45_000, LOOKS = 5, LOOK_MS = 1500;
/** So long is a project we have just made believed to be there when GitHub does not show it (404); later it was deleted, and a new click makes a new one. */
export const HIDDEN_MS = 2 * 60_000;
/** KV takes one write to the same key a second. */
const KV_GAP_MS = 1100;
/** The clock of GitHub and ours are not the same. */
const CLOCK_MS = 5000;

/** The App on the account the project goes to. A company is asked about with the token of the person (github.mjs companyInstallation). GitHub finds a person by the name only, and after a new name somebody else may have the old one: an installation on an account of another number is none (T140). */
async function installationOf({ env, fetch, now, session, target }) {
  if (target?.org) return companyInstallation(fetch, session.token, target.owner);
  const inst = await userInstallation(fetch, await appJwt(env.GH_APP_ID, env.GH_APP_PRIVATE_KEY, Math.floor(now() / 1000)), session.login), id = inst?.account?.id;
  return Number.isInteger(session.uid) && Number.isInteger(id) && id !== session.uid ? null : inst;
}

/** What stands between the person and a project made by us: `now` = nothing, `install` = the App is not on the account, `allow` = it is, but they have not agreed to the newer right. Nothing = we cannot say (the App was stopped on GitHub): the old way. */
export async function makeState(ctx) {
  const inst = await installationOf(ctx);
  if (!inst) return { make: 'install' };
  if (inst.suspended_at) return {};
  return inst.permissions?.repository_creation === 'write' ? { make: 'now' } : { make: 'allow', ...(Number.isInteger(inst.id) ? { installationId: inst.id } : {}) };
}

const numbered = (name, n) => (n === 1 ? name : `${name.slice(0, NAME_MAX - `-${n}`.length)}-${n}`);

/**
 * What this account has had made here in the last day, `{ asked, repo, at }`, encrypted in KV and gone after a day; `repo` is empty while GitHub works on it. GitHub lets our App see a new project only after a moment,
 * so without this the same click asked twice would make `plan` and `plan-2`.
 */
function memory({ keys, kv, now, session, sleep }) {
  const key = `make:${session.uid}`, write = async (made) => kv.put(key, await encryptJson(keys, { made }, key), { expirationTtl: DAY_MS / 1000 });
  return {
    read: async () => { const kept = await kv.get(key), v = kept && await decryptJson(keys, kept, key); return (Array.isArray(v?.made) ? v.made : []).filter((m) => now() - m.at < DAY_MS); },
    write,
    /** The project is there: a note that cannot be written must not turn that into an error. */
    after: async (made) => { try { await write(made); } catch { await sleep(KV_GAP_MS); await write(made).catch(() => {}); } },
  };
}

/** The project of this name: `ours` = this person got it from us a moment ago and nothing has started in it, `other`, or `unseen` = GitHub does not show it to us (yet). In a company it may be the one of a colleague: `ours` only when the person administers it and it is not older than their click (`since`). */
async function seenAs({ env, fetch, now, session, target }, name, since = 0) {
  const r = await getRepo(fetch, session.token, target.owner, name);
  if (!r || r.status === 404) return 'unseen';
  if (target.org ? r.permissions?.admin !== true || r.owner?.type !== 'Organization' || String(r.owner.login).toLowerCase() !== target.owner.toLowerCase() || !(Date.parse(r.created_at) >= since - CLOCK_MS) : r.owner?.id !== session.uid) return 'other';
  if (r.private !== true || String(r.template_repository?.full_name ?? '').toLowerCase() !== env.TEMPLATE_REPO.toLowerCase()) return 'other';
  if (!(now() - Date.parse(r.created_at) < FRESH_MS)) return 'other'; // also a time nobody can read
  const issues = await gh(fetch, { token: session.token, path: `/repos/${target.owner}/${name}/issues?state=all&per_page=1`, code: 'issues' });
  return Array.isArray(issues) && !issues.length ? 'ours' : 'other';
}

export async function makeProject(asking) {
  const { body, limit, log, now, session, sleep } = asking;
  if (Object.keys(body).some((k) => k !== 'repo')) return json(400, { error: 'unknown-field' });
  const target = typeof body.repo === 'string' ? repoOfPath(encodeURIComponent(body.repo), session.login, { company: orgOn(asking.env) }) : null; // a company only while its projects are on
  const ctx = { ...asking, target };
  if (!target) return json(400, { error: 'repo' });
  const tooMany = (code) => { log('rate-limited', { status: 429, ...(code ? { code } : {}) }); return json(429, { error: 'rate-limited' }); };
  const refuse = (status, code, error = 'make-refused') => { log('make-refused', { status, code }); return json(409, { error }); };
  const done = (status, repo) => { log('project-made', { status }); return json(status, { repo }); };
  if (!(await limit(`make:${session.uid}`))) return tooMany();
  const { make } = await makeState(ctx);
  if (make !== 'now') return refuse(409, make ?? 'stopped', make ? 'make-changed' : undefined); // changed: the page asks again and shows what is missing now
  const notes = memory(ctx), asked = (target.org ? `${target.owner}/${target.name}` : target.name).toLowerCase(), mine = (all) => all.find((m) => m.asked === asked && now() - m.at < FRESH_MS);
  let made = await notes.read(), last = mine(made);
  for (let i = 0; i < LOOKS && last && !last.repo && now() - last.at < AT_WORK_MS; i++) { await sleep(LOOK_MS); made = await notes.read(); last = mine(made); }
  if (last?.repo) { const as = await seenAs(ctx, last.repo, last.at); if (as === 'ours' || (as === 'unseen' && now() - last.at < HIDDEN_MS)) return done(200, last.repo); }
  if (last && !last.repo && now() - last.at < AT_WORK_MS) { log('make-busy', { status: 409 }); return json(409, { error: 'make-busy' }); }
  if (made.length >= MAKE_DAY) return tooMany('day');
  const others = made.filter((m) => m !== last), at = now();
  await notes.write([...others, { asked, repo: '', at }]);
  const answer = await makeOne(ctx, last, { done, refuse, tooMany }).catch(async (err) => { if (err?.status === 401) await notes.after(others); throw err; }); // the sign-in ended: surely nothing was made. After any other error the project may be there
  await notes.after(answer.repo ? [...others, { asked, repo: answer.repo, at }] : others);
  return answer.response;
}

/** The wanted name is used and GitHub shows us no such project: it may be the one an earlier request of this very click has made a moment ago (its note may not be seen yet), so GitHub gets a while. In a company that is believed only with a note of an earlier request (`last`): without it a colleague was faster. */
async function makeOne(ctx, last, { done, refuse, tooMany }) {
  const { env, fetch, session, sleep, target } = ctx, mayBeOurs = !target.org || Boolean(last);
  for (let n = 1; n <= MAKE_TRIES; n++) {
    const name = numbered(target.name, n), made = await generateRepo(fetch, session.token, env.TEMPLATE_REPO, { owner: target.owner, name, private: true });
    if (made.busy) return { response: tooMany('github') };
    if (made.repo) return { response: done(201, name), repo: name };
    if (!made.taken) return { response: refuse(made.status, made.contents ? 'needs-contents' : 'github') };
    if (!mayBeOurs) continue;
    let as = await seenAs(ctx, name, last?.at);
    for (let i = 0; i < LOOKS && n === 1 && as === 'unseen'; i++) { await sleep(LOOK_MS); as = await seenAs(ctx, name, last?.at); }
    if (as === 'ours') return { response: done(200, name), repo: name };
  }
  return { response: refuse(409, 'names', 'make-names') };
}
