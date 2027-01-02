// T35l (#1170): what the tests of the shared queue share: a small GitHub that keeps the labels, and a group of projects over it. No network, no AI.
import { GROUP_PREFIX, runFleetCron } from '../../../worker/src/fleet.mjs';
import { LABELS, stateOf } from '../../../worker/src/fleet-task.mjs';
import { fakeKv, makeEnv } from './worker-harness.mjs';

export const NOW = Date.UTC(2026, 11, 26, 12, 0, 0), HOUR = 3600_000, SECRET = 'tajny popis ukolu';
export const at = (ms) => new Date(ms).toISOString();
export const body = ({ depends = '', touches = 'src/**' } = {}) => `<!-- prompt-meta v1\nlabel: X\ndepends: ${depends}\ntouches: ${touches}\n-->\n# ${SECRET}\n`;
export const task = (number, state, over = {}) => ({ number, state: 'open', labels: [{ name: 'prompt' }, ...(state ? [{ name: LABELS[state][0] }] : [])], body: body({ touches: `src/${number}.js` }), user: { login: 'filip', type: 'User' }, author_association: 'OWNER', updated_at: at(NOW), ...over });
export const names = (t) => t.labels.map((l) => l.name ?? l);
export const json = (status, data) => new Response(data === undefined ? null : JSON.stringify(data), { status, headers: { 'Content-Type': 'application/json' } });

/** `repos` = { number: { name, tasks, permissions, gone, refuses } }: a small GitHub that keeps the labels. */
function github(repos) {
  const calls = [], comments = [];
  const fetch = async (url, init = {}) => {
    const u = new URL(url), method = init.method ?? 'GET', sent = init.body ? JSON.parse(init.body) : null;
    calls.push({ method, path: u.pathname, body: sent });
    if (/^\/app\/installations\/\d+\/access_tokens$/.test(u.pathname)) {
      if (sent.repository_ids.some((id) => !repos[id] || repos[id].gone)) return json(422, {});
      return json(201, { token: `ghs_${'F'.repeat(36)}`, repositories: sent.repository_ids.map((id) => ({ id, full_name: repos[id].name })) });
    }
    const [, name, rest] = /^\/repos\/([^/]+\/[^/]+)\/(.*)$/.exec(u.pathname), repo = Object.values(repos).find((r) => r.name === name);
    if (repo.status) return json(repo.status, {}); if (repo.down?.(method, rest)) throw new TypeError('fetch failed');
    if (rest === 'issues') { // tasks and changes together, like GitHub
      const page = Number(u.searchParams.get('page')), label = u.searchParams.get('labels');
      return json(200, [...repo.tasks, ...(repo.pulls ?? [])].filter((t) => t.state === 'open' && names(t).includes(label)).slice((page - 1) * 100, page * 100));
    }
    const person = /^collaborators\/([^/]+)\/permission$/.exec(rest);
    if (person) return repo.permissions?.[person[1]] ? json(200, { permission: repo.permissions[person[1]] }) : json(404, {});
    const [, number, more] = /^issues\/(\d+)(?:\/(\w+))?$/.exec(rest), found = [...repo.tasks, ...(repo.pulls ?? [])].find((t) => t.number === Number(number)); // a change can be read as a task, like on GitHub
    await repo.before?.(method, more, found);
    if (!found) return json(404, {});
    if (!more) return json(200, found);
    if (more === 'comments') { if (repo.silent) return json(500, {}); comments.push({ name, text: sent.body }); return json(201, {}); }
    if (repo.refuses) return json(403, {});
    found.labels = sent.labels.map((l) => ({ name: l })); found.updated_at = at(repo.time ?? NOW);
    return json(200, found.labels);
  };
  return { fetch, calls, comments, writes: () => calls.filter((c) => c.method !== 'GET' && !c.path.startsWith('/app/')) };
}

/** `projects` in the order of importance: [{ id, cap, ...repo }]. */
export function fleet(projects, { limit = 5, pickUp = 'event', mode = 'live', group } = {}) {
  const repos = Object.fromEntries(projects.map((p) => [p.id, { name: `firma/p${p.id}`, tasks: [], ...p }])), gh = github(repos), kv = fakeKv(), out = [];
  let time = 0; // of the pauses between two writes
  const written = new Map(), put = kv.put;
  kv.refused = 0; kv.put = async (key, value) => { if (kv.broken?.(key, value)) throw new Error('KV'); if (time - (written.get(key) ?? -Infinity) < 1000) { kv.refused += 1; throw new Error('KV PUT failed: 429 Too Many Requests'); } written.set(key, time); await put(key, value); }; // one write of a key in a second, like Cloudflare
  kv.store.set(`${GROUP_PREFIX}77`, group ?? JSON.stringify({ v: 1, limit, pickUp, projects: projects.map((p, i) => ({ id: p.id, order: i, cap: p.cap ?? 1 })) }));
  const env = makeEnv({ FLEET_MODE: mode });
  return {
    repos, gh, kv, out, run: async (now = NOW) => { for (const r of Object.values(repos)) r.time = now; out.length = 0; await runFleetCron({ fetch: gh.fetch, kv, env, now, sink: { log: (l) => out.push(l) }, clock: () => time, wait: async (ms) => { time += ms; } }); time += 60_000; },
    state: (id, number) => stateOf(repos[id].tasks.find((t) => t.number === number)), memory: () => JSON.parse(kv.store.get(`fleet:${mode}:77`) ?? '{}'),
  };
}
export const waiting = (n, from = 1) => Array.from({ length: n }, (_, i) => task(from + i, 'waiting'));
