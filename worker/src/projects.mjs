// worker/src/projects.mjs — the project routes of the wizard backend (T28d, #468), the contract of #467 (updated after the review of #473):
//   GET  /api/projects/:repo/lookup -> {exists, fromTemplate, appInstalled, installUrl, scope, installationId, private}   (the person creates the repository on github.com/new)
//        scope = 'selected' | 'all' | null (repository_selection of the installation), installationId = a number or null, private = the repository is private (T43, #513)
//        installed (only while HANDOVER is on, T73f #844) = the installation has succeeded: the wizard offers "add a file" to a person who came back; `progress` cannot tell, it ends the sign-in of a finished project
//        aiConnected (with `installed`) = the AI is known to be connected; the wizard promises a start only then
//   POST /api/projects {repo, answers} -> {url}                                           (does NOT create a repository: opens the installation issue)
//   GET  /api/projects/:repo/progress -> {steps:[{id,state}], pulpitUrl}   (the Claude path, answers.aiMode = chat-task, has the step `ai` instead of `secret`)
//   POST /api/projects/:repo/handover {[privateOnly]} -> {token}   DELETE the same {token} -> 204       (T73h, #843: the person's own access narrowed to the issues of that ONE project; the browser sends the idea itself, its text never comes here)
// Least privilege: the app is installed on that ONE repository; every app call uses an installation token limited to that repository and to the permissions of the step.
// No starting code of a task in the person's Claude account goes through this server (T78a): the person who wants the API path stores it on GitHub themselves.
import { appJwt } from './crypto.mjs';
import { createIssue, getRepo, hasSecret, hasSuccessfulRun, installationToken, ISSUES_PAGE, latestRun, listIssueComments, listIssues, listOldestIssues, reachesOnly, repoInstallation, revokeUserToken, scopedUserToken, WEB, workflowExists } from './github.mjs';
import { AI_CONNECTED_MARK, chatTaskOfBody, checkAnswers, DISPATCH_SECRET, ISSUE_TITLE, issueBody, pulpitUrl, repoOfPath, START_TITLE_PREFIX } from './input.mjs';
import { empty, json } from './http.mjs';
import { endSession } from './session.mjs';

/** The workflow of the template that starts the installation; the issue is opened only once it is in the repository (GitHub copies a template asynchronously). */
export const BOOTSTRAP_FILE = '.github/workflows/teamwain-bootstrap.yml';
/** The file name inside `.github/workflows/` (the Actions API takes the name, not the path). */
const BOOTSTRAP_NAME = BOOTSTRAP_FILE.split('/').pop();
export const READY_POLLS = 6;
export const READY_WAIT_MS = 1500;
/** Permissions of the installation token of each step (a subset of worker/github-app.json; a test keeps them inside it). */
export const STEP_PERMISSIONS = Object.freeze({
  // T24c (#567): no `contents` any more - the template workflow is looked up as a workflow (Actions: read), "installed" is a successful bootstrap run
  read: Object.freeze({ issues: 'read', actions: 'read' }),
  approve: Object.freeze({ actions: 'read' }), // T86b4: is the step that carries an approval out in the project
  progress: Object.freeze({ issues: 'read', secrets: 'read', actions: 'read' }),
});
/** Mirror of core/setup/ci.mjs CI_ASSOCIATIONS (a test keeps both the same). */
export const CI_ASSOCIATIONS = Object.freeze(['OWNER', 'MEMBER', 'COLLABORATOR']);
const FAILED = new Set(['failure', 'cancelled', 'timed_out', 'startup_failure']);

const jwtOf = (env, now) => appJwt(env.GH_APP_ID, env.GH_APP_PRIVATE_KEY, Math.floor(now() / 1000));
const fromTemplate = (r, env) => String(r?.template_repository?.full_name ?? '').toLowerCase() === String(env.TEMPLATE_REPO).toLowerCase();
/** Link to /api/install; without `repoId` the person picks the repository on GitHub (the app cannot see a private repository before it is installed). */
const installStart = (env, uid, repoId) => `${env.WORKER_ORIGIN}/api/install?${new URLSearchParams(repoId === undefined ? { target: String(uid) } : { target: String(uid), repo: String(repoId) })}`;

/** T86b4: the person administers it right now; asked of GitHub at every request of the overview. */
export async function administered(ctx) {
  const r = await userRepo(ctx);
  if (!r) return { denied: json(404, { error: 'repo' }) };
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
    const issues = await issuesWithStart(fetch, token, owner, name);
    out.aiConnected = chatTaskOfBody(installIssue(issues, owner)?.body) ? await aiConnected(fetch, token, owner, name, issues) : await hasSecret(fetch, token, owner, name, DISPATCH_SECRET);
  } catch { /* not proven */ }
  return out;
}

