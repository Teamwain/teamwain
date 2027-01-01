// worker/src/projects.mjs — the project routes of the wizard backend (T28d, #468), the contract of #467 (updated after the review of #473):
//   GET  /api/projects/:repo/lookup -> {exists, fromTemplate, appInstalled, installUrl, scope, installationId, private}   (make = now | install | allow: may we make the project, only when there is none, make.mjs)
//        scope = 'selected' | 'all' | null (repository_selection of the installation), installationId = a number or null, private = the repository is private (T43, #513)
//        installed (only while HANDOVER is on, T73f #844) = the installation has succeeded: the wizard offers "add a file" to a person who came back; `progress` cannot tell, it ends the sign-in of a finished project
//        aiConnected (with `installed`) = the AI is known to be connected; the wizard promises a start only then
//   POST /api/projects {repo, answers} -> {url}                                           (does NOT create a repository: opens the installation issue, once: `openOnce`)
//   GET  /api/projects/:repo/progress -> {steps:[{id,state}], pulpitUrl, [watch], [expiresIn], [filesUrl]}   (filesUrl = the setup files wait there for the person, said until they are confirmed or a later installation says they are in, also by `lookup` with `installed`, CH17; watch = true: we check that the app answers, only while SOLO_WATCH is on, T135; the Claude path, answers.aiMode = chat-task, has the step `ai` instead of `secret`; expiresIn = everything is done and the sign-in serves this one project for so many seconds more, T157)
//   POST /api/projects/:repo/handover {[privateOnly], [changes: 'read' | 'write']} -> {token, [changes], [accept]}   DELETE the same {token} -> 204       (T73h, #843: the person's own access narrowed to the issues of that ONE project; the browser sends the idea itself, its text never comes here)
//        changes (CH13) = also the changes (pull requests) of a PRIVATE project, where GitHub does not show them with the right to issues alone; the answer says whether the access has it, accept = the number of the installation where the person has not agreed to that right yet
// Least privilege: the app is installed on that ONE repository; every app call uses an installation token limited to that repository and to the permissions of the step.
// No starting code of a task in the person's Claude account goes through this server (T78a): the person who wants the API path stores it on GitHub themselves.
import { createIssue, getPull, getRepo, gh, GitHubError, FAILED, hasSecret, hasSuccessfulRun, installationToken, ISSUES_PAGE, latestRun, listIssueComments, listIssues, listOldestIssues, openRuns, repoInstallation, WEB, workflowExists } from './github.mjs';
import { AI_CONNECTED_MARK, chatTaskOfBody, checkAnswers, DISPATCH_SECRET, FILES_MARK_RE, ISSUE_TITLE, issueBody, pulpitUrl, START_TITLE_PREFIX } from './input.mjs';
import { empty, json } from './http.mjs';
import { makeState } from './make.mjs';
import { canAccept, jwtOf, narrowToken, revokeLent } from './narrow.mjs';
import { companyOf, CI_ASSOCIATIONS, heldBy, orgProblem, pastHold, peopleOf, rememberedFor, targetOf } from './org.mjs';
import { endSession, leaveOpen, renamed } from './session.mjs';
import { offerWatch } from './solo-watch.mjs';

export { CI_ASSOCIATIONS };

