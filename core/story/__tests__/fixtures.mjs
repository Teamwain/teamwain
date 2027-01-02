// Invented data for the story (T131, #1287): one project, its GitHub as plain lists, and a client that serves them page by page. Every text holds the secret word: nothing of it may ever come out.
import { renderQuestion } from '#core/connections/format.mjs';
import { IDEA_DONE_MARK, IDEA_LABEL, IDEA_SOURCE_PREFIX } from '#core/human/constants.mjs';
import { RISK_GUARD_MARK } from '#core/dispatch/approve-reply.mjs';
import { CLAUDE_SIGNATURE } from '#core/init/ai-text.mjs';
import { emit } from '#core/protocol/tokens.mjs';
import { timeQuestion } from '../saved.mjs';

export const SECRET = 'tajneslovo', OWNER = 'jana-tajneslovo', REPO = `${OWNER}/sklad`;
export const CONFIG = { schemaVersion: 1, project: { repo: REPO, defaultBranch: 'main', language: 'cs' }, trust: { actors: [OWNER] }, adapters: { deploy: 'pages' } };
const T0 = Date.parse('2026-12-01T08:00:00Z');
/** Minutes from the first sentence -> ISO time. */
export const at = (min) => new Date(T0 + min * 60_000).toISOString();
const user = { login: OWNER, type: 'User' }, bot = { login: 'github-actions[bot]', type: 'Bot' }, app = { id: 7, slug: 'claude' };
export const FOOT = `\n\n---\n${CLAUDE_SIGNATURE}`;

let id = 0;
const comment = (min, body, more) => ({ id: (id += 1), user, author_association: 'OWNER', body, created_at: at(min), updated_at: at(min), performed_via_github_app: null, ...more });
export const person = (min, body = `poznamka ${SECRET}`) => comment(min, body);
/** An AI session: the login of the person, through an app, signed. */
export const ai = (min, body) => comment(min, `${body} ${SECRET}${FOOT}`, { performed_via_github_app: app });
/** An AI with a token of the person: no app, only its signature gives it away. */
export const aiByToken = (min, body) => comment(min, `${body} ${SECRET}${FOOT}`);
/** Through an app and without any mark: nobody can tell. */
export const unclear = (min, body = `ano ${SECRET}`) => comment(min, body, { performed_via_github_app: app });
export const byBot = (min, body) => comment(min, body, { user: bot, author_association: 'NONE' });
export const stranger = (min, body) => comment(min, body, { user: { login: 'nekdo', type: 'User' }, author_association: 'NONE' });

const PLAN = { does: [`eviduje ${SECRET}`], who: 'jen já', data: 'názvy věcí', undo: 'koš', check: 'zkusím to', flows: 'Nic nečte odjinud a nic neposílá.', steps: ['seznam'], not: [] };
export const plan = (min) => comment(min, `${renderQuestion({ plan: PLAN }, { files: 0, lang: 'cs' })}${FOOT}`, { performed_via_github_app: app });
export const done = (min) => ai(min, `${IDEA_DONE_MARK}\nrozděleno`);
/** T194: the question about the time of the work: behind the "done", or after a month. */
export const askBefore = (min) => ai(min, `${IDEA_DONE_MARK}\nrozděleno\n${timeQuestion('before', 'cs')}\n`);
export const askAfter = (min) => ai(min, `${timeQuestion('after', 'cs')}\n`);
export const review = (min, id_ = 'review.approvedA') => ai(min, `${emit(id_, 'cs')}\n`);

export const label = (min, name, event = 'labeled', actor = user) => ({ event, label: { name }, actor, created_at: at(min) });
export const idea = (more) => ({ number: 5, user, body: `chci ${SECRET}`, title: SECRET, state: 'closed', labels: [{ name: IDEA_LABEL }], created_at: at(0), closed_at: null, ...more });
export const task = (number, min, more) => ({ number, user, title: SECRET, body: `${IDEA_SOURCE_PREFIX}5 -->\n${SECRET}`, state: 'closed', labels: [{ name: 'prompt' }], created_at: at(min), closed_at: null, ...more });
export const pull = (number, of, min, mergedMin, more) => ({ number, user, title: SECRET, body: `Refs #${of}\n${SECRET}`, created_at: at(min), merged_at: mergedMin === null ? null : at(mergedMin), head: { ref: `t/${of}-${SECRET}`, repo: { full_name: REPO } }, ...more });
export const commit = (message = `prace ${SECRET}`, more) => ({ author: user, parents: [{}], commit: { message }, ...more });
export const aiCommit = () => commit(`prace\n\nCo-Authored-By: Claude <noreply@anthropic.com>`);
/** A commit of an AI that became the head at a minute. */
export const head = (sha, min) => ({ ...aiCommit(), sha, commit: { ...aiCommit().commit, committer: { date: at(min) } } });
export const formal = (state, sha, more) => ({ user: { login: 'copilot[bot]', type: 'Bot' }, state, commit_id: sha, body: SECRET, ...more });
/** A note at a line of the change: GitHub does not say which app wrote it. */
export const lineNote = (min, body = `tady ${SECRET}`) => { const { performed_via_github_app: _, ...note } = person(min, body); return note; };
export const run = (n, branch, min, length, conclusion = 'success') => ({ id: n, name: SECRET, head_branch: branch, status: 'completed', conclusion, created_at: at(min), run_started_at: at(min), updated_at: at(min + length) });

