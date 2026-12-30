// T135 (#1291): what the tests of the watch of apps share: a small GitHub with projects, labels and tasks, and the pages of the apps. No network.
import { runSoloCron, SOLO_KEY, WATCH_APP_LABEL } from '../../../worker/src/solo-watch.mjs';
import { appAddress } from '../../../worker/src/solo-probe.mjs';
import { fakeKv, makeEnv } from './worker-harness.mjs';

export const NOW = Date.UTC(2026, 11, 28, 13, 5), HOUR = 3600_000;
export const BOT = { type: 'Bot', login: 'teamwain-wizard[bot]' };
const json = (status, data) => new Response(data === undefined ? null : JSON.stringify(data), { status, headers: { 'Content-Type': 'application/json' } });

/** `n` projects, each of another owner: { id, name, inst, labels, has_pages, private, deployed, archived, disabled, fork, was: the name before a rename (GitHub redirects it), wasMint: a token is made for the old name too, page: 200 | 'timeout' | () => Response, gone, issues }. */
export const app = (id, over = {}) => ({ id, name: `osoba${id}/appka`, inst: 100 + id, labels: [WATCH_APP_LABEL, 'prompt:pripraveno'], has_pages: true, private: false, deployed: true, page: 200, issues: [], ...over });

export function world(apps, { on = 'on', only } = {}) {
  const calls = [], out = [], kv = fakeKv(), w = { apps, calls, out, kv, refuse: null, env: makeEnv(on === null ? {} : { SOLO_WATCH: on, ...(only === undefined ? {} : { SOLO_WATCH_ONLY: only }) }) };
  const alive = () => w.apps.filter((a) => !a.gone);
  const page = async (url, init) => {
    const a = w.apps.find((x) => appAddress(x.name) === url), p = a?.page ?? 404;
    if (p === 'timeout') throw new DOMException('timeout', 'TimeoutError');
    return typeof p === 'function' ? p(init) : new Response(p === 304 ? null : 'x', { status: p });
  };
  w.fetch = async (url, init = {}) => {
    const u = new URL(url), method = init.method ?? 'GET', body = init.body ? JSON.parse(init.body) : null;
    calls.push({ url, host: u.host, path: u.pathname, method, body, init });
    if (u.host !== 'api.github.com') return page(url, init);
    const refused = w.refuse?.(method, u.pathname); if (refused) return json(refused, {});
    if (u.pathname === '/app/installations') { const ids = [...new Set(alive().map((a) => a.inst))], n = Number(u.searchParams.get('page')); return json(200, ids.slice((n - 1) * 100, n * 100).map((id) => ({ id }))); }
    const mint = /^\/app\/installations\/(\d+)\/access_tokens$/.exec(u.pathname);
    if (mint) {
      const mine = alive().filter((a) => a.inst === Number(mint[1]));
      if (!mine.length) return json(404, {});
      if (body.repositories && !mine.some((a) => [a.name, a.wasMint && a.was].some((x) => x && x.split('/')[1].toLowerCase() === body.repositories[0].toLowerCase()))) return json(422, {});
      if (body.repository_ids && !mine.some((a) => a.id === body.repository_ids[0])) return json(422, {});
      return json(201, { token: `inst-${mint[1]}` });
    }
    if (u.pathname === '/installation/repositories') {
      const mine = alive().filter((a) => `Bearer inst-${a.inst}` === init.headers.Authorization), n = Number(u.searchParams.get('page'));
      return json(200, { repositories: mine.slice((n - 1) * 100, n * 100).map((a) => ({ id: a.id, name: a.name.split('/')[1], full_name: a.name, has_pages: a.has_pages, private: a.private, archived: a.archived, disabled: a.disabled, fork: a.fork })) });
    }
    const byId = /^\/repositories\/(\d+)$/.exec(u.pathname);
    if (byId) { const a = alive().find((x) => x.id === Number(byId[1])); return a ? json(200, { id: a.id, full_name: a.name }) : json(404, {}); }
    const [, name, tail] = /^\/repos\/([^/]+\/[^/]+)\/(.*)$/.exec(`${u.pathname}/`), a = alive().find((x) => x.name.toLowerCase() === name.toLowerCase()) ?? alive().find((x) => x.was === name);
    if (!a) return json(404, {});
    const rest = tail.replace(/\/$/, '');
    if (rest === '') return json(200, { id: a.id, full_name: a.name, has_pages: a.has_pages, private: a.private, archived: a.archived, disabled: a.disabled, fork: a.fork });
    if (rest === 'installation') return json(200, { id: a.inst });
    if (rest === 'labels') return json(200, [...new Set([...a.labels, ...a.issues.flatMap((i) => i.labels)])].slice(0, 100).map((l) => ({ name: l })));
    if (rest.startsWith('labels/')) return a.labels.includes(decodeURIComponent(rest.slice(7))) ? json(200, {}) : json(404, {});
    if (rest.startsWith('actions/workflows/deploy-pages.yml/runs')) return json(200, { workflow_runs: a.deployed ? [{ id: 1 }] : [] });
    if (rest === 'issues' && method === 'POST') { a.issues.push({ number: a.issues.length + 1, state: 'open', user: BOT, created_at: new Date(w.now).toISOString(), comments: [], ...body }); return json(201, a.issues.at(-1)); }
    if (rest === 'issues') return json(200, a.issues.filter((i) => i.state === 'open' && i.labels.includes(u.searchParams.get('labels'))));
    const [, number, more] = /^issues\/(\d+)(?:\/(comments))?$/.exec(rest), issue = a.issues.find((i) => i.number === Number(number));
    if (!issue) return json(404, {});
    if (more) { issue.comments.push(body.body); return json(201, {}); }
    return json(200, method === 'PATCH' ? Object.assign(issue, body) : issue);
  };
  w.looks = () => calls.filter((c) => c.host !== 'api.github.com');
  w.state = (key = SOLO_KEY) => JSON.parse(kv.store.get(key) ?? '{}');
  w.run = async (now) => { calls.length = 0; out.length = 0; w.now = now; await runSoloCron({ fetch: w.fetch, kv, env: w.env, now, sink: { log: (l) => out.push(l) } }); return w; };
  /** Runs every five minutes, like the Cron Trigger, from the last moment for `hours`. */
  w.pass = async (hours) => { let most = 0; for (let k = 0; k < Math.round(hours * 12); k += 1) { await w.run((w.now ?? NOW - 300_000) + 300_000); most = Math.max(most, calls.length); } return most; };
  return w;
}