/** The workflow of the template that starts the installation; the issue is opened only once it is in the repository (GitHub copies a template asynchronously). */
export const BOOTSTRAP_FILE = '.github/workflows/teamwain-bootstrap.yml';
/** The file name inside `.github/workflows/` (the Actions API takes the name, not the path). */
const BOOTSTRAP_NAME = BOOTSTRAP_FILE.split('/').pop();
export const READY_POLLS = 6;
export const READY_WAIT_MS = 1500;
/** T100i (#1132): the title an installation issue is opened with; without START_TITLE_PREFIX the bootstrap does not start on it. */
export const CLAIM_TITLE = ISSUE_TITLE.slice(START_TITLE_PREFIX.length).trim();
/** How often a request reads the list while it waits for its own claim to appear and for an older claim to be decided (10.5 s of pauses). */
export const CLAIM_POLLS = 8;
/** Counted from before the claim was opened: a request this old no longer takes the installation, however slow GitHub was. */
export const CLAIM_DEADLINE_MS = 15_000;
/** An open claim older than this was left behind by a request that died, so it no longer blocks. Twice the deadline: what a live request still has under way (its last change of a title) fits in between. */
export const CLAIM_TTL_MS = 2 * CLAIM_DEADLINE_MS;
/** Permissions of the installation token of each step (a subset of worker/github-app.json; a test keeps them inside it). */
export const STEP_PERMISSIONS = Object.freeze({
  // T24c (#567): no `contents` any more - the template workflow is looked up as a workflow (Actions: read), "installed" is a successful bootstrap run
  read: Object.freeze({ issues: 'read', actions: 'read' }),
  approve: Object.freeze({ actions: 'read' }), // T86b4: is the step that carries an approval out in the project
  progress: Object.freeze({ issues: 'read', secrets: 'read', actions: 'read' }),
  files: Object.freeze({ pull_requests: 'read' }), // CH17: were the setup files merged; an installation that has not agreed to it gives no such token
  watch: Object.freeze({ issues: 'write' }), // T135 (#1291): the label by which the project asks for the watch of its app
});

const fromTemplate = (r, env) => String(r?.template_repository?.full_name ?? '').toLowerCase() === String(env.TEMPLATE_REPO).toLowerCase();
/** Link to /api/install; without `repoId` the person picks the repository on GitHub (the app cannot see a private repository before it is installed). */
const installStart = (env, uid, repoId) => `${env.WORKER_ORIGIN}/api/install?${new URLSearchParams(repoId === undefined ? { target: String(uid) } : { target: String(uid), repo: String(repoId) })}`;

/** T86b4: the person administers it right now; asked of GitHub at every request of the overview. */
export async function administered(ctx) {
  const r = await userRepo(ctx);
  if (!r) return { denied: json(404, { error: 'repo' }) };
  const problem = orgProblem(ctx.target, r, ctx.session.uid);
  if (problem) return { denied: await renamed(ctx, r) ?? json(409, { error: problem }) };
  if (ctx.session.only && r.id !== ctx.session.only.id) return { denied: json(401, { error: 'session-closing' }) }; // T157: another project under the same name
  return r.permissions?.admin === true ? { repo: r } : { denied: json(403, { error: 'not-admin' }) };
}

/** The repository as the USER sees it (404 = not there or not visible). */
async function userRepo({ session, fetch, target }) {
  const r = await getRepo(fetch, session.token, target.owner, target.name);
  return r?.status === 404 ? null : r;
}

/** 404 / 403 unless the signed-in person is an ADMIN of the repository and it was made from the template; else `{ repo }`. */
async function guardRepo(ctx) {
  const g = await administered(ctx);
  return g.denied || fromTemplate(g.repo, ctx.env) ? g : { denied: json(403, { error: 'not-from-template' }) };
}

/** Installation token for the target repository and one step, or a 409 answer when the app is not installed on it. */
export async function stepToken({ env, fetch, now, target }, step) {
  const jwt = await jwtOf(env, now);
  const inst = await repoInstallation(fetch, jwt, target.owner, target.name);
  if (!inst) return { denied: json(409, { error: 'app-not-installed' }) };
  return { token: await installationToken(fetch, jwt, inst.id, target.name, STEP_PERMISSIONS[step]) };
}