/** The smooth way: idea, plan after 10 min, "yes" after 30, a task, one change merged after 120, published after 130. */
export const smooth = () => ({
  issues: [idea(), task(6, 40)],
  pulls: [pull(7, 6, 60, 120)],
  comments: { 5: [plan(10), person(30, 'ano'), done(40)], 6: [ai(41, 'Převzato')], 7: [ai(90, emit('heading.report', 'cs')), review(110)] },
  events: {}, reviews: {}, commits: { 7: [aiCommit()] },
  runs: [run(1, `t/6-${SECRET}`, 61, 5), run(2, 'main', 121, 4)],
  deployments: [{ id: 1, created_at: at(125) }], statuses: { 1: [{ state: 'success', created_at: at(130) }] },
});

/** The smooth way and what came after the launch at 130: two repairs, one of them returned, and three interventions of a person (a remark, a "yes" to a risk, a repair by hand). */
export const cared = () => {
  const w = smooth(), byHand = { ...commit(), commit: { ...commit().commit, committer: { date: at(3050) } } };
  w.issues.push(task(8, 2000), task(9, 3000));
  w.pulls.push(pull(10, 8, 2030, 2100), pull(11, 9, 3030, 3100));
  Object.assign(w.comments, { 8: [person(2010)], 9: [ai(3005, RISK_GUARD_MARK), person(3025, 'ano')], 10: [review(2050, 'review.fix'), review(2090)], 11: [review(3090)] });
  Object.assign(w.commits, { 10: [head('a', 2030), head('b', 2080)], 11: [head('c', 3030), byHand] });
  w.runs.push(run(3, `t/8-${SECRET}`, 2031, 3, 'failure'), run(4, `t/9-${SECRET}`, 3031, 3));
  return w;
};

/** A client over those lists. `refuse` = paths GitHub refuses. */
export function clientFor(world, { config = CONFIG, files = {}, refuse = () => false } = {}) {
  const calls = [];
  const fail = (status) => Object.assign(new Error(`HTTP ${status} ${SECRET}`), { status });
  const list = (path, q) => {
    if (path === '/issues') return [...world.issues, ...world.pulls.map((p) => ({ ...p, labels: [], pull_request: {} }))];
    if (path === '/pulls') return world.pulls;
    if (path === '/deployments') return world.deployments;
    if (path === '/actions/runs') {
      const [from, to] = (q.get('created') ?? '').replace('>=', '').split('..'), branch = q.get('branch');
      return { runs: world.runs.filter((r) => (!branch || r.head_branch === branch) && (!from || r.created_at >= from) && (!to || r.created_at <= to)).sort((a, b) => (a.created_at < b.created_at ? 1 : -1)).slice(0, 1000) };
    }
    const [, kind, n, what] = /^\/(issues|pulls|deployments)\/(\d+)\/(\w+)$/.exec(path) ?? [];
    if (kind === 'pulls' && what === 'commits') return (world.commits?.[n] ?? []).slice(0, 250); // as GitHub does
    if (kind === 'pulls' && what === 'comments') return world.lines?.[n] ?? [];
    if (kind) return world[what]?.[n] ?? [];
    const flow = /^\/actions\/workflows\/([\w.-]+)\/runs$/.exec(path)?.[1];
    if (flow && world.flows?.[flow]) return { runs: world.flows[flow].slice(0, 1000) };
    throw fail(404);
  };
  const call = async (method, address) => {
    calls.push(`${method} ${address}`);
    if (method !== 'GET') throw new Error('a write');
    const u = new URL(`https://x${address}`), q = u.searchParams;
    if (refuse(u.pathname)) throw fail(403);
    if (u.pathname.startsWith('/contents/')) {
      const file = u.pathname.slice('/contents/'.length), data = file === 'teamwain.config.json' ? config : files[file];
      if (!data) throw fail(404);
      return { content: Buffer.from(JSON.stringify(data)).toString('base64') };
    }
    const found = list(u.pathname, q), size = Number(q.get('per_page')), start = (Number(q.get('page')) - 1) * size;
    return Array.isArray(found) ? found.slice(start, start + size) : { workflow_runs: found.runs.slice(start, start + size) };
  };
  return { repo: REPO, call, raw: call, paginate: () => { throw new Error('not counted'); }, calls };
}
