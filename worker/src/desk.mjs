// worker/src/desk.mjs — T86b4 (#977, design #791): the project overview: what waits, and three writes (approve, return, idea). Everything answers 404 unless DESK is exactly `on`.
//   GET  /api/login?to=desk        sign-in; the session it makes serves only the overview
//   POST /api/desk/open {repo}     -> {token, expiresIn, project}: from now on the session is bound to that ONE project and holds a token narrowed to it (DESK_PERMISSIONS); the wide one is revoked
//   GET  /api/desk/overview        -> {project, private, canApprove, changes, tasks, last, …} and what desk-team.mjs adds: {jobs, published, month}
//   GET  /api/desk/changes/:n      -> {number, title, sha, forYou, tests, review, …}
//   POST /api/desk/approve {number, sha[, lang]}   return {number, sha, note[, lang]}   idea {text[, lang]}   -> {url[, counts]}
// The Worker never merges and never asks for a right to the code: it writes a comment or an issue as the person, and the project itself decides (core/approval/overview-approval.mjs).
// Before every answer GitHub is asked again whether the person administers the project. What the person writes is passed on: it is neither stored nor logged.
import { checkRuns, createComment, createIssue, getPull, listIssueComments, listPulls, listTasks, OPEN_PAGE, repoLabels, workflowActive } from './github.mjs';
import { json } from './http.mjs';
import { repoOfPath } from './input.mjs';
import { sha256 } from './crypto.mjs';
import { month, teamNow } from './desk-team.mjs';
import { narrowToken } from './narrow.mjs';
import { administered, CI_ASSOCIATIONS, stepToken } from './projects.mjs';
import { narrowSession } from './session.mjs';
import { APPROVE_FILE, approveBody, forYouOf, headingOf, IDEA_LABEL, ideaIssue, ideaTitleOf, isReview, LANGS, LIMITS, returnBody, reviewOf, stateOf, taskOf, testsOf, titleOf } from './desk-text.mjs';

export const deskOn = (env) => env.DESK === 'on';
/** All the token of the overview may do. GitHub adds `metadata: read` by itself. Never `contents`. */
export const DESK_PERMISSIONS = Object.freeze({ issues: 'write', pull_requests: 'read', checks: 'read' });
const LAST = 10;
const COMMENTS_PAGE = 100;
const SHA_RE = /^[0-9a-f]{40}$/;
const MAX_NUMBER = 999_999_999;

const refuse = (status, error) => ({ denied: json(status, { error }) });
/** Open and from this very repository, by its number: a name may have been changed meanwhile. */
const isOpen = (pr, repo) => pr.state === 'open' && Number.isInteger(repo.id) && pr.head?.repo?.id === repo.id;

/** `{ target, repo }` of the project the session is bound to, or the refusal. */
async function projectOf(ctx) {
  const { desk } = ctx.session;
  if (!desk.name) return refuse(409, 'no-project');
  const target = { owner: desk.owner, name: desk.name };
  const g = await administered({ ...ctx, target });
  if (g.denied) return g;
  return g.repo.id === desk.id ? { target, repo: g.repo } : refuse(404, 'repo'); // another repository took the name
}

/** The token that reads the runs of the project, or null. */
async function runsToken(ctx, target) {
  try { return (await stepToken({ ...ctx, target }, 'approve')).token ?? null; } catch { return null; }
}
/** Is the step that carries an approval out in the project, and switched on? Not proven = no. */
async function canApprove(ctx, target, token) {
  try {
    const runs = token === undefined ? await runsToken(ctx, target) : token;
    return Boolean(runs) && await workflowActive(ctx.fetch, runs, target.owner, target.name, APPROVE_FILE);
  } catch { return false; }
}
/** An idea that is no task yet, of somebody who belongs to the project: on a public one the form gives the label to a stranger too. */
const isIdea = (i) => CI_ASSOCIATIONS.includes(i.author_association) && (i.labels ?? []).some((l) => l?.name === IDEA_LABEL);