/** T73f (#844): has the installation succeeded, and is the AI connected (the same proofs as in `progress`)? What cannot be proven = false, so the lookup never fails because of it. */
async function setupOf(ctx, inst) {
  const { env, fetch, now, target: { owner, name } } = ctx;
  const out = { installed: false, aiConnected: false };
  try {
    const token = await installationToken(fetch, await jwtOf(env, now), inst.id, name, STEP_PERMISSIONS.progress);
    out.installed = await hasSuccessfulRun(fetch, token, owner, name, BOOTSTRAP_NAME);
    if (!out.installed) return out;
    const who = peopleOf(ctx, { remembered: ctx.people });
    const issues = await issuesWithStart(fetch, token, ctx.target, who);
    if (!chatTaskOfBody(installIssue(issues, who)?.body)) { out.aiConnected = await hasSecret(fetch, token, owner, name, DISPATCH_SECRET); return out; }
    const { connected, waits } = await startSays(fetch, token, ctx.target, issues, who), filesUrl = await filesUrlOf(ctx, waits);
    out.aiConnected = connected; if (filesUrl) out.filesUrl = filesUrl;
  } catch { /* not proven */ }
  return out;
}

export async function lookup(ctx) {
  const r = await userRepo(ctx);
  const uidOk = Number.isInteger(ctx.session.uid);
  // POUCENI(#513): the user token sees only repositories the app is installed on, so a PRIVATE repository before the installation is "not there" (404).
  // The link WITHOUT a repository must therefore be offered here too, otherwise the wizard has no way to the install page (a deadlock).
  if (!r) {
    // a project of a company is installed on the account of the company, not of the person; `company: false` = there is no such company account
    const account = ctx.target.org ? await companyOf(ctx) : uidOk ? { id: ctx.session.uid } : null;
    return json(200, { exists: false, fromTemplate: false, appInstalled: false, installUrl: account ? installStart(ctx.env, account.id) : null, scope: null, installationId: null, private: false, ...(ctx.target.org ? { company: account !== null } : {}), ...(ctx.target.org && !account ? {} : await makeState(ctx).catch(() => ({}))) }); // no answer about our App is no reason to say nothing about the project
  }
  const problem = orgProblem(ctx.target, r, ctx.session.uid);
  const again = problem && await renamed(ctx, r);
  if (again) return again;
  // T101g: a name that leads to a project the person gave away is a taken name, so the wizard offers another one; every other request refuses it
  if (problem && !ctx.target.org) return json(200, { exists: true, fromTemplate: false, appInstalled: false, installUrl: null, scope: null, installationId: null, private: r.private === true, ...(handoverOn(ctx.env) && { installed: false, aiConnected: false }) });
  if (problem) return json(409, { error: problem });
  if (ctx.target.org && r.permissions?.admin !== true) return json(403, { error: 'not-admin' }); // T101g: not even whether the app is there
  const accountId = ctx.target.org ? r.owner.id : ctx.session.uid;
  const inst = await repoInstallation(ctx.fetch, await jwtOf(ctx.env, ctx.now), ctx.target.owner, ctx.target.name);
  const ok = fromTemplate(r, ctx.env);
  // the install link, the scope and the installation id only for a repository of the template the person administers (nothing else should get the app); account id = the signed-in person, or the company the project belongs to
  const trusted = ok && r.permissions?.admin === true;
  const scope = trusted && inst && (inst.repository_selection === 'all' || inst.repository_selection === 'selected') ? inst.repository_selection : null;
  return json(200, {
    exists: true, fromTemplate: ok, appInstalled: Boolean(inst),
    installUrl: trusted && Number.isInteger(r.id) && Number.isInteger(accountId) ? installStart(ctx.env, accountId, r.id) : null,
    scope, installationId: trusted && Number.isInteger(inst?.id) ? inst.id : null, private: r.private === true, ...(ctx.target.org ? { company: true } : {}),
    ...(handoverOn(ctx.env) && (trusted && inst ? await setupOf(ctx, inst) : { installed: false, aiConnected: false })),
  });
}

