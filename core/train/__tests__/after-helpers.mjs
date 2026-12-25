// Helpers of the `after` CLI tests (not a test file): a project copy with hosting in the release-train data, a scripted GitHub, a spy notify adapter and a stub deploy adapter. No network.
import { project, scripted, jobEnv, quiet } from './cli-helpers.mjs';

export const HOSTING = [
  { id: 'app', workflow: 'deploy-hosting.yml', runName: ['App hosting — deploy', 'App + site hosting — deploy'], inputs: { mode: 'deploy' }, paths: ['app/', 'firebase.json'] },
  { id: 'site', workflow: 'deploy-hosting.yml', runName: ['Site hosting — deploy', 'App + site hosting — deploy'], inputs: { mode: 'deploy' }, paths: ['site/', 'firebase.json'], smoke: ['https://site.example/', 'https://site.example/blog/'] },
];
export const SHA40 = 'b'.repeat(40);
export const RUN_URL = 'https://github.com/acme/demo/actions/runs/9';

export const spyNotify = () => { const sent = []; return { sent, send: async (m) => { sent.push(m); return { sent: true }; }, redact: (t) => t }; };

/** Deploy adapter stub: the wording hooks of the contract; `over` replaces any of them. */
export const stubDeploy = (over = {}) => ({
  manualActions: (items) => (items.length ? [`🟡 ${items.length}× ručně → schval`] : []),
  driftAction: () => ({ actions: [], detail: [] }),
  runRulesDry: async () => ({ status: 'bez rozdílu k nasazení', dispatched: false, what: '' }),
  recordsBranchPrefix: () => 'deploy-records/',
  ...over,
});

const addHosting = (t) => { t.hosting = HOSTING; };

/**
 * Runs a CLI `main` against a scripted GitHub. `routes` = scripted routes (see cli-helpers), `edit` = edits of the default-branch data (default: hosting added),
 * `deps` = extra deps (notify / deploy are spies / stubs by default). Returns code, lines, the notifications, the requests and the written outputs.
 */
export async function runCli(main, { env = {}, argv = [], routes = [], edit, deps = {}, checkoutToo = true } = {}) {
  const p = project({ edit: edit ?? { 'deploy/release-train.json': addHosting }, checkoutToo });
  const s = scripted(routes);
  const j = jobEnv(env);
  const notify = deps.notify ?? spyNotify();
  try {
    const { result: code, lines } = await quiet(() => main({ argv, env: j.env, deps: { root: p.dir, readRef: p.readRef, makeGh: s.makeGh, notify, deploy: stubDeploy(), ...deps } }));
    return { code, lines, s, notify, sent: notify.sent, out: j.outputs(), posts: s.calls.filter((c) => c.method !== 'GET'), dispatches: s.calls.filter((c) => c.method === 'POST' && c.path.endsWith('/dispatches')) };
  } finally { j.cleanup(); p.cleanup(); }
}