export async function choose(ctx) {
  const { body, session, log } = ctx;
  if (Object.keys(body).some((k) => k !== 'repo')) return json(400, { error: 'unknown-field' });
  if (session.desk.name) return json(409, { error: 'already-open' }); // the token reaches one project only; another one = a new sign-in
  const target = typeof body.repo === 'string' && /^[\w./-]+$/.test(body.repo) ? repoOfPath(encodeURIComponent(body.repo), session.login) : null;
  if (!target) return json(400, { error: 'repo' });
  const g = await administered({ ...ctx, target });
  if (g.denied) return g.denied;
  const narrowed = await narrowToken({ ...ctx, target }, g.repo.id, DESK_PERMISSIONS, 'desk-too-wide');
  if (narrowed.denied) return narrowed.denied;
  const opened = await narrowSession(ctx, { token: narrowed.token, project: { owner: target.owner, name: target.name, id: g.repo.id } });
  log('desk-opened', { status: 201 });
  return json(201, { ...opened, project: target.name });
}

const summaryOf = (pr, state) => ({ number: pr.number, title: titleOf(pr.title), url: pr.html_url, sha: pr.head?.sha ?? null, draft: pr.draft === true, createdAt: pr.created_at, task: taskOf(pr.body), state });

export async function overview(ctx) {
  const p = await projectOf(ctx);
  if (p.denied) return p.denied;
  const { target: { owner, name }, repo } = p;
  const { fetch, session: { token, uid } } = ctx;
  const listed = listTasks(fetch, token, owner, name);
  const pulls = listPulls(fetch, token, owner, name, `state=open&per_page=${OPEN_PAGE}`);
  const team = async () => {
    const runs = await runsToken(ctx, p.target);
    const [canDo, now] = await Promise.all([canApprove(ctx, p.target, runs), pulls.then((all) => teamNow(ctx, runs, p.target, repo.default_branch, all.filter((pr) => isOpen(pr, repo))))]);
    return { canDo, now };
  };
  const [open, issues, closed, { canDo, now }, numbers, visitKey] = await Promise.all([
    pulls, listed, listPulls(fetch, token, owner, name, `state=closed&sort=updated&direction=desc&per_page=${LAST}`), team(), month(ctx, p.target, listed), sha256(`desk-visit:${uid}:${repo.id}`),
  ]);
  const states = new Map(issues.map((i) => [i.number, stateOf(i.labels)]));
  const shown = (i) => states.get(i.number) ?? (isIdea(i) ? 'idea' : null);
  return json(200, {
    project: name, private: repo.private === true, canApprove: canDo, visitKey, ...now, month: numbers,
    changes: open.filter((pr) => isOpen(pr, repo)).map((pr) => summaryOf(pr, stateOf(pr.labels) ?? states.get(taskOf(pr.body)) ?? null)),
    tasks: issues.filter((i) => !i.pull_request && shown(i)).map((i) => ({ number: i.number, title: ideaTitleOf(i), url: i.html_url, state: shown(i) })),
    last: closed.map((pr) => ({ number: pr.number, title: titleOf(pr.title), url: pr.html_url, merged: Boolean(pr.merged_at), at: pr.closed_at })),
    lastFrom: closed.length >= LAST ? closed.at(-1).updated_at : null, // `last` holds everything closed after this time; null = everything there is
    more: open.length >= OPEN_PAGE || issues.length >= OPEN_PAGE, // the lists may not be complete
  });
}

export async function change(ctx) {
  const p = await projectOf(ctx);
  if (p.denied) return p.denied;
  const { target: { owner, name } } = p;
  const { fetch, session: { token }, number } = ctx;
  const pr = await getPull(fetch, token, owner, name, number);
  if (!pr) return json(404, { error: 'change' });
  const sha = SHA_RE.test(pr.head?.sha ?? '') ? pr.head.sha : null;
  const [checks, comments] = await Promise.all([sha ? checkRuns(fetch, token, owner, name, sha) : null, listIssueComments(fetch, token, owner, name, number)]);
  const reports = comments.filter((c) => c.user?.login?.toLowerCase() === owner.toLowerCase() && !isReview(c.body) && forYouOf(c.body)); // on a public project anybody may comment: only the owner's words are shown as a report
  return json(200, {
    ...summaryOf(pr, stateOf(pr.labels)), open: isOpen(pr, p.repo), files: Number.isInteger(pr.changed_files) ? pr.changed_files : null,
    forYou: forYouOf(reports.at(-1)?.body) || forYouOf(pr.body),
    tests: testsOf(checks?.check_runs, checks?.total_count), review: reviewOf(comments, { sha, owner, full: comments.length >= COMMENTS_PAGE }),
  });
}