export async function createProject(ctx) {
  const { body, session, fetch, sleep, log } = ctx;
  if (Object.keys(body).some((k) => k !== 'repo' && k !== 'answers')) return json(400, { error: 'unknown-field' });
  const target = typeof body.repo === 'string' ? await targetOf(ctx, encodeURIComponent(body.repo)) : null;
  if (!target) return json(400, { error: 'repo' });
  const checked = checkAnswers(body.answers ?? {});
  if (checked.error) return json(400, { error: checked.error });
  const t = { ...ctx, target };
  const g = await guardRepo(t);
  if (g.denied) return g.denied;
  const st = await stepToken(t, 'read');
  if (st.denied) return st.denied;
  let ready = false;
  for (let i = 0; i < READY_POLLS && !ready; i++) {
    ready = await workflowExists(fetch, st.token, target.owner, target.name, BOOTSTRAP_NAME);
    if (!ready) await sleep(READY_WAIT_MS);
  }
  if (!ready) { log('project-not-ready', { status: 503 }); return json(503, { error: 'template-not-ready' }); }
  const who = peopleOf(t);
  const issues = await issuesWithStart(fetch, st.token, target, who);
  // T88j (#889): only an issue the bootstrap starts for counts; a stranger's issue with the same title (a public repository) must not block the owner
  if (Array.isArray(issues) && installIssue(issues, who)) return json(409, { error: 'already-started' });
  // T101g: more strangers than we ask about must not block a public project of a company. One of them may still be a colleague, so the runs decide: an installation that worked or that is under way leaves one
  const past = () => pastHold(t, g.repo.id); // T101h: and never for longer than HOLD_MS
  if (who.unsure()) {
    const open = await openRuns(fetch, st.token, target.owner, target.name, BOOTSTRAP_NAME); // before the question about success: an installation that ends between the two is met by the second one (T101h)
    if (await hasSuccessfulRun(fetch, st.token, target.owner, target.name, BOOTSTRAP_NAME)) return json(409, { error: 'already-started' });
    if (await heldBy(open, who, past)) throw new GitHubError('issues', 502); // it can be tried again
  }
  // POUCENI(#473): the issue is opened with the USER token, not the installation token: the bootstrap (core/setup/ci.mjs CI_ASSOCIATIONS) starts only for an
  // author who is OWNER / MEMBER / COLLABORATOR, and an issue of `<app>[bot]` would be refused. The user token reaches only repositories the app is installed on.
  const issue = await openOnce(t, st.token, issueBody(checked.answers), who, new Set((Array.isArray(issues) ? issues : []).filter(startsInstall).map((x) => x.number)), past);
  if (!issue) return json(409, { error: 'already-started' });
  log('project-started', { status: 201 });
  return json(201, { url: typeof issue?.html_url === 'string' ? issue.html_url : `${WEB}/${target.owner}/${target.name}/issues` });
}

/**
 * T100i (#1132): opens the installation issue once, also for two requests at the same moment -> the issue, or null when a REAL installation issue of another request is there. GitHub decides, because KV is no lock:
 *  1. each request opens a claim: the whole issue, only under a title the bootstrap does not start on (it starts on `opened` at once, so a duplicate closed afterwards would come too late);
 *  2. it lists the issues until it sees its own claim, so an older one is there too; the lowest number wins, and an installation issue that appeared meanwhile beats every claim;
 *  3. the winner gets the real title (the event `edited` starts the bootstrap, once), every other request closes its own claim.
 * `judged` = the numbers of issues with the title of an installation that were there before and are none (T101g).
 * An older claim is no installation yet (its request may still fail), so it is waited for; undecided to the end = an error the person can try again after, never `already-started`.
 */