export async function lookup(ctx) {
  const r = await userRepo(ctx);
  const uidOk = Number.isInteger(ctx.session.uid);
  // POUCENI(#513): the user token sees only repositories the app is installed on, so a PRIVATE repository before the installation is "not there" (404).
  // The link WITHOUT a repository must therefore be offered here too, otherwise the wizard has no way to the install page (a deadlock).
  if (!r) return json(200, { exists: false, fromTemplate: false, appInstalled: false, installUrl: uidOk ? installStart(ctx.env, ctx.session.uid) : null, scope: null, installationId: null, private: false });
  const inst = await repoInstallation(ctx.fetch, await jwtOf(ctx.env, ctx.now), ctx.target.owner, ctx.target.name);
  const ok = fromTemplate(r, ctx.env);
  // the install link, the scope and the installation id only for a repository of the template the person administers (nothing else should get the app); account id = the signed-in person
  const trusted = ok && r.permissions?.admin === true;
  const scope = trusted && inst && (inst.repository_selection === 'all' || inst.repository_selection === 'selected') ? inst.repository_selection : null;
  return json(200, {
    exists: true, fromTemplate: ok, appInstalled: Boolean(inst),
    installUrl: trusted && Number.isInteger(r.id) && uidOk ? installStart(ctx.env, ctx.session.uid, r.id) : null,
    scope, installationId: trusted && Number.isInteger(inst?.id) ? inst.id : null, private: r.private === true,
    ...(handoverOn(ctx.env) && (trusted && inst ? await setupOf(ctx, inst) : { installed: false, aiConnected: false })),
  });
}

export async function createProject(ctx) {
  const { body, session, fetch, sleep, log } = ctx;
  if (Object.keys(body).some((k) => k !== 'repo' && k !== 'answers')) return json(400, { error: 'unknown-field' });
  const target = typeof body.repo === 'string' ? repoOfPath(encodeURIComponent(body.repo), session.login) : null;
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
  const issues = await issuesWithStart(fetch, st.token, target.owner, target.name);
  // T88j (#889): only an issue the bootstrap starts for counts; a stranger's issue with the same title (a public repository) must not block the owner
  if (Array.isArray(issues) && installIssue(issues, target.owner)) return json(409, { error: 'already-started' });
  // POUCENI(#473): the issue is opened with the USER token, not the installation token: the bootstrap (core/setup/ci.mjs CI_ASSOCIATIONS) starts only for an
  // author who is OWNER / MEMBER / COLLABORATOR, and an issue of `<app>[bot]` would be refused. The user token reaches only repositories the app is installed on.
  const issue = await createIssue(fetch, session.token, target.owner, target.name, { title: ISSUE_TITLE, body: issueBody(checked.answers) });
  log('project-started', { status: 201 });
  return json(201, { url: typeof issue?.html_url === 'string' ? issue.html_url : `${WEB}/${target.owner}/${target.name}/issues` });
}

const startsInstall = (i) => typeof i?.title === 'string' && i.title.startsWith(START_TITLE_PREFIX);
const byOwner = (x, owner) => String(x?.user?.login ?? '').toLowerCase() === owner.toLowerCase();

/**
 * The installation issue (`progress` reports on it, `createProject` does not open a second one): the OWNER's (the wizard opens it with their token); else one of a member or collaborator (the bootstrap starts on it too, core/setup/ci.mjs).
 * On a public repository anybody can open an issue with this title: such a stranger's issue must not decide the steps (T80f, #751).
 */
function installIssue(issues, owner) {
  const found = issues.filter(startsInstall);
  return found.find((i) => byOwner(i, owner)) ?? found.find((i) => CI_ASSOCIATIONS.includes(i.author_association));
}

