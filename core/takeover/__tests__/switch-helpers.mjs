// Shared by the tests of `takeover switch` and `takeover back` (T94l, #967): a taken-over project on the disk and a GitHub in memory that remembers every change in order.
import { createHash } from 'node:crypto';
import { readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { runSync } from '#core/init/sync.mjs';
import { listFiles } from '#core/template/adopt.mjs';
import { applyPlan, writeTakeover } from '../apply.mjs';
import { switchBack, switchOver } from '../switch-run.mjs';
import { SAID, WEB, fresh, put } from './apply-helpers.mjs';

export const OLD = {
  '.github/workflows/old-train.yml': 'on:\n  schedule:\n    - cron: "0 5 * * *"\njobs:\n  a:\n    runs-on: x\n    steps:\n      - run: gh pr merge 1\n',
  '.github/workflows/old-tests.yml': 'on: pull_request\njobs:\n  a:\n    runs-on: x\n    steps:\n      - run: npm test\n',
};
export const CAPTAIN = 'teamwain-captain.yml';
const STEPS = [['merge-pr', 'auto'], ['merge-risk-b', 'approve'], ['merge-workflow-pr', 'approve'], ['ruleset-apply', 'approve']];
export const patch = (d, change) => { const f = join(d, 'teamwain.config.json'); const c = JSON.parse(readFileSync(f, 'utf8')); change(c); writeFileSync(f, `${JSON.stringify(c, null, 2)}\n`); };

/** A project taken over with these parts installed; what its people approve today is the same as with Teamwain. */
export function project({ files = OLD, parts = ['checks', 'cleanup', 'merge'], steps = STEPS, change = () => {} } = {}) {
  const d = fresh({ ...WEB, ...files, 'approvals.json': { schemaVersion: 1, steps: steps.map(([step, level]) => ({ step, level })), frozen: [] } });
  writeTakeover(d, applyPlan(d, { answers: SAID }).files);
  patch(d, (c) => { c.takeover.parts = parts; c.takeover.approvals = 'approvals.json'; change(c); });
  const r = runSync({ dir: d, lang: 'en' });
  if (r.code === 2) throw new Error(r.lines.join('\n'));
  return d;
}

/** `busy(file, log)` = has it an unfinished run at this moment (true = queued, or its state); `fail(method, path)` = throw this status. */
export function github(d, { branch = 'main', variables = {}, states = {}, busy = () => false, fail = () => null, tree = {} } = {}) {
  const sha = (f) => { const b = readFileSync(join(d, f)); return createHash('sha1').update(`blob ${b.length}\0`).update(b).digest('hex'); };
  const files = listFiles(d);
  const blobs = { ...Object.fromEntries(files.map((f) => [f, sha(f)])), ...tree };
  const at = new Map(files.filter((f) => f.startsWith('.github/workflows/')).map((f) => f.slice(18)).map((f) => [f, states[f] ?? 'active']));
  const vars = { ...variables };
  const log = [];
  const error = (status) => Object.assign(new Error(`HTTP ${status}`), { status });
  async function call(method, path, body) {
    const status = fail(method, path, log);
    if (status) throw error(status);
    if (method !== 'GET') log.push(`${method} ${path.replace('/actions/', '')}${body?.value !== undefined ? ` ${body.value}` : ''}`);
    if (path === '') return { default_branch: branch };
    if (path.startsWith('/git/trees/')) return { truncated: false, tree: Object.entries(blobs).filter(([, s]) => s).map(([p, s]) => ({ path: p, sha: s, type: 'blob', mode: '100644' })) };
    if (path.includes('/actions/workflows?')) return { workflows: [...at].map(([f, state]) => ({ path: `.github/workflows/${f}`, state })) };
    const change = /^\/actions\/workflows\/(.+)\/(enable|disable)$/.exec(path);
    if (change) { const file = decodeURIComponent(change[1]); if (!at.has(file)) throw error(404); at.set(file, change[2] === 'enable' ? 'active' : 'disabled_manually'); return null; }
    const name = /^\/actions\/variables(?:\/(.+))?$/.exec(path);
    if (method === 'POST') { vars[body.name] = body.value; return null; }
    if (!(name[1] in vars)) throw error(404);
    if (method === 'GET') return { name: name[1], value: vars[name[1]] };
    if (method === 'DELETE') delete vars[name[1]]; else vars[name[1]] = body.value;
    return null;
  }
  const paginate = async (path) => { const status = fail('GET', path, log); if (status) throw error(status); const asked = path.split('=')[1]; return [...at.keys()].filter((f) => { const is = busy(f, log); return is === asked || (is === true && asked === 'queued'); }).map((f) => ({ path: `.github/workflows/${f}@main` })); };
  return { repo: SAID.repo, call, paginate, log, vars, state: (f) => at.get(f) };
}

export const READY = async () => ({ complete: true, parts: ['checks', 'approval', 'merge', 'deploy'].map((part) => ({ part, ready: part !== 'deploy' })) });
export const TOOLS = { sleep: async () => {}, redact: (e) => e.message, wait: { rounds: 2, ms: 1 } };
export const over = (root, gh, o = {}) => switchOver({ root, part: 'merge', gh, compare: READY, tools: TOOLS, ...o });
export const back = (root, gh, o = {}) => switchBack({ root, part: 'merge', gh, tools: TOOLS, ...o });
export { put };