async function openOnce({ session, fetch, now, sleep, log, target: { owner, name } }, readToken, body, who, judged, past) {
  const asked = now();
  const claim = await createIssue(fetch, session.token, owner, name, { title: CLAIM_TITLE, body });
  const opened = now();
  const edit = (number, change) => gh(fetch, { token: session.token, method: 'PATCH', path: `/repos/${owner}/${name}/issues/${Number(number)}`, body: change, code: 'issue' });
  // best effort: a claim left open starts nothing and stops blocking after CLAIM_TTL_MS
  const close = async (number) => { try { await edit(number, { state: 'closed', state_reason: 'not_planned' }); } catch (err) { log('claim-not-closed', { code: err instanceof GitHubError ? err.code : 'internal', status: err?.status }); } };
  const inTime = () => now() - asked < CLAIM_DEADLINE_MS;
  try {
    for (let i = 0; i < CLAIM_POLLS && inTime(); i++) {
      if (i) await sleep(READY_WAIT_MS);
      const listed = await listIssues(fetch, readToken, owner, name);
      if (!Array.isArray(listed) || !listed.some((x) => x.number === claim?.number)) continue; // who was first cannot be told yet
      const issues = listed.filter((x) => !judged.has(x.number)), dead = (x) => isOpenClaim(x) && isAbandoned(x, claim, now() - opened);
      who.again();
      await who.learn(issues.filter((x) => startsInstall(x) || (isOpenClaim(x) && !dead(x)))); // T101c: two administrators of one company
      if (who.unsure() && !(await past())) break; // nobody knows whose claim is older
      await who.learn(issues.filter(dead)); // only to close them below; whoever is not asked about any more stays open and starts nothing
      if (installIssue(issues, who)) {
        await close(claim.number);
        log('project-claimed-elsewhere', { status: 409 });
        return null;
      }
      const older = issues.filter((x) => isOlderClaim(x, claim, who));
      if (older.some((x) => !dead(x))) continue;
      for (const x of older) await close(x.number); // before the title: a closed issue starts nothing even if its request woke up and renamed it
      if (!inTime()) break;
      await edit(claim.number, { title: ISSUE_TITLE });
      return claim;
    }
    throw new GitHubError('issues', 502); // rather nothing than two installations
  } catch (err) { await close(claim?.number); throw err; }
}

const isOpenClaim = (x) => x.title === CLAIM_TITLE && x.state === 'open' && !x.pull_request;
/** An open claim of the owner (org.mjs peopleOf) opened before `mine`. */
const isOlderClaim = (x, mine, who) => isOpenClaim(x) && who.has(x) && x.number < mine.number;
/** Its age now = the difference of two times of GitHub + how long we have waited since; an unreadable time counts as fresh. */
const isAbandoned = (x, mine, waited) => Date.parse(mine.created_at) - Date.parse(x.created_at) + waited > CLAIM_TTL_MS;

const startsInstall = (i) => typeof i?.title === 'string' && i.title.startsWith(START_TITLE_PREFIX);

/**
 * The installation issue (`progress` reports on it, `createProject` does not open a second one): the OWNER's (the wizard opens it with their token); else one of a member or collaborator (the bootstrap starts on it too, core/setup/ci.mjs).
 * On a public repository anybody can open an issue with this title: such a stranger's issue must not decide the steps (T80f, #751).
 */
function installIssue(issues, who) {
  const found = issues.filter(startsInstall);
  return found.find((i) => who.has(i)) ?? found.find((i) => CI_ASSOCIATIONS.includes(i.author_association));
}

/**
 * What the comments of the owner's own installation issue say. At most one call.
 * `connected` (T80f, #751): the OWNER wrote the mark of the AI there; the same mark of anybody else (a public repository) does not count.
 * `waits` (CH17): the setup files are not in the project: `{ pr, issue }` of the NEWEST comment in which an installation says where they are (an older one may point to a PR that is over), null = they are in, or it is not known.
 */
async function startSays(fetch, token, { owner, name }, issues, who) {
  const own = issues.find((i) => startsInstall(i) && who.has(i));
  if (!own) return { connected: false, waits: null };
  const comments = await listIssueComments(fetch, token, owner, name, own.number);
  const list = Array.isArray(comments) ? comments : [], marked = list.filter((c) => String(c.body ?? '').includes(AI_CONNECTED_MARK));
  const pr = list.filter((c) => c.user?.login === 'github-actions[bot]').map((c) => FILES_MARK_RE.exec(String(c.body ?? ''))).filter(Boolean).at(-1)?.[1];
  who.again(); // those who only opened an issue must not use up the questions
  await who.learn(marked);
  return { connected: marked.some((c) => who.has(c)), waits: pr === undefined ? null : { pr: Number(pr), issue: Number(own.number) } };
}

/**
 * CH17: where the person confirms the setup files, '' = nothing waits. Whether the PR was merged is asked only where the person has let the app into the changes (CH13: `pull_requests`); without that right nobody can tell,
 * so the address stays and the page says so. A PR that was closed without a merge brings nothing in: then the installation issue says what to do.
 */