/** T80f (#751): true when the OWNER wrote the mark into their own installation issue; the same mark of anybody else (a public repository) does not count. At most one call. */
async function aiConnected(fetch, token, owner, name, issues) {
  const own = issues.find((i) => startsInstall(i) && byOwner(i, owner));
  if (!own) return false;
  const comments = await listIssueComments(fetch, token, owner, name, own.number);
  return Array.isArray(comments) && comments.some((c) => byOwner(c, owner) && String(c.body ?? '').includes(AI_CONNECTED_MARK));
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
  const issues = await issuesWithStart(fetch, st.token, owner, name);
  const start = Array.isArray(issues) ? installIssue(issues, owner) : undefined;
  const issue = Boolean(start);
  // T50e (#533): the Claude path ("Finish with Claude", `### AI mode` = chat-task) stores no secret, so it has no `secret` step (it would be `pending` for ever); T80f (#751): it has `ai` = the first run of the hourly task was seen. The API path is unchanged
  const chatTask = chatTaskOfBody(start?.body);
  // T24c: the bootstrap commits teamwain.config.json and closes the issue as its last act, so a successful run = installed (was: a Contents lookup of the config file)
  const installed = await hasSuccessfulRun(fetch, st.token, owner, name, BOOTSTRAP_NAME);
  const run = installed || !issue ? null : await latestRun(fetch, st.token, owner, name, BOOTSTRAP_NAME);
  const secret = chatTask ? false : await hasSecret(fetch, st.token, owner, name, DISPATCH_SECRET);
  const connected = chatTask ? await aiConnected(fetch, st.token, owner, name, issues) : false;
  const install = installed ? 'done' : !issue ? 'pending' : run?.status === 'completed' && FAILED.has(run.conclusion) && runOfIssue(run, start) ? 'failed' : 'running';
  const steps = [
    { id: 'repo', state: 'done' },
    { id: 'issue', state: issue ? 'done' : 'pending' },
    { id: 'install', state: install },
    chatTask ? { id: 'ai', state: connected ? 'done' : 'pending' } : { id: 'secret', state: secret ? 'done' : 'pending' },
  ];
  // T24c (#567): the person's GitHub token has done its job once every step is done: revoke it at GitHub and drop the session (the wizard stops polling then; a reload signs in again)
  if (steps.every((x) => x.state === 'done')) await endSession(ctx, ctx.session.sid, 'complete');
  return json(200, { steps, pulpitUrl: pulpitUrl(owner, name) });
}

/** T73h (#843): what the lent access may do. GitHub adds `metadata: read` to every token by itself. */
export const HANDOVER_PERMISSIONS = Object.freeze({ issues: 'write' });
const LENT_TOKEN_RE = /^[A-Za-z0-9_.-]{20,1024}$/;

/** GitHub says the token has exactly what we asked for: selected repositories, these permissions and nothing more. */
const isNarrow = (i, asked) => i?.repository_selection === 'selected' && Object.entries(asked).every(([k, v]) => i.permissions?.[k] === v)
  && Object.entries(i.permissions).every(([k, v]) => ({ ...asked, metadata: 'read' })[k] === v);

/** Revokes a lent token at GitHub; the token of the session is another one and stays. */
const revokeLent = ({ env, fetch }, token) => revokeUserToken(fetch, { clientId: env.GH_APP_CLIENT_ID, clientSecret: env.GH_APP_CLIENT_SECRET, token });

/**
 * Lends the browser an access of the person (so the person is the author of the idea) to the issues of this one project. Anything wider than asked, or a check that could not
 * be done, is revoked and never handed out. The token is in the answer only: never in the log or KV. The body must be empty, so a text sent here by mistake is refused.
 */
export async function handover(ctx) {
  const { body, log } = ctx;
  if (Object.keys(body).some((k) => k !== 'privateOnly' || body[k] !== true)) return json(400, { error: 'unknown-field' });
  const g = await guardRepo(ctx);
  if (g.denied) return g.denied;
  if (body.privateOnly && g.repo.private !== true) return json(409, { error: 'project-public' }); // the browser is about to send the description of a person's file
  const lent = await narrowToken(ctx, g.repo.id, HANDOVER_PERMISSIONS, 'handover-too-wide');
  if (lent.denied) return lent.denied;
  log('handover-lent', { status: 201 });
  return json(201, { token: lent.token });
}

/** A second token of the person for this one repository and exactly `permissions` -> `{ token }` | `{ denied }`. Anything wider, or a check that could not be done, is revoked (`event` in the log). T86b4 uses it too. */
export async function narrowToken(ctx, repoId, permissions, event) {
  const { env, fetch, now, session, target, log } = ctx;
  const inst = await repoInstallation(fetch, await jwtOf(env, now), target.owner, target.name);
  if (!inst) return { denied: json(409, { error: 'app-not-installed' }) };
  const { token, installation } = await scopedUserToken(fetch, { clientId: env.GH_APP_CLIENT_ID, clientSecret: env.GH_APP_CLIENT_SECRET, token: session.token, owner: target.owner, repoId, permissions });
  let narrow = false;
  try { narrow = isNarrow(installation, permissions) && await reachesOnly(fetch, token, inst.id, repoId); } catch { /* not proven = not handed out */ }
  if (narrow) return { token };
  log(event, { status: 502 });
  await revokeLent(ctx, token);
  return { denied: json(502, { error: 'token-scope' }) };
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
async function issuesWithStart(fetch, token, owner, name) {
  const newest = await listIssues(fetch, token, owner, name);
  if (!Array.isArray(newest) || newest.length < ISSUES_PAGE || newest.some((i) => startsInstall(i) && byOwner(i, owner))) return newest;
  const oldest = await listOldestIssues(fetch, token, owner, name);
  return Array.isArray(oldest) ? [...newest, ...oldest.reverse()] : newest;
}
