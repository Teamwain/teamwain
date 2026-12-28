// The project overview on the real Worker with a made-up GitHub (T86b4 #977, T86b5 #978): used by the tests of the server and of the page.
import { createApp } from '../../../worker/src/app.mjs';
import { DESK_PERMISSIONS } from '../../../worker/src/desk.mjs';
import { codeOf, cookiePair, harness, ORIGIN, REPO_ID, setCookies } from './worker-harness.mjs';

export const NARROW = `ghu_${'N'.repeat(36)}`;
export const SHA = 'a'.repeat(40);
export const OTHER = 'b'.repeat(40);
export const reply = (s, d) => new Response(d === undefined ? null : JSON.stringify(d), { status: s, headers: { 'Content-Type': 'application/json' } });

export const PULL = { number: 7, title: 'Export', html_url: 'https://github.com/alice/proj/pull/7', state: 'open', draft: true, created_at: '2026-12-24T09:00:00Z', body: 'Refs #5\n\n**Pro tebe:** Z popisu.', base: { ref: 'main' }, head: { sha: SHA, repo: { id: REPO_ID, full_name: 'alice/old-name' } }, labels: [], changed_files: 3 };

/** `st` may be changed while the test runs: pull, admin, repoId, step (is the approving workflow there), scoped (what GitHub says of the narrowed token), app (which app the comment came through), comments, others (more open changes);
 * T86n: tasks (more open issues), monthClosed, monthComments, running, publish (runs of the publication, the newest first, each with its `jobs`), noJobs, noRuns (Actions cannot be read), noMonth. */
export function setup(st = {}, env = { DESK: 'on' }) {
  const h = harness({ env });
  const calls = []; const limited = [];
  const fetch = async (url, init = {}) => {
    const u = new URL(url); const method = init.method ?? 'GET'; const auth = init.headers?.Authorization;
    calls.push({ method, path: u.pathname, query: u.search, body: init.body ?? null, auth });
    if (u.pathname === '/applications/Iv1.client/token/scoped') return reply(200, { token: NARROW, installation: st.scoped ?? { repository_selection: 'selected', permissions: { ...DESK_PERMISSIONS, metadata: 'read' } } });
    if (method === 'DELETE' && st.revokeFails) return reply(500, {});
    if (u.pathname === '/user/installations/77/repositories') return reply(200, { total_count: 1, repositories: [{ id: REPO_ID }] });
    if (u.pathname.startsWith('/repos/alice/proj')) {
      const rest = u.pathname.slice('/repos/alice/proj'.length);
      if (rest === '') return st.gone ? reply(404, {}) : reply(200, { id: st.repoId ?? REPO_ID, owner: { login: 'alice' }, private: true, default_branch: 'main', permissions: { admin: st.admin ?? true } });
      if (rest === '/pulls') return reply(200, u.searchParams.get('state') === 'open' ? [st.pull ?? PULL, ...(st.others ?? []), { ...PULL, number: 8, head: { sha: SHA, repo: { id: 666, full_name: 'mallory/proj' } } }] : [{ ...PULL, number: 3, state: 'closed', merged_at: '2026-12-23T09:00:00Z', closed_at: '2026-12-23T09:00:00Z' }]);
      if (rest === '/pulls/7') return st.pull === null ? reply(404, {}) : reply(200, st.pull ?? PULL);
      const other = (st.others ?? []).find((p) => rest === `/pulls/${p.number}` || rest === `/issues/${p.number}/comments`);
      if (other && method === 'GET') return reply(200, rest.startsWith('/pulls/') ? other : []);
      if ([SHA, OTHER].some((sha) => rest === `/commits/${sha}/check-runs`)) return reply(200, { total_count: 1, check_runs: [{ status: 'completed', conclusion: 'success' }] });
      if (rest === '/actions/runs') return st.noRuns ? reply(403, {}) : reply(200, { workflow_runs: st.running ?? [] });
      if (rest === '/actions/workflows/deploy-pages.yml/runs') return st.noRuns ? reply(403, {}) : st.publish ? reply(200, { workflow_runs: st.publish }) : reply(404, {});
      if (/^\/actions\/runs\/\d+\/jobs$/.test(rest)) return st.noJobs ? reply(500, {}) : reply(200, { jobs: (st.publish.find((r) => rest === `/actions/runs/${r.id}/jobs`).jobs) });
      if (rest === '/issues/comments') return st.noMonth ? reply(500, {}) : reply(200, st.monthComments ?? []);
      if (rest === '/issues' && method === 'GET' && u.searchParams.get('state') === 'closed') return reply(200, st.monthClosed ?? []);
      if (rest === '/issues' && method === 'GET') return reply(200, [...(st.tasks ?? []), { number: 5, title: 'Export do tabulky', html_url: 'u5', labels: [{ name: 'prompt:review' }] }, { number: 6, title: 'Jen poznámka', html_url: 'u6', labels: [] }, { number: 7, title: 'x', pull_request: {}, labels: [{ name: 'prompt:bezi' }] }]);
      if (rest === '/issues/7/comments' && method === 'GET') return reply(200, st.comments ?? []);
      if (rest === '/issues/7/comments') return reply(201, { html_url: 'https://github.com/c', performed_via_github_app: st.app === null ? null : { id: st.app ?? 12345 } });
      if (rest === '/actions/workflows/approve.yml') return st.step === false ? reply(404, {}) : reply(200, { state: st.step ?? 'active' });
      if (rest === '/labels') return reply(200, (st.labels ?? ['prompt:pripraveno']).map((name) => ({ name })));
    }
    return h.github.fetch(url, init);
  };
  const app = createApp({ fetch, kv: h.kv, sink: console, sleep: async () => {}, limits: { general: async () => true, desk: async (key) => { limited.push(key); return !(st.full ?? []).includes(key); } } });
  const req = (method, path, { body, token, cookie, origin = ORIGIN } = {}) => app(new Request(`https://api.example.test${path}`, {
    method, body: body === undefined ? undefined : JSON.stringify(body),
    headers: { ...(origin && { Origin: origin }), ...(cookie && { Cookie: cookie }), ...(token && { Authorization: `Bearer ${token}` }), ...(body !== undefined && { 'Content-Type': 'application/json' }) },
  }), h.env);
  return { ...h, app, req, calls, limited, st };
}
/** What GitHub's "yes" leads to: the redirect with the one-time code, not used yet. */
export async function returnDesk(h) {
  const start = await h.req('GET', '/api/login?to=desk');
  const state = new URL(start.headers.get('Location')).searchParams.get('state');
  return h.req('GET', `/api/callback?code=c0de&state=${encodeURIComponent(state)}`, { cookie: cookiePair(setCookies(start)[0]), origin: null });
}
export async function signInDesk(h) {
  const back = await returnDesk(h);
  return { back, token: (await (await h.req('POST', '/api/session', { body: { code: codeOf(back) } })).json()).token };
}
export async function opened(st, env) {
  const h = setup(st, env);
  const { token: first } = await signInDesk(h);
  const res = await h.req('POST', '/api/desk/open', { token: first, body: { repo: 'proj' } });
  return { ...h, first, res, token: (await res.clone().json()).token };
}