async function filesUrlOf(ctx, waits) {
  if (!waits) return '';
  const { fetch, target: { owner, name } } = ctx, at = (path) => `${WEB}/${owner}/${name}/${path}`;
  const pull = waits.pr ? await stepToken(ctx, 'files').then((st) => (st.token ? getPull(fetch, st.token, owner, name, waits.pr) : null)).catch(() => null) : null;
  if (pull?.merged === true) return '';
  return waits.pr && pull?.state !== 'closed' ? at(`pull/${waits.pr}`) : at(`issues/${waits.issue}`);
}

/**
 * T88k (#891): false for a run older than the installation issue: it was started by somebody else's issue (a public repository) while GitHub has not registered the run of this one yet.
 * The same second counts (GitHub times have whole seconds); so does an unreadable time, so a real failure is never hidden.
 */
const runOfIssue = (run, issue) => !(Date.parse(run?.created_at) < Date.parse(issue?.created_at));

/** Step states: pending | running | done | failed (failed = the last bootstrap run since the installation issue did not succeed and nothing is installed; Actions: read). */
export async function progress(ctx) {
  const g = await guardRepo(ctx);
  if (g.denied) return g.denied;
  const st = await stepToken(ctx, 'progress');
  if (st.denied) return st.denied;
  const { fetch, target: { owner, name } } = ctx;
  const who = peopleOf(ctx, { remembered: ctx.people });
  const issues = await issuesWithStart(fetch, st.token, ctx.target, who);
  const start = Array.isArray(issues) ? installIssue(issues, who) : undefined;
  const issue = Boolean(start);
  // T50e (#533): the Claude path ("Finish with Claude", `### AI mode` = chat-task) stores no secret, so it has no `secret` step (it would be `pending` for ever); T80f (#751): it has `ai` = the mark of the chat (T100d) or of the first run of the hourly task was seen. The API path is unchanged
  const chatTask = chatTaskOfBody(start?.body);
  // T24c: the bootstrap commits teamwain.config.json and closes the issue as its last act, so a successful run = installed (was: a Contents lookup of the config file)
  const installed = await hasSuccessfulRun(fetch, st.token, owner, name, BOOTSTRAP_NAME);
  const run = installed || !issue ? null : await latestRun(fetch, st.token, owner, name, BOOTSTRAP_NAME, (ask) => rememberedFor(ctx, 'run', ask));
  const secret = chatTask ? false : await hasSecret(fetch, st.token, owner, name, DISPATCH_SECRET);
  const { connected, waits } = chatTask ? await startSays(fetch, st.token, ctx.target, issues, who) : { connected: false, waits: null };
  const filesUrl = installed ? await filesUrlOf(ctx, waits) : '';
  const install = installed ? 'done' : !issue ? 'pending' : run?.status === 'completed' && FAILED.includes(run.conclusion) && runOfIssue(run, start) ? 'failed' : 'running';
  const steps = [
    { id: 'repo', state: 'done' },
    { id: 'issue', state: issue ? 'done' : 'pending' },
    { id: 'install', state: install },
    chatTask ? { id: 'ai', state: connected ? 'done' : 'pending' } : { id: 'secret', state: secret ? 'done' : 'pending' },
  ];
  // T24c (#567): the person's GitHub token has done its job once every step is done: revoke it at GitHub and drop the session (the wizard stops polling then; a reload signs in again)
  // T157 (#1357): on the Claude path the page still waits for the plan and reads it with the lent access, so there the session goes on, narrowed and for an hour at most
  const done = steps.every((x) => x.state === 'done');
  // CH56: a sign-in that stays is neither narrowed nor ended: the person goes on to the first version, to their other apps and to a new one
  const stays = ctx.session.stays === true, expiresIn = !stays && done && chatTask && handoverOn(ctx.env) ? await leaveOpen(ctx, { owner, name, id: g.repo.id }) : 0;
  if (done && !expiresIn && !stays) await endSession(ctx, ctx.session.sid, 'complete');
  const watch = done && await offerWatch(ctx, { repo: g.repo, body: start?.body, readToken: st.token, mintWrite: async (limited) => (await stepToken({ ...ctx, fetch: limited }, 'watch')).token }); // T135: after the sign-out, which must not wait for it; false without a single call while SOLO_WATCH is off
  return json(200, { steps, pulpitUrl: pulpitUrl(owner, name), ...(watch ? { watch } : {}), ...(expiresIn ? { expiresIn } : {}), ...(stays ? { stays } : {}), ...(filesUrl ? { filesUrl } : {}) });
}