/** Everything a write needs, checked in this order: the shape, the limits, the person, the version. -> `{ target, lang, pr? }` | `{ denied }` */
async function writeOf(ctx, keys) {
  const { body, session, limit, fetch } = ctx;
  if (Object.keys(body).some((k) => ![...keys, 'lang'].includes(k))) return refuse(400, 'unknown-field');
  const lang = body.lang ?? LANGS[0];
  if (!LANGS.includes(lang)) return refuse(400, 'lang');
  const text = keys.find((k) => ['note', 'text'].includes(k));
  if (text && (typeof body[text] !== 'string' || !body[text].trim() || body[text].length > (text === 'note' ? LIMITS.note : LIMITS.idea))) return refuse(400, text);
  if (keys.includes('sha') && !(Number.isInteger(body.number) && body.number > 0 && body.number <= MAX_NUMBER && typeof body.sha === 'string' && SHA_RE.test(body.sha))) return refuse(400, 'change');
  for (const key of [`desk-person:${session.uid}`, `desk-project:${session.desk.id}`]) if (!(await limit(key))) return refuse(429, 'rate-limited');
  const p = await projectOf(ctx);
  if (p.denied || !keys.includes('sha')) return { ...p, lang };
  const pr = await getPull(fetch, session.token, p.target.owner, p.target.name, body.number);
  if (!pr || !isOpen(pr, p.repo)) return refuse(409, 'change-closed');
  if (pr.head.sha !== body.sha) return refuse(409, 'change-moved'); // the person saw another version
  return { ...p, lang, pr };
}
const urlOf = (r) => ({ url: typeof r?.html_url === 'string' ? r.html_url : null });

export async function approve(ctx) {
  const w = await writeOf(ctx, ['number', 'sha']);
  if (w.denied) return w.denied;
  const { env, fetch, session, body: { number, sha }, log } = ctx;
  if (w.pr.base?.ref !== w.repo.default_branch) return json(409, { error: 'change-elsewhere' }); // the project approves only what goes into its main branch
  if (!await canApprove(ctx, w.target)) return json(409, { error: 'no-approve-step' }); // nobody in the project would carry it out
  const c = await createComment(fetch, session.token, w.target.owner, w.target.name, number, approveBody({ number, sha, lang: w.lang }));
  log('desk-approved', { status: 201 });
  return json(201, { ...urlOf(c), counts: String(c?.performed_via_github_app?.id) === env.GH_APP_ID }); // false = GitHub did not say it came through our app, so the project will not take it
}

export async function giveBack(ctx) {
  const w = await writeOf(ctx, ['number', 'sha', 'note']);
  if (w.denied) return w.denied;
  const { fetch, session, body: { number, sha, note }, log } = ctx;
  const heading = headingOf(await repoLabels(fetch, session.token, w.target.owner, w.target.name));
  if (!heading) return json(409, { error: 'project-language' }); // under another heading nobody in the project would take it, and an earlier review would still count
  const c = await createComment(fetch, session.token, w.target.owner, w.target.name, number, returnBody({ sha, note, lang: w.lang, heading }));
  log('desk-returned', { status: 201 });
  return json(201, urlOf(c));
}

export async function sendIdea(ctx) {
  const w = await writeOf(ctx, ['text']);
  if (w.denied) return w.denied;
  const { fetch, session, body: { text }, log } = ctx;
  const i = await createIssue(fetch, session.token, w.target.owner, w.target.name, ideaIssue({ text, lang: w.lang }));
  log('desk-idea', { status: 201 });
  return json(201, urlOf(i));
}
