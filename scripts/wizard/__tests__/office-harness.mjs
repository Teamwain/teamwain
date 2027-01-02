// T133 (#1289): GitHub as the wizard sees it, in front of the made-up project and Cloudflare of core/office: what the page writes starts the REAL workflow code there, so both sides are held to the same words.
import { project, OWNER } from '#core/office/__tests__/fake-project.mjs';
import { TEAMWAIN_APP_ID } from '#core/connections/wizard-app.mjs';
import { OFFICE_MARK } from '#core/setup/office-idea.mjs';

const START = 9999, LABEL = 'teamwain:office', VIA = { performed_via_github_app: { id: TEAMWAIN_APP_ID, slug: 'teamwain' } };
/** `s` = the project; `on` = the workflow is there, `says` = the installation of the project says so (an older project does not), `calls` = what the page wrote, `via` = the app the page writes through. `stuck` = the label cannot be taken off, `late` = the lists of GitHub do not have these issues yet. As the wizard leaves it: the app works and has no `wrangler.toml`. `ask(method, url, body)` -> [status, data]. */
export function office(options = {}) {
  const s = project(options), h = { s, on: true, says: true, calls: [], via: VIA, lost: false, stuck: false, late: new Set() };
  s.versions = 2;
  const shape = (i) => ({ created_at: '2026-12-27T20:00:00Z', ...(i.user?.login === OWNER.login ? { author_association: 'OWNER' } : {}), ...i, html_url: `https://github.com/owner/stock/issues/${i.number}`, comments: i.comments.length });
  h.ask = async (method, url, body) => {
    const path = url.pathname.replace(/^\/repos\/[^/]+\/[^/]+/, ''), q = url.searchParams, m = /^\/issues\/(\d+)(\/comments|\/labels(?:\/.+)?)?$/.exec(path), issue = m && s.issues.get(Number(m[1]));
    if (method !== 'GET') h.calls.push([method, path, body]);
    if (path === '/issues' && q.get('direction') === 'asc') return [200, [{ number: START, title: '[teamwain:start] Install', user: { login: OWNER.login, type: 'User' }, author_association: 'OWNER' }]];
    if (path === `/issues/${START}/comments`) return [200, [{ id: 1, user: { login: 'github-actions[bot]', type: 'Bot' }, body: `Installed\n\n${h.says ? OFFICE_MARK : ''}` }]];
    if (path === '/issues' && method === 'GET') return [200, [...s.issues.values()].reverse().filter((i) => !h.late.has(i.number) && (q.get('state') === 'all' || i.state === 'open') && (!q.get('labels') || i.labels.some((l) => l.name === q.get('labels'))) && (!q.get('creator') || i.user.login === q.get('creator'))).map(shape)];
    if (path === '/issues') { const n = s.issue(body.body, OWNER, body.labels, body.title); if (h.on && body.labels.includes(LABEL)) await s.label(n); return h.lost ? [502, {}] : [201, shape(s.issues.get(n))]; }
    if (path === '/issues/comments') return [200, [...s.issues.values()].flatMap((i) => i.comments).reverse()];
    if (!issue) return [404, {}];
    if (!m[2] && method === 'GET') return [200, shape(issue)];
    if (m[2] === '/comments' && method === 'GET') return [200, issue.comments];
    if (m[2] === '/comments') { await s.say(body.body, { number: issue.number, ...h.via }); return [201, issue.comments.findLast((c) => c.user.login === OWNER.login)]; }
    if (method === 'PATCH') { Object.assign(issue, body); return [200, shape(issue)]; }
    if (method === 'DELETE') { if (h.stuck) return [500, {}]; issue.labels = issue.labels.filter((l) => l.name !== LABEL); return [200, issue.labels]; }
    issue.labels.push({ name: LABEL }); if (h.on) await s.label(issue.number); return [200, issue.labels];
  };
  /** The same for `fetch` of predat.js. */
  h.fetch = async (href, init) => { const [status, data] = await h.ask(init.method, new URL(href), init.body && JSON.parse(init.body)); return Response.json(data, { status }); };
  h.task = (what) => [...s.issues.values()].findLast((i) => i.body.startsWith(`what: ${what}`));
  /** The Zadavatel makes tasks of an idea; `h.close(n)` = one was approved and merged, or refused. */
  h.idea = (mark) => [...s.issues.values()].findLast((i) => i.body.startsWith(mark));
  h.tasks = (idea, count) => Array.from({ length: count }, () => s.issue(`<!-- prompt-meta v1 -->\n<!-- teamwain-idea-source: #${idea} -->`, OWNER, ['prompt']));
  h.close = (n, reason = 'completed') => Object.assign(s.issues.get(n), { state: 'closed', state_reason: reason });
  h.words = (n) => s.issues.get(n).comments.filter((c) => c.user.login === OWNER.login).map((c) => c.body);
  return h;
}
/** The same with an app that is ready for the colleagues. */
export const ready = (options) => { const h = office(options); h.s.files.main['wrangler.toml'] = 'name = "stock"\n'; return h; };