/** T73h (#843): what the lent access may do. GitHub adds `metadata: read` to every token by itself. */
export const HANDOVER_PERMISSIONS = Object.freeze({ issues: 'write' });
const LENT_TOKEN_RE = /^[A-Za-z0-9_.-]{20,1024}$/;

/** CH13: how much of the changes the browser may ask for: to look, or to write the word of the person under one. Never the code: a merge needs `contents`, which the app does not have. */
const CHANGES = Object.freeze(['read', 'write']);

/**
 * Lends the browser an access of the person (so the person is the author of the idea) to the issues of this one project. Anything wider than asked, or a check that could not
 * be done, is revoked and never handed out. The token is in the answer only: never in the log or KV. The body must be empty, so a text sent here by mistake is refused.
 */
export async function handover(ctx) {
  const { body, log } = ctx;
  if (Object.entries(body).some(([k, v]) => !(k === 'privateOnly' && v === true) && !(k === 'changes' && CHANGES.includes(v)))) return json(400, { error: 'unknown-field' });
  const g = await guardRepo(ctx);
  if (g.denied) return g.denied;
  if (body.privateOnly && g.repo.private !== true) return json(409, { error: 'project-public' }); // the browser is about to send the description of a person's file
  const more = body.changes && g.repo.private !== false ? { pull_requests: body.changes } : null; // everybody can read the changes of a public project
  const lent = await narrowToken(ctx, g.repo.id, HANDOVER_PERMISSIONS, 'handover-too-wide', more);
  if (lent.denied) return lent.denied;
  log('handover-lent', { status: 201 });
  return json(201, { token: lent.token, ...(more ? { changes: lent.more } : {}), ...(more && !lent.more && await canAccept(ctx, lent.inst) ? { accept: lent.inst.id } : {}) });
}

/** Takes the lent access back. No check of the project: it must work also when the app was removed meanwhile, and whoever has the token may end it. */
export async function endHandover(ctx) {
  const { body, session, log } = ctx;
  if (Object.keys(body).some((k) => k !== 'token') || typeof body.token !== 'string' || !LENT_TOKEN_RE.test(body.token) || body.token === session.token) return json(400, { error: 'token' });
  await revokeLent(ctx, body.token);
  log('handover-ended', { status: 204 });
  return empty(204);
}

/** T73h (#843): lending only with exactly HANDOVER = "on"; otherwise app.mjs answers 404 like an unknown path. Taking back does not depend on it. */
export const handoverOn = (env) => env.HANDOVER === 'on';

/**
 * T73i (#887): the newest issues, and when the owner's installation issue is not on that full page, the oldest ones too (one more call): the wizard opens it right after the
 * repository is made, so it is among the first. It has no label to ask for (a repository made from a template has none yet). Newest first, as `installIssue` expects.
 */
async function issuesWithStart(fetch, token, { owner, name }, who) {
  const newest = await listIssues(fetch, token, owner, name);
  if (!Array.isArray(newest)) return newest;
  await who.learn(newest.filter(startsInstall));
  if (newest.length < ISSUES_PAGE || newest.some((i) => startsInstall(i) && who.has(i))) return newest;
  const oldest = await listOldestIssues(fetch, token, owner, name);
  if (!Array.isArray(oldest)) return newest;
  await who.learn(oldest.reverse().filter(startsInstall));
  return [...newest, ...oldest];
}
